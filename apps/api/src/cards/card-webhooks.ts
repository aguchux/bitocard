import { createHash } from 'node:crypto';
import { Controller, HttpCode, HttpStatus, Injectable, Logger, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { waitUntil } from '@vercel/functions';
import type { Request } from 'express';
import { Public } from '../auth/caller.js';
import { Encryption } from '../common/encryption.js';
import { ApiError } from '../common/errors/api-error.js';
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { PrismaService } from '../database/prisma.service.js';
import { type CardWebhook, type CardWebhookStatus, Prisma } from '../generated/prisma/client.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { ProductOnly } from '../products/product.js';
import { inSandbox } from '../integrations/endpoints.js';
import { bitnobNotice, bitnobWebhookValid } from './issuers/bitnob.js';
import type { IssuerNotice } from './issuers/issuer.js';
import { koraNotice, koraWebhookValid } from './issuers/kora.js';

/** After the first try (straight after receipt): 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours, 1 day. */
export const cardWebhookRetryMs = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000, 24 * 3600_000];
const maxAttempts = cardWebhookRetryMs.length + 1;
/** How long a claimed notification is left alone while it is processed. */
const leaseMs = 2 * 60_000;
/** A notification nothing handles yet is looked at again daily, in case a handler for its kind has arrived. */
const unhandledRecheckMs = 24 * 3600_000;
const keepProcessedMs = 90 * 24 * 3600_000;
const keepOthersMs = 365 * 24 * 3600_000;

/** What a handler made of a notification: done, or try again later (the issuer could not be read back). */
export type CardNoticeOutcome = 'processed' | 'retry';
export type CardNoticeHandler = (notice: IssuerNotice, issuer: string) => Promise<CardNoticeOutcome>;

const untrusted = () => new ApiError(HttpStatus.UNAUTHORIZED, 'authentication_error', 'signature_invalid', 'Webhook signature is missing or wrong.');

/**
 * Card issuers' notifications. Nothing is lost and nothing is trusted: each is verified, stored sealed (once per
 * distinct body, and once per issuer event ID) before it is acknowledged, then processed after the reply. Processing
 * only reads back what it names (a card, a movement or a transaction) from the issuer, through the handler registered
 * for its kind by the part of the cards module that owns it. A notification of a kind nothing handles yet is kept as
 * `unhandled` and looked at again daily; failures retry on `cardWebhookRetryMs` (the `cards` job).
 */
