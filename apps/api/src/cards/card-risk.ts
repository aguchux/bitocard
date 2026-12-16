import { Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Card, CardTransaction } from '../generated/prisma/client.js';
import { InboxService } from '../notifications/inbox.service.js';
import { CardMoneyService } from './card-money.js';
import { CardProgramsService, defaultBlockedMccs } from './card-programs.js';
import { CardsService } from './cards.service.js';

/** Cards still in use, which a risk action applies to. */
const openStatuses = ['active', 'frozen'] as const;

/**
 * Virtual cards' risk controls (docs/BITOCARD_VIRTUAL_CARDS_PLAN.md, section 12), beside the limits on loads:
 *
 * - a payment the issuer let through at a merchant category the programme blocks (gambling, crypto, money transfer)
 *   freezes the card for BitoCard and tells operations: the issuer should have declined it;
 * - an account that is suspended or blocked (a customer disabled or deleted, a reseller suspended, its store no longer
 *   published) has its cards frozen; lifting the suspension does not unfreeze them, an admin decides on the card's page;
 * - an account Helen closed for fraud has its cards closed, so their balances come back to its US dollar wallet and
 *   follow its other money into the fraud reserve.
 *
 * Freezes and closes are BitoCard's (`frozen_by: risk`): the holder can neither unfreeze nor close such a card.
 */
@Injectable()
export class CardRiskService {
  private readonly logger = new Logger('CardRisk');

  constructor(
    private readonly prisma: PrismaService,
    private readonly cards: CardsService,
    private readonly programs: CardProgramsService,
    private readonly inbox: InboxService,
    cash: CardMoneyService,
  ) {
    cash.onApplied((card, row) => this.checkMerchant(card, row));
  }

  /** The merchant categories the card's programme blocks (its market's programme, else BitoCard's defaults). */
  private async blockedFor(card: Card) {
    const holder = await this.prisma.cardholder.findUnique({ where: { id: card.cardholderId }, select: { customer: { select: { country: true } } } });
    const country = holder?.customer?.country;
    const program = country ? await this.programs.resolve(card.issuer, country, card.mode) : null;
    return program?.blockedMccs ?? [...defaultBlockedMccs];
  }

  /** Money taken at a blocked merchant category: the card is frozen for BitoCard and operations are told. */
  async checkMerchant(card: Card, row: CardTransaction) {
    if (!row.mcc || (row.kind !== 'authorisation' && row.kind !== 'settlement') || row.status === 'declined' || row.status === 'reversed') return;
    if (!(await this.blockedFor(card)).includes(row.mcc)) return;
    const fresh = await this.prisma.card.findUniqueOrThrow({ where: { id: card.id } });
    if (fresh.status === 'active' || (fresh.status === 'frozen' && fresh.frozenBy === 'holder')) {
      await this.cards.adminFreeze(fresh, 'Frozen by BitoCard: it was used at a kind of merchant BitoCard cards are not allowed for. Contact support.', 'risk').catch(error => {
        this.logger.error({ err: error, card: card.id }, 'Could not freeze a card used at a blocked merchant');
      });
    }
    await this.inbox.admins('admin.card.risk', {
      subject: `mcc:${row.id}`,
      title: `Card ${card.reference} used at a blocked merchant category`,
      body: `${row.merchantName ?? 'A merchant'} (category ${row.mcc}) took money from it, though the programme blocks that category. The card is frozen; check it with the card partner.`,
      link: `/orders/cards/${card.id}`,
      mode: card.mode,
    });
  }

  /** The `cards` job's risk part. Safe to run twice. */
  async job() {
    return { frozen: await this.freezeSuspended(), closed: await this.closeFraud() };
  }

  /** Active cards whose holder, seller or store is suspended, blocked or gone: frozen for BitoCard. */
  private async freezeSuspended() {
    const cards = await this.prisma.card.findMany({
      where: {
        status: 'active',
        OR: [
          { cardholder: { customer: { OR: [{ status: 'disabled' }, { deletedAt: { not: null } }] } } },
          { reseller: { status: 'suspended' } },
          { store: { status: { not: 'published' } } },
        ],
      },
      take: 100,
    });
    let frozen = 0;
    for (const card of cards) {
      try {
        await this.cards.adminFreeze(card, 'Frozen by BitoCard while the account is under review. Contact support.', 'risk');
        frozen += 1;
      } catch (error) {
        this.logger.warn({ err: error, card: card.id }, 'Could not freeze a suspended account’s card');
      }
    }
    return frozen;
  }

  /**
   * Accounts Helen closed for fraud: their cards closed, so the balances return to the wallet (and from there to the
   * fraud reserve, which follows money arriving after the sweep). A card with payments or loads still settling waits
   * for the next run.
   */
  private async closeFraud() {
    const suspects = await this.prisma.helenSuspect.findMany({ where: { kind: 'customer', status: 'actioned', action: 'deletion' }, select: { subjectId: true, actionDetail: true } });
    const fraud = suspects.filter(row => typeof (row.actionDetail as { fraud?: unknown } | null)?.fraud === 'string').map(row => row.subjectId);
    if (!fraud.length) return 0;
    const cards = await this.prisma.card.findMany({ where: { status: { in: [...openStatuses] }, cardholder: { customerId: { in: fraud } } }, take: 100 });
    let closed = 0;
    for (const card of cards) {
      try {
        await this.cards.adminTerminate(card, 'the account was closed for fraud');
        closed += 1;
      } catch (error) {
        if (!(error instanceof ApiError)) this.logger.warn({ err: error, card: card.id }, 'Could not close a fraud account’s card');
      }
    }
    return closed;
  }
}
