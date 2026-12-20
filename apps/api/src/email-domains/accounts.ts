import { Controller, Get, HttpStatus, Inject, Injectable, Logger, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { AuditService } from '../audit/audit.service.js';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, SessionOnly } from '../auth/caller.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { ApiError } from '../common/errors/api-error.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { adminId } from '../countries/countries.controller.js';
import { AccountDeletionService } from '../customers/account-deletion.js';
import { PrismaService } from '../database/prisma.service.js';
import type { EmailDomainClosure, Prisma } from '../generated/prisma/client.js';
import { EmailService, type EmailMessage } from '../notifications/email.service.js';
import { ProductOnly } from '../products/product.js';
import { FraudReserveService } from '../helen/fraud-reserve.js';
import { EmailDomainsService } from './email-domains.service.js';

/** How long an account found on a blocked domain has before it is closed. */
export const closeAfterMs = 24 * 60 * 60 * 1000;
const batch = 500;

export type ClosureKind = 'customer' | 'user';
export type ClosureStatus = 'waiting' | 'kept' | 'closed' | 'spared' | 'cleared';

const escape = (value: string) => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
const when = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function message(to: string, subject: string, paragraphs: string[]): EmailMessage {
  const html = [
    '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#070f4c">',
    `<h1 style="font-size:20px">${escape(subject)}</h1>`,
    ...paragraphs.map(paragraph => `<p style="font-size:15px;line-height:1.5">${escape(paragraph)}</p>`),
    '</div>',
  ].join('');
  return { to, subject, html, text: [subject, '', ...paragraphs].join('\n') };
}

export function customerWarningEmail(to: string, input: { store: string; domain: string; closeAt: Date }) {
  return message(to, `Your ${input.store} account will be closed in 24 hours`, [
    `Addresses from ${input.domain} are temporary inboxes, which ${input.store} no longer accepts. Your account (${to}) will be closed on ${when(input.closeAt)}, and its personal details removed.`,
    'Orders you have already made stay on record. Any money left in your wallets is withheld under our terms and the account is then deleted; an order or trade still open is settled first.',
    `You have been signed out and cannot sign in with this address. To keep shopping, sign up again with a permanent address, such as your personal or work email. Questions? Contact ${input.store}'s support.`,
  ]);
}

export function resellerWarningEmail(to: string, input: { domain: string; closeAt: Date; settingsUrl: string }) {
  return message(to, 'Your Seller HQ account will be closed in 24 hours', [
    `Addresses from ${input.domain} are temporary inboxes, which BitoCard no longer accepts. Your Seller HQ sign-in (${to}) will be closed on ${when(input.closeAt)}.`,
    `You have been signed out and cannot sign in with this address. To keep the account, contact BitoCard support from a permanent address before then, so we can move it to that address for you.`,
    'Any money left in your account is withheld under our terms and the account is then closed; open orders and payouts are settled first.',
  ]);
}

const statusOf = (row: EmailDomainClosure): ClosureStatus =>
  row.closedAt ? 'closed' : row.sparedAt ? 'spared' : row.clearedAt ? 'cleared' : row.keptReason ? 'kept' : 'waiting';

/** Blockers that are money at rest: moved to the fraud reserve, then the account is deleted at the next run. */
const moneyBlockers = new Set(['account_has_money', 'reseller_has_money']);

const keptLabels: Record<string, string> = {
  moved_to_reserve: 'Money moved to the fraud reserve; deleted at the next run',
  account_has_money: 'Wallet holds money',
  account_has_open_orders: 'Orders still open',
  account_has_gift_card_sales: 'Gift card sale being checked',
  account_has_airtime_trades: 'Airtime trades open',
  account_has_bank_deposits: 'Bank deposit open',
  account_has_payouts: 'Payout on its way',
  reseller_has_money: 'Reseller wallet holds money',
  reseller_has_open_orders: 'Reseller orders still processing',
  reseller_has_payouts: 'Reseller payout on its way',
  reseller_has_team: 'Other team members still use the account',
};

