import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { ReservedAccountRequest } from '../generated/prisma/client.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { EmailService } from '../notifications/email.service.js';
import { staticAccountRetryEmail } from '../notifications/templates.js';

/** An admin may email the same person again only this long after the last email (theirs or Helen's). */
export const nudgeGapMs = 24 * 60 * 60_000;
/** Helen emails someone refused this long ago whom nobody has emailed yet. */
export const helenAfterMs = 24 * 60 * 60_000;
/** At most this many people a run, so one run never floods the mail provider. */
const helenBatch = 50;

type Owner = { resellerId: string; customerId: string | null };
const ownerKey = (owner: Owner) => `${owner.resellerId}:${owner.customerId ?? ''}`;
const ownerWhere = (owner: Owner) => ({ resellerId: owner.resellerId, customerId: owner.customerId });

/**
 * Emails to people whose static bank account number was refused: sorry, the service works, what usually causes it
 * (their name and mobile number on their BVN record, or ID in Ghana, not matching their account) and where to try
 * again. Admins send it from Orders > Static accounts at most once a day per person; Helen sends it 24 hours after a
 * refusal nobody followed up, so everyone refused hears from us at least once. Never sent to someone whose account
 * number has since opened.
 */
@Injectable()
export class StaticAccountNudgesService {
  private readonly logger = new Logger('StaticAccountNudges');

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly integrations: IntegrationsService,
  ) {}

  /** Each owner's emails so far: how many, the last and who sent it, and when an admin may send again. */
  async summaries(owners: Owner[]) {
    const result = new Map<string, { count: number; last_sent_at: string; last_sent_by: 'admin' | 'helen'; next_allowed_at: string }>();
    if (!owners.length) return result;
    const rows = await this.prisma.staticAccountNudge.findMany({
      where: { OR: owners.map(ownerWhere) },
      orderBy: { createdAt: 'desc' },
      select: { resellerId: true, customerId: true, sentBy: true, createdAt: true },
    });
    for (const row of rows) {
      const key = ownerKey(row);
      const seen = result.get(key);
      if (seen) seen.count += 1;
      else result.set(key, { count: 1, last_sent_at: row.createdAt.toISOString(), last_sent_by: row.sentBy === 'helen' ? 'helen' : 'admin', next_allowed_at: new Date(row.createdAt.getTime() + nudgeGapMs).toISOString() });
    }
    return result;
  }

  /** An admin emails the owner of a refused request (at most once in 24 hours per person, whoever sent the last). */
  async sendByAdmin(requestId: string, actorId: string) {
    const request = await this.prisma.reservedAccountRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such static account request.');
    if (request.status !== 'refused') throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'request_not_refused', 'Only a refused request can be followed up by email.');
    if (await this.hasOpenAccount(request)) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'account_already_open', 'This person’s account number has opened since, so there is nothing to retry.');
    const recipient = await this.recipient(request);
    if (!recipient) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'no_recipient', 'This account has no email address to write to.');

    const nudge = await this.claim(request, recipient.email, 'admin', actorId);
    if (nudge === 'too_soon') {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'nudge_too_soon', 'This person was emailed in the last 24 hours. Try again once 24 hours have passed since the last email.');
    }
    try {
      await this.deliver(recipient, request);
    } catch (error) {
      await this.prisma.staticAccountNudge.delete({ where: { id: nudge.id } }).catch(() => undefined);
      this.logger.warn({ request: request.id, error: (error as Error).message }, 'Static account email failed');
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'email_failed', 'The email could not be sent. Try again shortly.');
    }
    await this.audit.record({ actorId, action: 'reserved_account.retry_emailed', targetType: 'reserved_account_request', targetId: request.id, after: { to: recipient.email, sent_by: 'admin' } });
    const summary = (await this.summaries([request])).get(ownerKey(request))!;
    return { object: 'static_account_nudge' as const, id: nudge.id, request_id: request.id, to: recipient.email, sent_by: 'admin' as const, sent_at: nudge.createdAt.toISOString(), ...summary };
  }

  /**
   * Helen's part of the hourly watch: everyone refused live more than 24 hours ago whom nobody has emailed and whose
   * account number has not opened since gets the email once.
   */
  async helenRun() {
    const refused = await this.prisma.reservedAccountRequest.findMany({
      where: { mode: 'live', status: 'refused', updatedAt: { lt: new Date(Date.now() - helenAfterMs) } },
      orderBy: { updatedAt: 'asc' },
    });
    const byOwner = new Map<string, ReservedAccountRequest>();
    for (const row of refused) if (!byOwner.has(ownerKey(row))) byOwner.set(ownerKey(row), row);
    const emailed = await this.summaries([...byOwner.values()]);
    let sent = 0;
    let skipped = 0;
    let failed = 0;
    for (const request of byOwner.values()) {
      if (sent >= helenBatch) break;
      if (emailed.has(ownerKey(request))) continue;
      if (await this.hasOpenAccount(request)) {
        skipped += 1;
        continue;
      }
      const recipient = await this.recipient(request);
      if (!recipient) {
        skipped += 1;
        continue;
      }
      const nudge = await this.claim(request, recipient.email, 'helen', null, true);
      if (nudge === 'too_soon') continue;
      try {
        await this.deliver(recipient, request);
        await this.audit.record({ actorId: null, action: 'reserved_account.retry_emailed', targetType: 'reserved_account_request', targetId: request.id, after: { to: recipient.email, sent_by: 'helen' } });
        sent += 1;
      } catch (error) {
        await this.prisma.staticAccountNudge.delete({ where: { id: nudge.id } }).catch(() => undefined);
        this.logger.warn({ request: request.id, error: (error as Error).message }, 'Helen’s static account email failed');
        failed += 1;
      }
    }
    return { sent, skipped, failed };
  }

  /**
   * Records the email before sending it, with the owner's row locked so two clicks (or Helen and an admin) never both
   * send: an admin only once 24 hours have passed since the last, Helen only to someone never emailed.
   */
  private async claim(request: ReservedAccountRequest, email: string, sentBy: 'admin' | 'helen', actorId: string | null, onlyFirst = false) {
    return this.prisma.$transaction(async tx => {
      if (request.customerId) await tx.$queryRaw`SELECT id FROM customers WHERE id = ${request.customerId}::uuid FOR UPDATE`;
      else await tx.$queryRaw`SELECT id FROM resellers WHERE id = ${request.resellerId}::uuid FOR UPDATE`;
      const last = await tx.staticAccountNudge.findFirst({ where: ownerWhere(request), orderBy: { createdAt: 'desc' } });
      if (last && (onlyFirst || last.createdAt.getTime() > Date.now() - nudgeGapMs)) return 'too_soon' as const;
      return tx.staticAccountNudge.create({ data: { requestId: request.id, mode: request.mode, resellerId: request.resellerId, customerId: request.customerId, sentBy, actorId, email } });
    });
  }

  /** Whether the owner has an account number open now in that mode and currency (any provider). */
  private async hasOpenAccount(request: ReservedAccountRequest) {
    const open = await this.prisma.reservedAccountRequest.count({ where: { ...ownerWhere(request), mode: request.mode, currency: request.currency, status: 'active' } });
    return open > 0;
  }

  /** Who to write to, under whose name, and where they try again. */
  private async recipient(request: ReservedAccountRequest) {
    const base = new URL(this.integrations.config.STOREFRONT_URL);
    if (request.customerId) {
      const customer = await this.prisma.customer.findUnique({ where: { id: request.customerId }, select: { email: true, name: true, status: true, storeId: true } });
      if (!customer || customer.status !== 'active' || !customer.email.includes('@')) return null;
      const store = await this.prisma.store.findUnique({ where: { id: customer.storeId }, select: { subdomain: true, name: true, resellerId: true } });
      const own = Boolean(store && store.subdomain !== 'bitocard');
      const host = own ? `${store!.subdomain}.${base.host}` : base.host;
      return {
        email: customer.email,
        name: customer.name,
        owner: 'customer' as const,
        brand: own ? store!.name : 'BitoCard',
        link: `${base.protocol}//${host}/account/wallet`,
        store: own ? { resellerId: store!.resellerId, name: store!.name } : undefined,
      };
    }
    const member = await this.prisma.resellerMember.findFirst({ where: { resellerId: request.resellerId, role: 'owner' }, include: { user: { select: { email: true, name: true, status: true } } } });
    if (!member || member.user.status !== 'active' || !member.user.email.includes('@')) return null;
    const dashboard = this.integrations.config.DASHBOARD_URL.replace(/\/+$/, '');
    return { email: member.user.email, name: member.user.name, owner: 'reseller' as const, brand: 'BitoCard', link: `${dashboard}/wallet/reserved-accounts`, store: undefined };
  }

  private async deliver(recipient: NonNullable<Awaited<ReturnType<StaticAccountNudgesService['recipient']>>>, request: ReservedAccountRequest) {
    await this.email.send(staticAccountRetryEmail(recipient.email, { name: recipient.name, brand: recipient.brand, owner: recipient.owner, currency: request.currency, link: recipient.link }), recipient.store);
  }
}
