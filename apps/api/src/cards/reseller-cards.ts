import { Body, Controller, Get, HttpStatus, Injectable, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service.js';
import { type Caller, CurrentCaller, personOf, resellerOf, Roles, SessionOnly } from '../auth/caller.js';
import { CustomerWalletsService } from '../checkout/customer-wallets.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Card, CardStatus, LedgerMode, Prisma } from '../generated/prisma/client.js';
import { Mode } from '../ledger/mode.js';
import { ProductOnly } from '../products/product.js';
import { SettingsService } from '../settings/settings.service.js';
import { CardDisputesService } from './card-disputes.js';
import { CardIssuers } from './card-issuers.js';
import { CardMoneyService } from './card-money.js';
import { CardProgramsService, cardFeeMarkup, markedUpProgram, maxCardFeeMarkupBps, presentProgram } from './card-programs.js';
import { CardsService } from './cards.service.js';

const cardStatuses: CardStatus[] = ['creating', 'active', 'frozen', 'terminating', 'terminated', 'failed'];
const openStatuses: CardStatus[] = ['creating', 'active', 'frozen', 'terminating'];

class ListDto {
  /** A card status, or `open` (being made, active, frozen or closing). */
  @IsOptional() @IsIn([...cardStatuses, 'open']) status?: CardStatus | 'open';
  /** The last four digits, or the customer's name or email. */
  @IsOptional() @IsString() @Length(1, 120) q?: string;
}

class MarkupDto {
  /** Basis points on each of BitoCard's card fees (100 is 1%); held to your market's markup cap. */
  @Type(() => Number) @IsInt() @Min(0) @Max(maxCardFeeMarkupBps) markup_bps!: number;
}

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such card.');

/** Why the reseller's stores do not offer cards. */
type ClosedReason = 'not_enabled' | 'not_verified' | 'no_country';

/**
 * Virtual cards on resellers' stores, as the reseller sees them in SHQ (phase 7a of docs/BITOCARD_VIRTUAL_CARDS_PLAN.md):
 * whether their stores offer cards and why not, their markup on BitoCard's card fees and what customers pay, what they
 * earned, and their customers' cards (status, last four digits, balance, fees earned and disputes). Never card numbers,
 * expiry dates, the issuer or BitoCard's costs.
 */
@Injectable()
export class ResellerCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wallets: CustomerWalletsService,
    private readonly issuers: CardIssuers,
    private readonly programs: CardProgramsService,
    private readonly money: CardMoneyService,
    private readonly cards: CardsService,
    private readonly disputes: CardDisputesService,
    private readonly audit: AuditService,
  ) {}

  async overview(resellerId: string, mode: LedgerMode, filter: ListDto = {}) {
    const reseller = await this.prisma.reseller.findUniqueOrThrow({ where: { id: resellerId } });
    const [enabled, markup, stores] = await Promise.all([
      this.settings.isOn('reseller_virtual_cards', resellerId),
      cardFeeMarkup(this.prisma, reseller),
      this.prisma.store.findMany({ where: { resellerId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, subdomain: true, status: true, template: true } }),
    ]);
    const reason: ClosedReason | null = !reseller.country ? 'no_country' : !enabled ? 'not_enabled' : mode === 'live' && (reseller.status !== 'active' || !reseller.verifiedAt) ? 'not_verified' : null;
    const storeRows = await Promise.all(
      stores.map(async store => {
        const why = store.status !== 'published' ? 'not_published' : !(await this.wallets.enabled(reseller, mode, store)) ? 'wallets_off' : null;
        return { id: store.id, name: store.name, subdomain: store.subdomain, offered: reason === null && why === null, reason: reason ?? why };
      }),
    );

    const chosen = this.issuers.forNew(mode);
    const program = chosen.issuer && reseller.country ? await this.programs.resolve(chosen.issuer.code, reseller.country, mode) : null;
    const fees = (shown: NonNullable<typeof program>) => presentProgram(shown).fees;

    const where = this.cardWhere(resellerId, mode, filter);
    const [cards, openCount, holders, lots] = await Promise.all([
      this.prisma.card.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200, include: this.include }),
      this.prisma.card.count({ where: { resellerId, mode, status: { in: openStatuses }, cardholder: { ownerKind: 'customer' } } }),
      this.prisma.cardholder.count({ where: { resellerId, mode, ownerKind: 'customer' } }),
      this.prisma.earningsLot.groupBy({ by: ['currency', 'releasedAt'], where: { resellerId, mode, reference: { startsWith: 'card_fee:' }, reversedAt: null }, _sum: { amountMinor: true } }),
    ]);
    const presented = await this.present(cards, mode);
    const onCards = presented.filter(card => openStatuses.includes(card.status)).reduce((sum, card) => sum + card.balance + card.pending, 0);
    const earned = new Map<string, { currency: string; held: number; released: number }>();
    for (const lot of lots) {
      const row = earned.get(lot.currency) ?? { currency: lot.currency, held: 0, released: 0 };
      if (lot.releasedAt) row.released += Number(lot._sum.amountMinor ?? 0n);
      else row.held += Number(lot._sum.amountMinor ?? 0n);
      earned.set(lot.currency, row);
    }
    return {
      object: 'reseller_cards' as const,
      mode,
      available: reason === null,
      reason,
      stores: storeRows,
      markup,
      /** BitoCard's fees to you, and what your stores' customers pay with your markup (US cents; funding as basis points). */
      fees: program ? { bitocard: fees(program), customers: fees(markedUpProgram(program, markup.effective_bps)) } : null,
      totals: { open_cards: openCount, cardholders: holders, on_cards: onCards },
      earned: [...earned.values()],
      cards: presented,
    };
  }

  /** One of their customers' cards: the card, its loads, unloads and spending, and its disputes. Never card data. */
  async card(resellerId: string, mode: LedgerMode, id: string) {
    const card = await this.prisma.card.findFirst({ where: { id, resellerId, mode, cardholder: { ownerKind: 'customer' } }, include: this.include });
    if (!card) throw notFound();
    const [presented] = await this.present([card], mode);
    const [activity, disputes] = await Promise.all([this.money.activity(card), this.disputes.forCard(card)]);
    // Never the issuer's own dispute ID or our reference with it: the reseller sees the dispute in BitoCard's terms.
    const shown = disputes.map(row => ({ id: row.id, dispute_id: row.dispute_id, dispute_reference: row.dispute_reference, transaction_id: row.transaction_id, reason: row.reason, reason_label: row.reason_label, amount: row.amount, currency: row.currency, status: row.status, decided_at: row.decided_at, created_at: row.created_at }));
    return { ...presented, activity: activity.data, disputes: shown };
  }

  /** Sets their markup on card fees (owners and admins); audited. */
  async setMarkup(resellerId: string, userId: string, bps: number) {
    const before = await this.prisma.reseller.findUniqueOrThrow({ where: { id: resellerId } });
    const markup = await cardFeeMarkup(this.prisma, before);
    if (bps > markup.cap_bps) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'markup_above_cap', `Your markup on card fees can be at most ${markup.cap_bps / 100}%.`, 'markup_bps');
    }
    const after = await this.prisma.reseller.update({ where: { id: resellerId }, data: { cardFeeMarkupBps: bps } });
    if (before.cardFeeMarkupBps !== bps) {
      await this.audit.record({ actorId: userId, action: 'reseller.card_markup_set', targetType: 'reseller', targetId: resellerId, before: { card_fee_markup_bps: before.cardFeeMarkupBps }, after: { card_fee_markup_bps: bps } });
    }
    return cardFeeMarkup(this.prisma, after);
  }

  private readonly include = {
    cardholder: { select: { customer: { select: { id: true, name: true, email: true } } } },
    store: { select: { id: true, name: true } },
    movements: { where: { status: 'succeeded' as const }, select: { feeMarkupMinor: true } },
    disputes: { where: { status: { in: ['open' as const, 'filed' as const] } }, select: { id: true } },
  } satisfies Prisma.CardInclude;

  private cardWhere(resellerId: string, mode: LedgerMode, filter: ListDto): Prisma.CardWhereInput {
    const where: Prisma.CardWhereInput = { resellerId, mode, cardholder: { ownerKind: 'customer' }, status: filter.status === 'open' ? { in: openStatuses } : (filter.status ?? { not: 'failed' }) };
    const q = filter.q?.trim();
    if (q) {
      where.OR = [
        ...(/^\d{4}$/.test(q) ? [{ last4: q }] : []),
        { cardholder: { customer: { name: { contains: q, mode: 'insensitive' as const } } } },
        { cardholder: { customer: { email: { contains: q, mode: 'insensitive' as const } } } },
        { label: { contains: q, mode: 'insensitive' as const } },
      ];
    }
    return where;
  }

  private async present(cards: Array<Card & Prisma.CardGetPayload<{ include: ResellerCardsService['include'] }>>, mode: LedgerMode) {
    const money = await this.cards.money(
      cards.map(card => card.id),
      mode,
    );
    return cards.map(card => {
      const held = money.get(card.id) ?? { balance: 0n, pending: 0n, loading: 0n };
      const made = card.issuerCardId !== null && card.status !== 'failed';
      const earned = (made ? card.creationMarkupMinor : 0n) + card.movements.reduce((sum, movement) => sum + movement.feeMarkupMinor, 0n);
      return {
        object: 'reseller_card' as const,
        id: card.id,
        status: card.status,
        status_reason: card.statusReason,
        frozen_by: card.status === 'frozen' ? (card.frozenBy === 'holder' ? 'holder' : 'bitocard') : null,
        brand: card.brand,
        last4: card.last4,
        label: card.label,
        currency: 'USD',
        balance: Number(held.balance),
        pending: Number(held.pending),
        loading: Number(held.loading),
        /** Your markup on this card's fees so far (US cents), paid into your earnings in your currency. */
        markup_earned: Number(earned),
        open_disputes: card.disputes.length,
        customer: card.cardholder.customer ? { id: card.cardholder.customer.id, name: card.cardholder.customer.name, email: card.cardholder.customer.email } : null,
        store: card.store ? { id: card.store.id, name: card.store.name } : null,
        created_at: card.createdAt.toISOString(),
        terminated_at: card.terminatedAt?.toISOString() ?? null,
      };
    });
  }
}

@ApiExcludeController()
@SessionOnly()
@Controller('hosted-cards')
@ProductOnly('bitocard')
export class ResellerCardsController {
  constructor(private readonly cards: ResellerCardsService) {}

  /** Whether your stores offer cards, your markup and fees, what you earned, and your customers' cards. */
  @Get()
  @Roles('admin', 'finance', 'support')
  overview(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() query: ListDto) {
    return this.cards.overview(resellerOf(caller), mode, query);
  }

  @Put('markup')
  @Roles('admin')
  markup(@CurrentCaller() caller: Caller, @Body() body: MarkupDto) {
    return this.cards.setMarkup(resellerOf(caller), personOf(caller), body.markup_bps);
  }

  @Get(':id')
  @Roles('admin', 'finance', 'support')
  card(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.card(resellerOf(caller), mode, id);
  }
}