/**
 * Accounts already open on an email domain an admin has since blocked: store customers and Seller HQ people. Each one
 * found is signed out everywhere and emailed at once (sign-in on a blocked domain is refused), and closed 24 hours later,
 * unless by then its address is no longer on a blocked domain (support moved it to a permanent address, or the domain
 * was allowed again) or an admin spared it. Money an account holds (its wallets, a reseller owner's business's
 * topped-up funds and earnings) is moved into BitoCard's fraud reserve by Helen when it falls due, and the account is
 * deleted at the next run; open orders, trades, payouts and cards are settled first (checked again every run). Money
 * taken is given back if the account is spared or cleared before it is deleted. Closing removes the personal details and signs it out everywhere, keeping orders, payments and
 * the ledger (as a customer deleting their own account does); a reseller owner's business is suspended.
 */
@Injectable()
export class EmailDomainAccountsService {
  private readonly logger = new Logger('EmailDomainAccounts');

  constructor(
    private readonly prisma: PrismaService,
    private readonly domains: EmailDomainsService,
    private readonly deletion: AccountDeletionService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly reserve: FraudReserveService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The hourly job: new accounts on blocked domains warned, due ones closed or kept. Safe to run twice or late. */
  async run(now = new Date()) {
    const found = await this.find(now);
    const settled = await this.settle(now);
    return { found, ...settled };
  }

  /**
   * Accounts on a blocked domain (the domain itself or one or two levels below it) without an open, closed or spared
   * row. New sign-ups on blocked domains are refused, so these are accounts made before their domain was blocked.
   */
  private async find(now: Date) {
    const customers = await this.prisma.$queryRaw<Array<{ id: string; domain: string }>>`
      SELECT DISTINCT ON (c.id) c.id, d.domain
      FROM customers c
      CROSS JOIN LATERAL (SELECT lower(split_part(c.email, '@', 2)) AS ed) e
      JOIN email_domains d ON d.blocked AND d.domain IN (e.ed, regexp_replace(e.ed, '^[^.]+\\.', ''), regexp_replace(e.ed, '^([^.]+\\.){2}', ''))
      LEFT JOIN email_domain_closures x ON x.kind = 'customer' AND x.subject_id = c.id
      WHERE c.deleted_at IS NULL AND c.status = 'active' AND (x.id IS NULL OR (x.cleared_at IS NOT NULL AND x.spared_at IS NULL))
      ORDER BY c.id
      LIMIT ${batch}`;
    const users = await this.prisma.$queryRaw<Array<{ id: string; domain: string }>>`
      SELECT DISTINCT ON (u.id) u.id, d.domain
      FROM users u
      CROSS JOIN LATERAL (SELECT lower(split_part(u.email, '@', 2)) AS ed) e
      JOIN email_domains d ON d.blocked AND d.domain IN (e.ed, regexp_replace(e.ed, '^[^.]+\\.', ''), regexp_replace(e.ed, '^([^.]+\\.){2}', ''))
      LEFT JOIN email_domain_closures x ON x.kind = 'user' AND x.subject_id = u.id
      WHERE u.realm = 'reseller' AND u.status = 'active' AND (x.id IS NULL OR (x.cleared_at IS NOT NULL AND x.spared_at IS NULL))
      ORDER BY u.id
      LIMIT ${batch}`;
    const closeAfter = new Date(now.getTime() + closeAfterMs);
    let count = 0;
    for (const [kind, rows] of [['customer', customers], ['user', users]] as const) {
      for (const row of rows) {
        const reopened = { domain: row.domain, foundAt: now, closeAfter, warnedAt: null, closedAt: null, clearedAt: null, clearedReason: null, keptReason: null };
        const closure = await this.prisma.emailDomainClosure.upsert({
          where: { kind_subjectId: { kind, subjectId: row.id } },
          create: { kind, subjectId: row.id, domain: row.domain, foundAt: now, closeAfter },
          update: reopened,
        });
        // A block is a real block: signed out everywhere at once (and sign-in is refused), then deleted after the warning.
        if (kind === 'customer') await this.prisma.customerSession.updateMany({ where: { customerId: row.id, revokedAt: null }, data: { revokedAt: now } });
        else await this.prisma.session.updateMany({ where: { userId: row.id, revokedAt: null }, data: { revokedAt: now } });
        await this.warn(closure).catch(error => this.logger.warn({ err: error, closureId: closure.id }, 'Could not send the closure warning'));
        count += 1;
      }
    }
    return count;
  }

  private async warn(closure: EmailDomainClosure) {
    if (closure.kind === 'customer') {
      const customer = await this.prisma.customer.findUnique({ where: { id: closure.subjectId }, include: { store: { select: { name: true, resellerId: true } } } });
      if (!customer) return;
      await this.email.send(customerWarningEmail(customer.email, { store: customer.store.name, domain: closure.domain, closeAt: closure.closeAfter }));
    } else {
      const user = await this.prisma.user.findUnique({ where: { id: closure.subjectId } });
      if (!user) return;
      await this.email.send(resellerWarningEmail(user.email, { domain: closure.domain, closeAt: closure.closeAfter, settingsUrl: `${this.config.DASHBOARD_URL}/settings` }));
    }
    await this.prisma.emailDomainClosure.update({ where: { id: closure.id }, data: { warnedAt: new Date() } });
  }

  /** Every open row: cleared when the address is no longer blocked, closed when due and nothing keeps it, else kept. */
  private async settle(now: Date) {
    const open = await this.prisma.emailDomainClosure.findMany({ where: { closedAt: null, clearedAt: null, sparedAt: null }, orderBy: { closeAfter: 'asc' }, take: batch });
    let closed = 0;
    let kept = 0;
    let cleared = 0;
    for (const row of open) {
      const subject = await this.subject(row);
      // An admin's deletion (Helen > Suspicious accounts) stands whatever the address; only an admin cancels it.
      const reason = !subject ? 'gone' : row.source !== 'admin' && !(await this.domains.blockedDomain(subject.email)) ? 'address_allowed' : null;
      if (reason) {
        const claimed = await this.prisma.emailDomainClosure.updateMany({ where: { id: row.id, closedAt: null }, data: { clearedAt: now, clearedReason: reason, keptReason: null } });
        if (claimed.count && reason === 'address_allowed') await this.reserve.giveBackClosure(row.id, null, 'The address is no longer on a blocked domain');
        cleared += 1;
        continue;
      }
      if (row.closeAfter > now) continue;
      const blockers = row.kind === 'customer' ? await this.customerBlockers(row.subjectId) : await this.userBlockers(row.subjectId);
      // Money at rest moves to the fraud reserve; the account is deleted at the next run (money arriving meanwhile follows).
      const onlyMoney = blockers.length > 0 && blockers.every(code => moneyBlockers.has(code));
      const moved = onlyMoney ? await this.toReserve(row) : 0;
      if (blockers.length) {
        const keptReason = moved ? 'moved_to_reserve' : blockers.join(',');
        if (keptReason !== row.keptReason) await this.prisma.emailDomainClosure.update({ where: { id: row.id }, data: { keptReason } });
        kept += 1;
        continue;
      }
      const done = row.kind === 'customer' ? await this.deletion.erase(row.subjectId, now) : await this.eraseUser(row.subjectId, now);
      await this.prisma.emailDomainClosure.update({ where: { id: row.id }, data: { closedAt: now, keptReason: null } });
      if (done) {
        // Only that it happened and why: never the details that were removed.
        await this.audit.record({ actorId: null, action: row.source === 'admin' ? 'helen.account_deleted' : 'email_domain.account_closed', targetType: row.kind, targetId: row.subjectId, after: row.source === 'admin' ? { requested_by: row.requestedById } : { domain: row.domain } });
        closed += 1;
      }
    }
    return { closed, kept, cleared };
  }

  /**
   * Helen moves the money the account holds into the fraud reserve: a customer's wallets, or each business a Seller HQ
   * person owns (never a house account). Returns how many credits were made.
   */
  private async toReserve(row: EmailDomainClosure) {
    const targets =
      row.kind === 'customer'
        ? [{ kind: 'customer' as const, subjectId: row.subjectId }]
        : (await this.prisma.resellerMember.findMany({ where: { userId: row.subjectId, role: 'owner', reseller: { house: false } }, select: { resellerId: true } })).map(item => ({
            kind: 'reseller' as const,
            subjectId: item.resellerId,
          }));
    const reason = row.source === 'admin' ? `Account marked for deletion by an admin${row.reason ? `: ${row.reason}` : ''}` : `Account on a blocked email domain (${row.domain})`;
    let made = 0;
    for (const target of targets) {
      try {
        const credits = await this.reserve.sweep({ id: null, ...target }, reason, { closureId: row.id, description: 'Moved to the fraud reserve: account being deleted' });
        if (!credits.length) continue;
        made += credits.length;
        await this.audit.record({
          actorId: null,
          action: 'helen.closure_funds_reserved',
          targetType: target.kind,
          targetId: target.subjectId,
          after: { closure_id: row.id, reason, credits: credits.map(item => ({ id: item.id, mode: item.mode, currency: item.currency, amount: Number(item.amountMinor) })) },
        });
      } catch (error) {
        this.logger.warn({ err: error, closureId: row.id }, 'Helen could not move the account’s money to the fraud reserve');
      }
    }
    return made;
  }

  /** The account as it is now, or null when it was deleted or disabled meanwhile. */
  private async subject(row: EmailDomainClosure) {
    if (row.kind === 'customer') {
      const customer = await this.prisma.customer.findUnique({ where: { id: row.subjectId } });
      // An admin's deletion suspends the customer first, so a disabled one is still there to delete.
      return customer && !customer.deletedAt && (customer.status === 'active' || row.source === 'admin') ? customer : null;
    }
    const user = await this.prisma.user.findUnique({ where: { id: row.subjectId } });
    return user && user.status === 'active' ? user : null;
  }

  private async customerBlockers(customerId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) return [];
    return (await this.deletion.check(customer)).blockers.map(blocker => blocker.code);
  }

