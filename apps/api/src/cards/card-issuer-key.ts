import { Body, Controller, Get, HttpStatus, Injectable, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp } from '../auth/caller.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import { inSandbox } from '../integrations/endpoints.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { ProductOnly } from '../products/product.js';
import { CardIssuers } from './card-issuers.js';
import { IssuerError } from './issuers/issuer.js';

const action = 'card.issuer_key_registered';

/** Bitnob's programmes that show card details through its secure page (plain prepaid never does). */
export const secureViewPrograms = ['prepaid_platinum', 'prepaid_premium'];

/**
 * The key Bitnob encrypts card details with (`POST /api/cards/encryption-key`). BitoCard makes an RSA key pair,
 * registers only the public half and throws the private half away at once, never storing, logging or returning it.
 * From then on Bitnob sends card numbers only encrypted to a key nobody holds, so a plain card number can never reach
 * BitoCard; holders see their details only through Bitnob's short-lived secure page (platinum and premium programmes).
 * Registering again replaces the key. Each registration is audited with the public key's fingerprint, which is also
 * where its status is read from (per environment, as Bitnob's sandbox and live keep their own).
 */
@Injectable()
export class CardIssuerKeyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly issuers: CardIssuers,
    private readonly integrations: IntegrationsService,
    private readonly audit: AuditService,
  ) {}

  async status() {
    const config = this.integrations.config;
    const environment = inSandbox(config, 'bitnob') ? ('sandbox' as const) : ('live' as const);
    const program = config.BITNOB_CARD_PROGRAM ?? 'prepaid';
    const last = await this.latest(environment);
    const registered = Boolean(last);
    const secureView = secureViewPrograms.includes(program);
    return {
      object: 'card_issuer_key' as const,
      issuer: 'bitnob',
      environment,
      configured: Boolean(config.BITNOB_CLIENT_ID?.trim() && config.BITNOB_CLIENT_SECRET?.trim()),
      program,
      secure_view: secureView,
      registered,
      registered_at: last?.at ?? null,
      registered_by: last?.by ?? null,
      fingerprint: last?.fingerprint ?? null,
      // Live card details can be shown only with both: a key nobody holds, and a programme with Bitnob's secure page.
      ready_for_live: registered && secureView,
      problems: [
        registered ? null : 'Register the card details key, so Bitnob never sends BitoCard a plain card number.',
        secureView ? null : 'Choose Bitnob’s prepaid_platinum or prepaid_premium programme (Settings > Integrations > Virtual cards): plain prepaid has no secure page for showing card details.',
      ].filter((item): item is string => item !== null),
    };
  }

  async register(actorId: string | null, reason: string) {
    const client = this.issuers.bitnob();
    if (!client) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'issuer_not_configured', 'Set Bitnob’s client ID and secret first (Settings > Integrations > Virtual cards).');
    const environment = inSandbox(this.integrations.config, 'bitnob') ? ('sandbox' as const) : ('live' as const);
    // The private key exists only inside this function and is never written anywhere.
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const fingerprint = createHash('sha256').update(publicKey).digest('hex');
    try {
      await client.request('POST', '/api/cards/encryption-key', { public_key_pem: publicKey });
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      const detail = error.message.replace(/^bitnob: /, '');
      throw new ApiError(
        error.definite ? HttpStatus.BAD_GATEWAY : HttpStatus.SERVICE_UNAVAILABLE,
        'api_error',
        error.definite ? 'issuer_refused' : 'issuer_unavailable',
        error.definite ? `Bitnob refused the key (${detail}). Register it again; if it keeps failing, ask Bitnob to enable card encryption.` : `Could not reach Bitnob (${detail}). Try again in a moment.`,
      );
    }
    await this.audit.record({ actorId, action, targetType: 'card_issuer', targetId: 'bitnob', before: null, after: { environment, fingerprint, reason } });
    return this.status();
  }

  private async latest(environment: 'live' | 'sandbox') {
    const rows = await this.prisma.auditLog.findMany({ where: { action, targetType: 'card_issuer', targetId: 'bitnob' }, orderBy: { createdAt: 'desc' }, take: 20, select: { createdAt: true, actorId: true, after: true } });
    for (const row of rows) {
      const after = (row.after && typeof row.after === 'object' ? row.after : {}) as { environment?: string; fingerprint?: string };
      if (after.environment === environment) return { at: row.createdAt.toISOString(), by: row.actorId, fingerprint: after.fingerprint ?? null };
    }
    return null;
  }
}

class RegisterKeyDto {
  @IsString() @Length(3, 300) reason!: string;
}

/** Admin: the card details key at Bitnob. Everyone with card access reads it; super admins register it after step-up. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/cards/issuer-key')
@ProductOnly('bitocard')
export class AdminCardIssuerKeyController {
  constructor(private readonly keys: CardIssuerKeyService) {}

  @AdminRoles('finance', 'operations', 'support')
  @Get()
  status() {
    return this.keys.status();
  }

  @AdminRoles('super_admin')
  @StepUp()
  @Post()
  register(@CurrentCaller() caller: Caller, @Body() body: RegisterKeyDto) {
    return this.keys.register(adminId(caller) || null, body.reason);
  }
}
