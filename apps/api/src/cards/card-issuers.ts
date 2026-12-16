import { Injectable } from '@nestjs/common';
import type { LedgerMode } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { inSandbox, urlsFor } from '../integrations/endpoints.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { BitnobClient } from './issuers/bitnob.js';
import type { CardIssuer } from './issuers/issuer.js';
import { SandboxCardIssuer } from './issuers/sandbox.issuer.js';

/** Why live cards cannot be made: no issuer set up, still in its sandbox, or BitoCard's adapter not built yet. */
export type IssuerUnavailable = 'issuer_not_configured' | 'issuer_in_sandbox' | 'issuer_adapter_not_built';

/**
 * Picks the card issuer for a mode. Test mode always gets BitoCard's sandbox issuer (never a real one, never real
 * money). Live uses Bitnob once it is set up with its Sandbox switch off; until its adapter is built (phase 6b of
 * docs/BITOCARD_VIRTUAL_CARDS_PLAN.md) live cards are unavailable. A card always stays with the issuer that made it
 * (`cards.issuer`), so `byCode` finds it again whatever is chosen for new cards.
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
  forNew(mode: LedgerMode): { issuer: CardIssuer; unavailable: null } | { issuer: null; unavailable: IssuerUnavailable } {
    if (mode === 'test') return { issuer: this.sandboxIssuer, unavailable: null };
    const config = this.integrations.config;
    if (!config.BITNOB_CLIENT_ID?.trim() || !config.BITNOB_CLIENT_SECRET?.trim()) return { issuer: null, unavailable: 'issuer_not_configured' };
    if (inSandbox(config, 'bitnob')) return { issuer: null, unavailable: 'issuer_in_sandbox' };
    return { issuer: null, unavailable: 'issuer_adapter_not_built' };
  }

  /** The issuer a card was made with. */
  byCode(code: string): CardIssuer | null {
    if (code === 'sandbox') return this.sandboxIssuer;
    return null;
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