  /** A person who owns a reseller account closes only once it holds no money, nothing is processing and nobody else uses it. */
  private async userBlockers(userId: string) {
    const owned = await this.prisma.resellerMember.findMany({ where: { userId, role: 'owner' }, select: { resellerId: true } });
    const blockers = new Set<string>();
    for (const { resellerId } of owned) {
      const [money, orders, payouts, team] = await Promise.all([
        // Money held (never a debt owed to BitoCard, which stays on the suspended business's records).
        this.prisma.ledgerAccount.count({ where: { resellerId, customerId: null, mode: 'live', balanceMinor: { gt: 0n }, kind: { not: 'reseller_owed' } } }),
        this.prisma.order.count({ where: { resellerId, status: 'processing' } }),
        this.prisma.payout.count({ where: { resellerId, status: { in: ['pending', 'processing'] } } }),
        this.prisma.resellerMember.count({ where: { resellerId, userId: { not: userId }, user: { status: 'active' } } }),
      ]);
      if (money) blockers.add('reseller_has_money');
      if (orders) blockers.add('reseller_has_open_orders');
      if (payouts) blockers.add('reseller_has_payouts');
      if (team) blockers.add('reseller_has_team');
    }
    return [...blockers];
  }

  /**
   * Closes a Seller HQ person: their personal details and sign-ins removed, signed out everywhere, devices forgotten,
   * other teams left; a reseller account they own is suspended (its records stay). Claimed once.
   */
  private async eraseUser(userId: string, now: Date) {
    return this.prisma.$transaction(async tx => {
      const claimed = await tx.user.updateMany({
        where: { id: userId, status: 'active' },
        data: {
          email: `deleted.${userId}@deleted.bitocard.invalid`,
          name: 'Deleted account',
          passwordHash: null,
          phone: null,
          phoneVerifiedAt: null,
          status: 'disabled',
          mfaMethod: null,
          mfaEnabledAt: null,
          mfaRecoveryCodeHashes: [],
          mfaSetupMethod: null,
          mfaSetupSecretEncrypted: null,
          mfaSetupAt: null,
        },
      });
      if (claimed.count === 0) return false;
      await tx.userEmail.deleteMany({ where: { userId } });
      await tx.userPhone.deleteMany({ where: { userId } });
      await tx.oAuthAccount.deleteMany({ where: { userId } });
      await tx.verificationCode.deleteMany({ where: { userId } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.device.deleteMany({ where: { userId } });
      await tx.notificationPreference.deleteMany({ where: { userId } });
      const owned = await tx.resellerMember.findMany({ where: { userId, role: 'owner' }, select: { resellerId: true } });
      await tx.resellerMember.deleteMany({ where: { userId, role: { not: 'owner' } } });
      if (owned.length) await tx.reseller.updateMany({ where: { id: { in: owned.map(item => item.resellerId) }, house: false }, data: { status: 'suspended' } });
      return true;
    });
  }

  // ---- Admins ----

  async list(filter: { status?: ClosureStatus }) {
    const where: Prisma.EmailDomainClosureWhereInput = { source: 'email_domain', ...this.statusWhere(filter.status) };
    const open = { source: 'email_domain', closedAt: null, clearedAt: null, sparedAt: null };
    const [rows, waiting, kept, closed] = await Promise.all([
      this.prisma.emailDomainClosure.findMany({ where, orderBy: { closeAfter: 'asc' }, take: 200 }),
      this.prisma.emailDomainClosure.count({ where: { ...open, keptReason: null } }),
      this.prisma.emailDomainClosure.count({ where: { ...open, keptReason: { not: null } } }),
      this.prisma.emailDomainClosure.count({ where: { source: 'email_domain', closedAt: { not: null } } }),
    ]);
    return this.presentList(rows, { waiting, kept, closed });
  }

  private statusWhere(status?: ClosureStatus): Prisma.EmailDomainClosureWhereInput {
    return status === 'closed'
        ? { closedAt: { not: null } }
        : status === 'spared'
          ? { sparedAt: { not: null }, closedAt: null }
          : status === 'cleared'
            ? { clearedAt: { not: null }, sparedAt: null, closedAt: null }
            : status === 'kept'
              ? { closedAt: null, clearedAt: null, sparedAt: null, keptReason: { not: null } }
              : { closedAt: null, clearedAt: null, sparedAt: null, keptReason: null };
  }

  private async presentList(rows: EmailDomainClosure[], counts: { waiting: number; kept: number; closed: number }) {
    const { waiting, kept, closed } = counts;
    const customerIds = rows.filter(row => row.kind === 'customer').map(row => row.subjectId);
    const userIds = rows.filter(row => row.kind === 'user').map(row => row.subjectId);
    const [customers, users] = await Promise.all([
      this.prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true, email: true, store: { select: { name: true } } } }),
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true, memberships: { select: { role: true, reseller: { select: { id: true, name: true } } } } } }),
    ]);
    return {
      object: 'list' as const,
      counts: { waiting, kept, closed },
      data: rows.map(row => {
        const customer = customers.find(item => item.id === row.subjectId);
        const user = users.find(item => item.id === row.subjectId);
        const reasons = row.keptReason?.split(',').filter(Boolean) ?? [];
        return {
          object: 'email_domain_account' as const,
          id: row.id,
          kind: row.kind as ClosureKind,
          subject_id: row.subjectId,
          name: customer?.name ?? user?.name ?? null,
          email: customer?.email ?? user?.email ?? null,
          store: customer?.store.name ?? null,
          resellers: user?.memberships.map(item => ({ id: item.reseller.id, name: item.reseller.name, role: item.role })) ?? [],
          domain: row.domain,
          status: statusOf(row),
          found_at: row.foundAt.toISOString(),
          close_after: row.closeAfter.toISOString(),
          warned_at: row.warnedAt?.toISOString() ?? null,
          closed_at: row.closedAt?.toISOString() ?? null,
          cleared_reason: row.clearedReason,
          kept_reasons: reasons.map(code => ({ code, label: keptLabels[code] ?? code })),
        };
      }),
    };
  }

  /** An admin keeps an account open whatever its domain: it is never found or closed for it again. */
  async spare(actorId: string | null, id: string) {
    const row = await this.prisma.emailDomainClosure.findUnique({ where: { id } });
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such account.');
    if (row.closedAt) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'account_closed', 'This account was already closed.');
    if (!row.sparedAt) {
      await this.prisma.emailDomainClosure.update({ where: { id }, data: { sparedAt: new Date(), sparedById: actorId } });
      await this.reserve.giveBackClosure(id, actorId, 'Spared by an admin');
      await this.audit.record({ actorId, action: 'email_domain.account_spared', targetType: row.kind, targetId: row.subjectId, after: { domain: row.domain } });
    }
    return { object: 'email_domain_account' as const, id, status: 'spared' as const };
  }
}

class ListDto {
  @IsOptional() @IsIn(['waiting', 'kept', 'closed', 'spared', 'cleared'])
  status?: ClosureStatus;
}

/** Admin Settings > Email domains, accounts on blocked domains: waiting to close, kept, closed; operations spare one. */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@RealmOnly('admin')
@AdminRoles('operations', 'support', 'finance')
@Controller('admin/email-domains/accounts')
export class AdminEmailDomainAccountsController {
  constructor(private readonly accounts: EmailDomainAccountsService) {}

  @Get()
  list(@Query() query: ListDto) {
    return this.accounts.list(query);
  }

  @Post(':id/spare')
  @AdminRoles('operations')
  spare(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.spare(adminId(caller), id);
  }
}

@Module({ imports: [CheckoutModule], controllers: [AdminEmailDomainAccountsController], providers: [EmailDomainAccountsService, FraudReserveService], exports: [EmailDomainAccountsService] })
export class EmailDomainAccountsModule {}