@Injectable()
export class CardWebhooksService {
  private readonly logger = new Logger('CardWebhooks');
  private readonly handlers: Array<{ prefix: string; handle: CardNoticeHandler }> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
  ) {}

  /** Registers who handles notifications whose event starts with `prefix` (the longest prefix wins). */
  on(prefix: string, handle: CardNoticeHandler) {
    this.handlers.push({ prefix, handle });
    this.handlers.sort((a, b) => b.prefix.length - a.prefix.length);
  }

  private handlerFor(eventType: string | null) {
    return eventType ? this.handlers.find(item => eventType.startsWith(item.prefix))?.handle : undefined;
  }

  async receiveBitnob(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!bitnobWebhookValid(this.integrations.config.BITNOB_WEBHOOK_SECRET, rawBody, signature)) throw untrusted();
    let payload: unknown = null;
    try {
      payload = JSON.parse(rawBody!.toString('utf8'));
    } catch {
      // Stored all the same: an admin can look at it, and nothing is acted on without what it names.
    }
    // Bitnob's sandbox and live share one address: the credentials in use say which cards it is about.
    return this.store(inSandbox(this.integrations.config, 'bitnob') ? 'bitnob_sandbox' : 'bitnob', rawBody!, bitnobNotice(payload));
  }

  /** Kora signs with its secret key over the body's `data`; its test and live keys say which cards it is about. */
  async receiveKora(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!koraWebhookValid(this.integrations.config.KORA_SECRET_KEY, rawBody, signature)) throw untrusted();
    const payload = JSON.parse(rawBody!.toString('utf8')) as unknown;
    return this.store(inSandbox(this.integrations.config, 'kora_cards') ? 'kora_sandbox' : 'kora', rawBody!, koraNotice(payload));
  }

  private async store(issuer: string, rawBody: Buffer, notice: IssuerNotice) {
    const bodyHash = createHash('sha256').update(rawBody).digest('hex');
    // The same event sent again with a different body (a retry with a new timestamp) is still one event.
    if (notice.eventId && (await this.prisma.cardWebhook.findFirst({ where: { issuer, eventId: notice.eventId }, select: { id: true } }))) {
      return { received: true, duplicate: true };
    }
    // Without the encryption key nothing can be stored safely: refuse, so the issuer retries once it is fixed.
    const bodyEncrypted = this.encryption().encrypt(rawBody.toString('utf8'));
    let row: CardWebhook;
    try {
      row = await this.prisma.cardWebhook.create({
        data: { issuer, bodyHash, bodyEncrypted, eventType: notice.eventType?.slice(0, 100), eventId: notice.eventId, issuerCardId: notice.issuerCardId, reference: notice.reference },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { received: true, duplicate: true };
      throw error;
    }
    waitUntil(this.process(row.id).catch(error => this.logger.error({ err: error, id: row.id }, 'Card notification processing failed')));
    return { received: true };
  }

  /** Processes notifications that are due (the `cards` job), and drops old ones. Safe to run twice. */
  async processDue(now = new Date()) {
    const due = await this.prisma.cardWebhook.findMany({
      where: { status: { in: ['received', 'unhandled'] }, attempts: { lt: maxAttempts }, nextAttemptAt: { lte: now } },
      orderBy: { nextAttemptAt: 'asc' },
      take: 50,
      select: { id: true },
    });
    const outcome = { processed: 0, unhandled: 0, retrying: 0, failed: 0 };
    for (const { id } of due) {
      const status = await this.process(id, now);
      if (status === 'processed') outcome.processed += 1;
      else if (status === 'unhandled') outcome.unhandled += 1;
      else if (status === 'failed') outcome.failed += 1;
      else if (status === 'received') outcome.retrying += 1;
    }
    const removed = await this.prisma.cardWebhook.deleteMany({
      where: {
        OR: [
          { status: 'processed', receivedAt: { lt: new Date(now.getTime() - keepProcessedMs) } },
          { status: { in: ['unhandled', 'failed'] }, receivedAt: { lt: new Date(now.getTime() - keepOthersMs) } },
        ],
      },
    });
    return { ...outcome, removed: removed.count };
  }

  /** One try: claim it, hand what it names to its handler. Returns the new status, or null when someone else has it. */
  async process(id: string, now = new Date()): Promise<CardWebhookStatus | null> {
    const row = await this.prisma.cardWebhook.findUnique({ where: { id } });
    if (!row) return null;
    const handle = this.handlerFor(row.eventType);
    if (!handle) {
      // Nothing handles it yet: kept, without spending its tries, and looked at again tomorrow.
      const parked = await this.prisma.cardWebhook.updateMany({
        where: { id, status: { in: ['received', 'unhandled'] }, nextAttemptAt: { lte: now } },
        data: { status: 'unhandled', nextAttemptAt: new Date(now.getTime() + unhandledRecheckMs) },
      });
      return parked.count ? 'unhandled' : null;
    }
    const claimed = await this.prisma.cardWebhook.updateMany({
      where: { id, status: { in: ['received', 'unhandled'] }, attempts: { lt: maxAttempts }, nextAttemptAt: { lte: now } },
      data: { status: 'received', attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + leaseMs) },
    });
    if (claimed.count === 0) return null;
    // Parking an unhandled notification never spends a try, so this is its real count.
    const attempts = row.attempts + 1;
    let outcome: CardNoticeOutcome;
    let error: string | null = null;
    try {
      outcome = await handle({ eventType: row.eventType, eventId: row.eventId, issuerCardId: row.issuerCardId, reference: row.reference }, row.issuer);
    } catch (failure) {
      outcome = 'retry';
      error = failure instanceof Error ? failure.message.slice(0, 500) : 'unknown error';
    }
    if (outcome === 'processed') {
      await this.prisma.cardWebhook.update({ where: { id }, data: { status: 'processed', processedAt: new Date(), lastError: null } });
      return 'processed';
    }
    const delay = cardWebhookRetryMs[attempts - 1];
    const status: CardWebhookStatus = delay === undefined ? 'failed' : 'received';
    await this.prisma.cardWebhook.update({
      where: { id },
      data: { status, lastError: error, nextAttemptAt: new Date(now.getTime() + (delay ?? 0)) },
    });
    return status;
  }

  private encryption() {
    const key = this.integrations.env.ENCRYPTION_KEY;
    if (!key) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'encryption_not_configured', 'Notifications cannot be stored yet.');
    return new Encryption(key);
  }
}

/** Card issuers' notifications. Public (each is signature-checked); the reply comes as soon as it is stored. */
@ApiExcludeController()
@Public()
@SkipIdempotency()
@Controller('webhooks/cards')
@ProductOnly('bitocard')
export class CardWebhooksController {
  constructor(private readonly webhooks: CardWebhooksService) {}

  @Post('bitnob')
  @HttpCode(HttpStatus.OK)
  bitnob(@Req() req: Request & { rawBody?: Buffer }) {
    return this.webhooks.receiveBitnob(req.rawBody, req.get('x-bitnob-signature'));
  }

  @Post('kora')
  @HttpCode(HttpStatus.OK)
  kora(@Req() req: Request & { rawBody?: Buffer }) {
    return this.webhooks.receiveKora(req.rawBody, req.get('x-korapay-signature'));
  }
}
