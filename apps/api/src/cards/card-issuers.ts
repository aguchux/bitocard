import { Injectable } from '@nestjs/common';
import type { LedgerMode } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { inSandbox, urlsFor } from '../integrations/endpoints.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { BitnobClient } from './issuers/bitnob.js';
import { BitnobCardIssuer, type BitnobProgram } from './issuers/bitnob.issuer.js';
import type { CardIssuer } from './issuers/issuer.js';
import { KoraClient, koraTestKey } from './issuers/kora.js';
import { KoraCardIssuer } from './issuers/kora.issuer.js';
import { SandboxCardIssuer } from './issuers/sandbox.issuer.js';

/** Why live cards cannot be made: no issuer set up, still in its sandbox, or BitoCard's adapter not built yet. */
export type IssuerUnavailable = 'issuer_not_configured' | 'issuer_in_sandbox' | 'issuer_adapter_not_built';

/**
 * Picks the card issuer for a mode. A card always stays with the issuer that made it (`cards.issuer`), so `byCode`
 * finds it again whatever is chosen for new cards.
 *
 * - Test mode: Bitnob's sandbox (`bitnob_sandbox`) for people's cards while Bitnob is set up with its Sandbox switch on
 *   (sandbox first, docs/BITOCARD_VIRTUAL_CARDS_PLAN.md phase 6b), else BitoCard's own sandbox issuer. Never real money.
 * - Live: unavailable until Bitnob's sandbox has been tried end to end and its contract signed (phase 0).
 * - Business cards: BitoCard's sandbox in test mode only; Bitnob's business cards need its corporate KYB.
 * - Kora (`kora_sandbox`, `kora`): its adapter is built but makes no new cards yet (its cardholder check needs a selfie
 *   and ID images uploaded to Kora first); `byCode` finds cards made with it.
 */
@Injectable()
export class CardIssuers {
  private readonly sandboxIssuer: SandboxCardIssuer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
  ) {
    this.sandboxIssuer = new SandboxCardIssuer(issuerCardId => this.mirroredBalance(issuerCardId));
  }

  /** The issuer new cards in this mode are made with, or why there is none. */
  forNew(mode: LedgerMode, options: { business?: boolean } = {}): { issuer: CardIssuer; unavailable: null } | { issuer: null; unavailable: IssuerUnavailable } {
    const config = this.integrations.config;
    const configured = Boolean(config.BITNOB_CLIENT_ID?.trim() && config.BITNOB_CLIENT_SECRET?.trim());
    const sandboxed = inSandbox(config, 'bitnob');
    if (mode === 'test') {
      const bitnob = !options.business && configured && sandboxed ? this.bitnobIssuer('sandbox') : null;
      return { issuer: bitnob ?? this.sandboxIssuer, unavailable: null };
    }
    if (!configured) return { issuer: null, unavailable: 'issuer_not_configured' };
    if (sandboxed) return { issuer: null, unavailable: 'issuer_in_sandbox' };
    return { issuer: null, unavailable: 'issuer_adapter_not_built' };
  }

  /** The issuer a card was made with: Bitnob's only while its credentials are for the same environment. */
  byCode(code: string): CardIssuer | null {
    if (code === 'sandbox') return this.sandboxIssuer;
    const sandboxed = inSandbox(this.integrations.config, 'bitnob');
    if (code === 'bitnob_sandbox') return sandboxed ? this.bitnobIssuer('sandbox') : null;
    if (code === 'bitnob') return sandboxed ? null : this.bitnobIssuer('live');
    if (code === 'kora_sandbox' || code === 'kora') {
      const environment = code === 'kora_sandbox' ? 'sandbox' : 'live';
      return inSandbox(this.integrations.config, 'kora_cards') === (environment === 'sandbox') ? this.koraIssuer(environment) : null;
    }
    return null;
  }

  /** The code a Kora notification belongs to, by which key is in use. */
  koraCode() {
    return inSandbox(this.integrations.config, 'kora_cards') ? 'kora_sandbox' : 'kora';
  }

  private koraIssuer(environment: 'live' | 'sandbox') {
    const client = this.kora(environment);
    return client ? new KoraCardIssuer(client, environment, this.integrations.config.KORA_CARD_BRAND ?? 'mastercard') : null;
  }

  /** Kora's client with BitoCard's secret key; never a test key for live cards. */
  kora(environment: 'live' | 'sandbox' = inSandbox(this.integrations.config, 'kora_cards') ? 'sandbox' : 'live') {
    const config = this.integrations.config;
    const key = config.KORA_SECRET_KEY?.trim();
    if (!key || (environment === 'live' && koraTestKey(key))) return null;
    return new KoraClient(key, urlsFor(config, environment).KORA_API_URL);
  }

  /** The code a Bitnob notification belongs to, by which environment its credentials are for. */
  bitnobCode() {
    return inSandbox(this.integrations.config, 'bitnob') ? 'bitnob_sandbox' : 'bitnob';
  }

  private bitnobIssuer(environment: 'live' | 'sandbox') {
    const client = this.bitnob(environment);
    if (!client) return null;
    const config = this.integrations.config;
    return new BitnobCardIssuer(client, environment, (config.BITNOB_CARD_PROGRAM ?? 'prepaid') as BitnobProgram);
  }

  /** Bitnob's client with BitoCard's saved credentials, at the address for the Sandbox switch (Test connection). */
  bitnob(environment: 'live' | 'sandbox' = inSandbox(this.integrations.config, 'bitnob') ? 'sandbox' : 'live') {
    const config = this.integrations.config;
    if (!config.BITNOB_CLIENT_ID?.trim() || !config.BITNOB_CLIENT_SECRET?.trim()) return null;
    return new BitnobClient(config.BITNOB_CLIENT_ID.trim(), config.BITNOB_CLIENT_SECRET.trim(), urlsFor(config, environment).BITNOB_API_URL);
  }

  /** The sandbox issuer's balance for a card is what BitoCard's ledger holds on it, so the two always agree. */
  private async mirroredBalance(issuerCardId: string) {
    const card = await this.prisma.card.findFirst({ where: { issuer: 'sandbox', issuerCardId }, select: { id: true, mode: true } });
    if (!card) return 0n;
    const account = await this.prisma.ledgerAccount.findUnique({
      where: { kind_mode_currency_ownerKey: { kind: 'card_balance', mode: card.mode, currency: 'USD', ownerKey: `card:${card.id}` } },
      select: { balanceMinor: true },
    });
    return account?.balanceMinor ?? 0n;
  }
}
