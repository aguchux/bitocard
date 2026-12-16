import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import { FxService } from '../fx/fx.service.js';
import { Prisma, type Card, type CardMovement, type CardTransaction, type LedgerMode } from '../generated/prisma/client.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { type AccountRef, LedgerService, type Line, type PreparedEntry, type Tx } from '../ledger/ledger.service.js';
import { minor } from '../ledger/mode.js';
import { InboxService } from '../notifications/inbox.service.js';
import { formatMoney } from '../notifications/templates.js';
import { CustomerWalletPayoutsService } from '../payouts/wallet-payouts.js';
import { CardIssuers } from './card-issuers.js';
import { disputeReference } from '../disputes/disputes.service.js';
import { defaultBlockedMccs, type ResolvedProgram } from './card-programs.js';
import { CardWebhooksService } from './card-webhooks.js';
import { cardReference, type CardIssuer, IssuerError, type IssuerMovement, type IssuerTransaction } from './issuers/issuer.js';

const usd = 'USD';
const minuteMs = 60_000;
const dayMs = 86_400_000;
/** One load per card in this window (issuers refuse faster ones). */
const loadGapMs = 2 * minuteMs;
/** New holders: their first 30 days, until 3 loads have succeeded. */
const newHolderDays = 30;
const newHolderLoads = 3;
/** A movement the issuer has no record of this long after asking never happened. */
const neverMadeAfterMs = 30 * minuteMs;
/** A movement still unclear this long after asking is shown to finance. */
const unclearAlertMs = 60 * minuteMs;
/** When an unclear movement is asked about again: 1, 2, 5, 10, then every 30 minutes. */
const checkScheduleMs = [minuteMs, 2 * minuteMs, 5 * minuteMs, 10 * minuteMs, 30 * minuteMs];
/** Issuers' transaction lists are read again from a little before the last sweep, so nothing at the edge is missed. */
const sweepOverlapMs = 10 * minuteMs;
/** Transactions are swept from closed cards for this long (late settlements and reversals). */
const closedSweepMs = 30 * dayMs;

const badRequest = (code: string, message: string, param?: string) => new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', code, message, param);
const busy = () => new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'card_service_busy', 'Cards are paused for a moment. Nothing has changed: try again later.');
const isUnique = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
const reasonOf = (error: IssuerError) => error.message.replace(/^\w+: (\d+ )?/, '');

const digits = (currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
/** Units of the wallet's currency per US dollar, for showing. */
const rateText = (walletAmount: bigint, currency: string, usdAmount: bigint) =>
  currency === usd || usdAmount === 0n
    ? '1'
    : new Prisma.Decimal(walletAmount.toString()).div(new Prisma.Decimal(10).pow(digits(currency))).div(new Prisma.Decimal(usdAmount.toString()).div(100)).toSignificantDigits(8).toString();

/**
 * A reseller's markup on one of BitoCard's card fees (rounded up): their part of what their store's customer pays.
 * Nothing on a fee BitoCard does not charge.
 */
export function feeMarkup(fee: bigint, markupBps: number) {
  if (fee <= 0n || markupBps <= 0) return 0n;
  return (fee * BigInt(markupBps) + 9_999n) / 10_000n;
}

/** The funding fee on a load: the programme's share of the amount (rounded up), at least its minimum. */
export function fundingFee(program: Pick<ResolvedProgram, 'fundingFeeBps' | 'fundingFeeMinCents'>, amount: bigint) {
  if (program.fundingFeeBps <= 0 && program.fundingFeeMinCents <= 0) return 0n;
  const share = (amount * BigInt(program.fundingFeeBps) + 9_999n) / 10_000n;
  const least = BigInt(program.fundingFeeMinCents);
  return share > least ? share : least;
}

/** The person whose wallet pays for and receives a card's money. */
/**
 * Who a card's money belongs to: a store customer (their wallets), or a reseller for their business's own cards (their
 * withdrawable earnings: cards take only money that could be withdrawn, and unloads return to it).
 */
export type CardOwner =
  | { kind?: 'customer'; customerId: string; storeId: string; country: string; mode: LedgerMode }
  | { kind: 'reseller'; resellerId: string; country: string; mode: LedgerMode };
export const isResellerOwner = (owner: CardOwner): owner is Extract<CardOwner, { kind: 'reseller' }> => owner.kind === 'reseller';

/**
 * The money side of virtual cards (phase 3 of docs/BITOCARD_VIRTUAL_CARDS_PLAN.md, section 6): the creation fee,
 * loading a card from the holder's withdrawable wallet money (with BitoCard's FX rate and funding fee), unloading it
 * back to a wallet, a closed card's balance returned, spending on the card posted to the ledger as the issuer reports
 * it, the float BitoCard keeps at each issuer, and the daily reconciliation.
 *
 * Money is always locked first, in the same transaction as the movement it is for, then the issuer is asked. A definite
 * refusal returns it; an unclear answer leaves the movement `unclear` to be read back by our reference (never sent
 * again). Every entry has a unique reference, so each posts once however often a step runs.
 */
@Injectable()
export class CardMoneyService implements OnModuleInit {
  private readonly logger = new Logger('CardMoney');
  private readonly appliedHandlers: Array<(card: Card, row: CardTransaction) => Promise<void>> = [];
  private readonly movementHandlers: Array<(card: Card, movement: CardMovement) => Promise<void>> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly fx: FxService,
    private readonly issuers: CardIssuers,
    private readonly webhooks: CardWebhooksService,
    private readonly withdrawals: CustomerWalletPayoutsService,
    private readonly integrations: IntegrationsService,
    private readonly inbox: InboxService,
  ) {}

  onModuleInit() {
    // A load or unload settled or refused: read it back by our reference (the notification only names it).
    const movement = async (notice: { issuerCardId: string | null; reference: string | null }) => {
      const row = notice.reference ? await this.prisma.cardMovement.findUnique({ where: { reference: notice.reference } }) : null;
      if (!row) return 'retry' as const;
      await this.check(row);
      return 'processed' as const;
    };
    this.webhooks.on('virtualcard.topup', movement);
    this.webhooks.on('virtualcard.withdrawal', movement);
    // Spending: the card's transactions are read back from the issuer.
    this.webhooks.on('virtualcard.transaction', async (notice, issuer) => {
      const card = notice.issuerCardId ? await this.prisma.card.findFirst({ where: { issuer, issuerCardId: notice.issuerCardId } }) : null;
      if (!card) return 'retry';
      await this.sweep(card);
      return 'processed';
    });
  }

  /** The card's owner (a store customer). */
  async ownerOf(card: Card): Promise<CardOwner | null> {
    const holder = await this.prisma.cardholder.findUnique({
      where: { id: card.cardholderId },
      select: { ownerKind: true, resellerId: true, reseller: { select: { country: true } }, customerId: true, customer: { select: { storeId: true, country: true } } },
    });
    if (holder?.ownerKind === 'reseller') return { kind: 'reseller', resellerId: holder.resellerId, country: holder.reseller.country ?? '', mode: card.mode };
    if (!holder?.customerId || !holder.customer) return null;
    return { customerId: holder.customerId, storeId: holder.customer.storeId, country: holder.customer.country ?? '', mode: card.mode };
  }

  private async holdDays(country: string) {
    const row = country ? await this.prisma.country.findUnique({ where: { code: country }, select: { payoutHoldDays: true } }) : null;
    return row?.payoutHoldDays ?? 15;
  }

  /** Each card's money in the ledger (US cents). */
  async balances(cardId: string, mode: LedgerMode) {
    const rows = await this.prisma.ledgerAccount.findMany({ where: { mode, currency: usd, ownerKey: `card:${cardId}` }, select: { kind: true, balanceMinor: true } });
    const of = (kind: string) => rows.find(row => row.kind === kind)?.balanceMinor ?? 0n;
    return { balance: of('card_balance'), pending: of('card_authorised'), moving: of('card_funding_pending') };
  }

  /** What `amount` US cents cost from the wallet in `currency` (rounded up), at BitoCard's rate. */
  private async walletCost(amount: bigint, currency: string) {
    if (currency === usd) return amount;
    return (await this.fx.covering(amount, usd, currency)).amount;
  }

  /** Moving US cents into a wallet in `currency`: what it receives (rounded down). */
  private async walletGets(amount: bigint, currency: string) {
    if (currency === usd) return amount;
    return (await this.fx.convert(amount, usd, currency)).amount;
  }

  /** The owner's wallet account in `currency`: a customer's wallet, or a reseller's withdrawable earnings. */
  walletRef(owner: CardOwner, currency: string): AccountRef {
    return isResellerOwner(owner) ? { kind: 'reseller_earnings', currency, resellerId: owner.resellerId } : { kind: 'customer_wallet', currency, customerId: owner.customerId };
  }

  /** Lines taking `walletAmount` of `currency` from the wallet and turning it into `usdAmount` US cents to spend. */
  private fromWallet(owner: CardOwner, currency: string, walletAmount: bigint, usdAmount: bigint): Line[] {
    if (currency === usd) return [{ account: this.walletRef(owner, usd), debit: walletAmount }];
    return [
      { account: this.walletRef(owner, currency), debit: walletAmount },
      { account: { kind: 'currency_exchange', currency }, credit: walletAmount },
      { account: { kind: 'currency_exchange', currency: usd }, debit: usdAmount },
    ];
  }

  /** Lines paying `usdAmount` US cents into the wallet in `currency` as `walletAmount`. */
  private intoWallet(owner: CardOwner, currency: string, usdAmount: bigint, walletAmount: bigint): Line[] {
    if (currency === usd) return [{ account: this.walletRef(owner, usd), credit: usdAmount }];
    return [
      { account: { kind: 'currency_exchange', currency: usd }, credit: usdAmount },
      { account: { kind: 'currency_exchange', currency }, debit: walletAmount },
      { account: this.walletRef(owner, currency), credit: walletAmount },
    ];
  }

  /** Writes the reverse of an entry already posted (every posting negated), once, under its own reference. */
  private async reverse(tx: Tx, reference: string, type: string, newReference: string, description: string) {
    const original = await tx.journalEntry.findUnique({ where: { reference }, include: { postings: { include: { account: { select: { kind: true } } } } } });
    if (!original) return null;
    const entry: PreparedEntry = {
      mode: original.mode,
      type,
      reference: newReference,
      resellerId: original.resellerId,
      description,
      metadata: (original.metadata ?? undefined) as Record<string, unknown> | undefined,
      postings: original.postings.map(posting => ({ accountId: posting.accountId, kind: posting.account.kind, amount: -posting.amountMinor })),
      platform: original.platform,
    };
    return this.ledger.write(tx, entry);
  }

  /**
   * Live cards stop while BitoCard's own money at a real issuer (the float less what is on cards) is below the floor:
   * nothing new is made or loaded, and finance is told once a day. BitoCard's sandbox issuer has no float.
   */
  async requireFloat(issuer: string, mode: LedgerMode, needed: bigint) {
    // Sandbox money is never real: BitoCard's own sandbox issuer and Bitnob's sandbox (test mode) have no floor.
    if (issuer === 'sandbox' || mode === 'test') return;
    const floor = BigInt(Math.round((this.integrations.config.CARD_FLOAT_MIN_USD ?? 500) * 100));
    const company = (await this.float(issuer, mode)).company;
    if (company - needed >= floor) return;
    const day = new Date().toISOString().slice(0, 10);
    await this.inbox.admins('admin.card.float_low', {
      subject: `${issuer}:${mode}:${day}`,
      title: 'Card float low: cards are paused',
      body: `BitoCard's balance at ${issuer} is ${formatMoney(company, usd)}, below the floor of ${formatMoney(floor, usd)}. New cards and loads are paused until it is topped up.`,
      link: '/orders/cards',
      mode,
    });
    throw busy();
  }

  /** BitoCard's money at an issuer per the ledger: the float, what is on cards, and the difference (its own balance there). */
  async float(issuer: string, mode: LedgerMode) {
    const floatRow = await this.prisma.ledgerAccount.findUnique({ where: { kind_mode_currency_ownerKey: { kind: 'card_float', mode, currency: usd, ownerKey: `provider:${issuer}` } }, select: { balanceMinor: true } });
    const cards = await this.prisma.$queryRaw<Array<{ total: bigint | null }>>`
      SELECT SUM(a.balance_minor) AS total FROM ledger_accounts a
      JOIN cards c ON a.owner_key = 'card:' || c.id::text
      WHERE a.mode = ${mode}::"LedgerMode" AND a.currency = 'USD' AND a.kind IN ('card_balance', 'card_authorised', 'card_funding_pending') AND c.issuer = ${issuer} AND c.mode = ${mode}::"LedgerMode"`;
    const ledger = floatRow?.balanceMinor ?? 0n;
    const onCards = BigInt(cards[0]?.total ?? 0n);
    return { ledger, onCards, company: ledger - onCards };
  }

  /** The creation fee, quoted in the paying wallet's currency. */
  async creationQuote(program: ResolvedProgram, currency: string, markupBps = 0) {
    const base = BigInt(program.creationFeeCents);
    const markup = feeMarkup(base, markupBps);
    const fee = base + markup;
    const cost = fee > 0n ? await this.walletCost(fee, currency) : 0n;
    return { fee, markup, currency, cost, rate: rateText(cost, currency, fee) };
  }

  /**
   * The creation fee is taken from the wallet (any of its money: it is BitoCard's fee, not money leaving BitoCard) in the
   * same transaction that writes the card, so the card is never made unpaid. Returned if the issuer refuses the card.
   */
  async createWithFee(owner: CardOwner, card: Prisma.CardUncheckedCreateInput & { id: string }, quote: { fee: bigint; currency: string; cost: bigint }) {
    const entry =
      quote.fee > 0n
        ? await this.ledger.prepare({
            mode: owner.mode,
            type: 'card_fee',
            reference: `card_fee:create:${card.id}`,
            resellerId: isResellerOwner(owner) ? owner.resellerId : undefined,
            description: 'Virtual card fee',
            metadata: { card_id: card.id, fee: { kind: 'creation', usd: String(quote.fee), currency: quote.currency, amount: String(quote.cost) } },
            lines: [...this.fromWallet(owner, quote.currency, quote.cost, quote.fee), { account: { kind: 'card_revenue', currency: usd, provider: card.issuer }, credit: quote.fee }],
          })
        : null;
    try {
      return await this.prisma.$transaction(async tx => {
        const created = await tx.card.create({ data: card });
        if (entry) await this.ledger.write(tx, entry);
        return created;
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'insufficient_funds') {
        throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'invalid_request_error', 'wallet_balance_low', isResellerOwner(owner) ? `Your withdrawable ${quote.currency} earnings do not cover the card fee of ${formatMoney(quote.cost, quote.currency)}.` : `Your ${quote.currency} wallet does not have the card fee of ${formatMoney(quote.cost, quote.currency)}. Add money first.`, 'currency');
      }
      throw error;
    }
  }

  /** Gives back a card's creation fee (the card was never made). Once. */
  async returnCreationFee(card: Card) {
    try {
      await this.prisma.$transaction(tx => this.reverse(tx, `card_fee:create:${card.id}`, 'card_fee_returned', `card_fee:create:${card.id}:returned`, 'Virtual card fee returned'));
    } catch (error) {
      if (!isUnique(error)) throw error;
    }
  }

  /**
   * The reseller's cut of a card fee (their markup), once the fee is final: out of `card_revenue` into their held
   * earnings in their own currency (at BitoCard's rate, rounded down; US dollars when there is no rate), with an earnings
   * lot released after the payout hold. Nothing for BitoCard's own stores.
   */
  private async prepareCut(card: Card, amount: bigint, kind: 'create' | 'fund' | 'unload', sourceId: string) {
    if (amount <= 0n) return null;
    const reseller = await this.prisma.reseller.findUnique({ where: { id: card.resellerId }, select: { id: true, house: true, countryRef: { select: { currency: true, payoutHoldDays: true } } } });
    if (!reseller || reseller.house) return null;
    let currency = reseller.countryRef?.currency ?? usd;
    let gets = amount;
    if (currency !== usd) {
      try {
        gets = (await this.fx.convert(amount, usd, currency)).amount;
      } catch {
        currency = usd;
        gets = amount;
      }
    }
    if (gets <= 0n) return null;
    const label = kind === 'create' ? 'card fee' : kind === 'fund' ? 'card load fee' : 'card unload fee';
    const entry = await this.ledger.prepare({
      mode: card.mode,
      type: 'card_fee_cut',
      reference: `card_fee_cut:${kind}:${sourceId}`,
      resellerId: reseller.id,
      description: `Your markup on a ${label}${card.last4 ? ` (•••• ${card.last4})` : ''}`,
      metadata: { card_id: card.id, fee: { kind, usd: String(amount), currency, amount: String(gets) } },
      lines: [
        { account: { kind: 'card_revenue', currency: usd, provider: card.issuer }, debit: amount },
        ...(currency === usd
          ? [{ account: { kind: 'reseller_earnings_held' as const, currency: usd, resellerId: reseller.id }, credit: amount }]
          : [
              { account: { kind: 'currency_exchange' as const, currency: usd }, credit: amount },
              { account: { kind: 'currency_exchange' as const, currency }, debit: gets },
              { account: { kind: 'reseller_earnings_held' as const, currency, resellerId: reseller.id }, credit: gets },
            ]),
      ],
    });
    const holdDays = reseller.countryRef?.payoutHoldDays ?? 15;
    return { entry, lot: { resellerId: reseller.id, mode: card.mode, currency, amountMinor: gets, reference: `card_fee:${kind}:${sourceId}`, releaseAt: new Date(Date.now() + holdDays * 24 * 3600_000) } };
  }

  private async writeCut(tx: Tx, cut: NonNullable<Awaited<ReturnType<CardMoneyService['prepareCut']>>>) {
    await this.ledger.write(tx, cut.entry);
    await tx.earningsLot.create({ data: cut.lot });
  }

  /** Pays the reseller their part of the creation fee once the card is made. Once. */
  async payCreationCut(card: Card) {
    const cut = await this.prepareCut(card, card.creationMarkupMinor, 'create', card.id);
    if (!cut) return;
    try {
      await this.prisma.$transaction(tx => this.writeCut(tx, cut));
    } catch (error) {
      if (!isUnique(error)) throw error;
    }
  }

  /**
   * A load quoted: the funding fee, the US cents taken in all, and what that costs from the wallet in `currency`, with
   * the checks that refuse it (minimum, the card's most, daily and monthly limits, one load per card per 2 minutes).
   */
  async fundQuote(card: Card, program: ResolvedProgram, input: { amount: number; currency: string }, markupBps = 0) {
    const amount = BigInt(input.amount);
    const currency = input.currency.toUpperCase();
    if (amount < BigInt(program.minLoadCents)) throw badRequest('amount_too_small', `The smallest load is ${formatMoney(BigInt(program.minLoadCents), usd)}.`, 'amount');
    const now = Date.now();
    const fresh = await this.newHolder(card.cardholderId, now);
    const money = await this.balances(card.id, card.mode);
    const most = BigInt(fresh ? Math.min(program.maxBalanceCents, program.newHolderMaxBalanceCents) : program.maxBalanceCents);
    if (money.balance + money.pending + money.moving + amount > most) {
      const room = most - money.balance - money.pending - money.moving;
      throw badRequest('card_balance_limit', `${fresh ? 'While your cards are new, a' : 'A'} card can hold up to ${formatMoney(most, usd)}. You can load up to ${formatMoney(room > 0n ? room : 0n, usd)} more.`, 'amount');
    }
    const recent = await this.prisma.cardMovement.findFirst({ where: { cardId: card.id, kind: 'fund', createdAt: { gt: new Date(now - loadGapMs) } }, select: { id: true } });
    if (recent) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'card_load_too_soon', 'One load per card every 2 minutes. Try again shortly.');
    const day = new Date(new Date(now).toISOString().slice(0, 10));
    const month = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
    const loads = { kind: 'fund' as const, status: { in: ['pending' as const, 'succeeded' as const, 'unclear' as const] }, card: { cardholderId: card.cardholderId } };
    const [today, thisMonth] = await Promise.all([
      this.prisma.cardMovement.aggregate({ where: { ...loads, createdAt: { gte: day } }, _sum: { amountMinor: true }, _count: true }),
      this.prisma.cardMovement.aggregate({ where: { ...loads, createdAt: { gte: month } }, _sum: { amountMinor: true } }),
    ]);
    if (today._count >= program.holderDailyLoads) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'card_load_limit', `You can load cards ${program.holderDailyLoads} times a day. Try again tomorrow.`);
    const daily = BigInt(fresh ? Math.min(program.dailyLoadCents, program.newHolderDailyLoadCents) : program.dailyLoadCents);
    if ((today._sum.amountMinor ?? 0n) + amount > daily) throw badRequest('card_daily_limit', `${fresh ? 'While your cards are new, you' : 'You'} can load up to ${formatMoney(daily, usd)} a day onto cards.`, 'amount');
    if ((thisMonth._sum.amountMinor ?? 0n) + amount > BigInt(program.monthlyLoadCents)) throw badRequest('card_monthly_limit', `You can load up to ${formatMoney(BigInt(program.monthlyLoadCents), usd)} a month onto cards.`, 'amount');
    const base = fundingFee(program, amount);
    const markup = feeMarkup(base, markupBps);
    const fee = base + markup;
    const total = amount + fee;
    const cost = await this.walletCost(total, currency);
    return { amount, fee, markup, total, currency, cost, rate: rateText(cost, currency, total) };
  }

  /**
   * Whether the holder still has new holders' lower limits: enrolled in the last 30 days and fewer than 3 loads
   * succeeded on their cards (the plan's section 12).
   */
  async newHolder(cardholderId: string, now = Date.now()) {
    const holder = await this.prisma.cardholder.findUnique({ where: { id: cardholderId }, select: { createdAt: true } });
    if (!holder || holder.createdAt.getTime() <= now - newHolderDays * 24 * 3600_000) return false;
    const loaded = await this.prisma.cardMovement.count({ where: { kind: 'fund', status: 'succeeded', card: { cardholderId } } });
    return loaded < newHolderLoads;
  }

  /**
   * Loads a card. The wallet amount is checked against what the holder could withdraw (cards take only withdrawable
   * money, the owner's rule) with the wallet locked, then moved to the card's `card_funding_pending` (the fee to
   * `card_revenue`) with the movement, before the issuer is asked.
   */
  async fund(card: Card, owner: CardOwner, quote: Awaited<ReturnType<CardMoneyService['fundQuote']>>) {
    await this.requireFloat(card.issuer, card.mode, quote.amount);
    const id = randomUUID();
    const reference = cardReference('bc_vcf', id);
    const holdDays = await this.holdDays(owner.country);
    const walletId = await this.ledger.accountId(card.mode, this.walletRef(owner, quote.currency));
    const entry = await this.ledger.prepare({
      mode: card.mode,
      type: 'card_fund',
      reference: `card_fund:${id}:lock`,
      resellerId: isResellerOwner(owner) ? owner.resellerId : undefined,
      description: `Loaded onto card •••• ${card.last4 ?? ''}`.trim(),
      metadata: { card_id: card.id, movement_id: id, conversion: quote.currency === usd ? undefined : { from: { amount: String(quote.cost), currency: quote.currency }, to: { amount: String(quote.total), currency: usd }, rate: quote.rate } },
      lines: [
        ...this.fromWallet(owner, quote.currency, quote.cost, quote.total),
        { account: { kind: 'card_funding_pending', currency: usd, cardId: card.id }, credit: quote.amount },
        ...(quote.fee > 0n ? [{ account: { kind: 'card_revenue' as const, currency: usd, provider: card.issuer }, credit: quote.fee }] : []),
      ],
    });
    const movement = await this.prisma
      .$transaction(async tx => {
        const locked = await this.ledger.lockBalances(tx, [walletId]);
        // A reseller's earnings are withdrawable as they stand; a customer's wallet holds money of both kinds.
        const available = isResellerOwner(owner) ? (locked.get(walletId) ?? 0n) : (await this.withdrawals.withdrawable(owner.customerId, card.mode, quote.currency, holdDays, tx, walletId)).available;
        if (quote.cost > available) {
          throw new ApiError(
            HttpStatus.PAYMENT_REQUIRED,
            'invalid_request_error',
            'insufficient_funds',
            isResellerOwner(owner)
              ? `You can load up to ${formatMoney(available, quote.currency)} from your withdrawable ${quote.currency} earnings now. Cards take only withdrawable earnings, never topped-up funds.`
              : `You can load up to ${formatMoney(available, quote.currency)} from this wallet now. Cards take money from top-ups and sales once ${holdDays} days have passed; bonuses, spin rewards and refunds can only be spent in the store.`,
            'amount',
          );
        }
        const row = await tx.cardMovement.create({
          data: { id, cardId: card.id, mode: card.mode, kind: 'fund', reference, amountMinor: quote.amount, sourceCurrency: quote.currency, sourceAmountMinor: quote.cost, rate: quote.rate, feeMinor: quote.fee, feeMarkupMinor: quote.markup, nextCheckAt: new Date(Date.now() + minuteMs) },
        });
        await this.ledger.write(tx, entry);
        return row;
      })
      .catch(error => {
        if (error instanceof ApiError && error.code === 'insufficient_funds' && error.message.startsWith('You can load')) throw error;
        if (error instanceof ApiError && error.code === 'insufficient_funds') {
          throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'invalid_request_error', 'wallet_balance_low', `Your ${quote.currency} wallet does not have ${formatMoney(quote.cost, quote.currency)}.`, 'amount');
        }
        throw error;
      });
    return this.send(card, movement, issuer => issuer.fund(card.issuerCardId!, quote.amount, reference));
  }

  /** An unload quoted: the fee, what reaches the wallet in `currency` (rounded down). */
  async unloadQuote(card: Card, program: ResolvedProgram, input: { amount: number; currency: string }, markupBps = 0) {
    const amount = BigInt(input.amount);
    const currency = input.currency.toUpperCase();
    const money = await this.balances(card.id, card.mode);
    if (amount > money.balance) throw badRequest('card_balance_low', `This card has ${formatMoney(money.balance, usd)} to move.`, 'amount');
    const base = BigInt(program.unloadFeeCents);
    const markup = feeMarkup(base, markupBps);
    const fee = base + markup;
    const net = amount - fee;
    if (net <= 0n) throw badRequest('amount_too_small', `Moving money off a card costs ${formatMoney(fee, usd)}: move more than that.`, 'amount');
    const gets = await this.walletGets(net, currency);
    if (gets <= 0n) throw badRequest('amount_too_small', 'This amount is too small to move.', 'amount');
    return { amount, fee, markup, net, currency, gets, rate: rateText(gets, currency, net) };
  }

  /** Moves money off a card into a wallet: set aside on the card first, then the issuer is asked. */
  async unload(card: Card, quote: Awaited<ReturnType<CardMoneyService['unloadQuote']>>) {
    const id = randomUUID();
    const reference = cardReference('bc_vcu', id);
    const entry = await this.ledger.prepare({
      mode: card.mode,
      type: 'card_unload_lock',
      reference: `card_unload:${id}:lock`,
      description: `Moving money off card •••• ${card.last4 ?? ''}`.trim(),
      metadata: { card_id: card.id, movement_id: id },
      lines: [
        { account: { kind: 'card_balance', currency: usd, cardId: card.id }, debit: quote.amount },
        { account: { kind: 'card_funding_pending', currency: usd, cardId: card.id }, credit: quote.amount },
      ],
    });
    const movement = await this.prisma
      .$transaction(async tx => {
        const row = await tx.cardMovement.create({
          data: { id, cardId: card.id, mode: card.mode, kind: 'unload', reference, amountMinor: quote.amount, sourceCurrency: quote.currency, sourceAmountMinor: quote.gets, rate: quote.rate, feeMinor: quote.fee, feeMarkupMinor: quote.markup, nextCheckAt: new Date(Date.now() + minuteMs) },
        });
        await this.ledger.write(tx, entry);
        return row;
      })
      .catch(error => {
        if (error instanceof ApiError && error.code === 'insufficient_funds') throw badRequest('card_balance_low', 'This card does not have that much to move.', 'amount');
        throw error;
      });
    return this.send(card, movement, issuer => issuer.unload(card.issuerCardId!, quote.amount, reference));
  }

  /** Asks the issuer, then settles, returns or leaves the movement unclear. */
  private async send(card: Card, movement: CardMovement, run: (issuer: CardIssuer) => Promise<IssuerMovement>) {
    const issuer = this.issuers.byCode(card.issuer);
    if (!issuer || !card.issuerCardId) return this.settle(movement, { id: null, reference: movement.reference, status: 'failed', feeMinor: null, reason: 'The card is not with our card partner.' });
    try {
      return await this.settle(movement, await run(issuer));
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      if (error.definite) return this.settle(movement, { id: null, reference: movement.reference, status: 'failed', feeMinor: null, reason: reasonOf(error) });
      this.logger.warn({ movement: movement.id, err: error.message }, 'Card movement unclear; reading it back later');
      return this.prisma.cardMovement.update({ where: { id: movement.id }, data: { status: 'unclear', attempts: { increment: 1 }, lastError: error.message.slice(0, 300), nextCheckAt: new Date(Date.now() + checkScheduleMs[0]) } });
    }
  }

  /** Applies the issuer's answer to a movement: settled, returned (refused), or still waiting. Claimed, so once. */
  async settle(movement: CardMovement, answer: IssuerMovement) {
    if (movement.status === 'succeeded' || movement.status === 'failed') return movement;
    if (answer.status === 'pending') {
      return this.prisma.cardMovement.update({ where: { id: movement.id }, data: { status: 'unclear', issuerMovementId: answer.id ?? movement.issuerMovementId, nextCheckAt: this.nextCheck(movement) } });
    }
    const card = await this.prisma.card.findUniqueOrThrow({ where: { id: movement.cardId } });
    const owner = await this.ownerOf(card);
    if (!owner) throw new Error(`Card ${card.id} has no owner`);
    const succeeded = answer.status === 'succeeded';
    const cost = answer.feeMinor && answer.feeMinor > 0n ? answer.feeMinor : 0n;
    const costLines: Line[] = cost > 0n ? [{ account: { kind: 'card_costs', currency: usd, provider: card.issuer }, debit: cost }, { account: { kind: 'card_float', currency: usd, provider: card.issuer }, credit: cost }] : [];
    const settled = succeeded
      ? await this.ledger.prepare({
          mode: card.mode,
          type: movement.kind === 'fund' ? 'card_fund_settled' : 'card_unload',
          reference: movement.kind === 'fund' ? `card_fund:${movement.id}` : `card_unload:${movement.id}`,
          resellerId: isResellerOwner(owner) ? owner.resellerId : undefined,
          description: movement.kind === 'fund' ? `Loaded onto card •••• ${card.last4 ?? ''}`.trim() : `Moved from card •••• ${card.last4 ?? ''}`.trim(),
          metadata: { card_id: card.id, movement_id: movement.id },
          lines:
            movement.kind === 'fund'
              ? [{ account: { kind: 'card_funding_pending', currency: usd, cardId: card.id }, debit: movement.amountMinor }, { account: { kind: 'card_balance', currency: usd, cardId: card.id }, credit: movement.amountMinor }, ...costLines]
              : [
                  { account: { kind: 'card_funding_pending', currency: usd, cardId: card.id }, debit: movement.amountMinor },
                  ...(movement.feeMinor > 0n ? [{ account: { kind: 'card_revenue' as const, currency: usd, provider: card.issuer }, credit: movement.feeMinor }] : []),
                  ...this.intoWallet(owner, movement.sourceCurrency, movement.amountMinor - movement.feeMinor, movement.sourceAmountMinor),
                  ...costLines,
                ],
        })
      : null;
    const cut = succeeded ? await this.prepareCut(card, movement.feeMarkupMinor, movement.kind === 'fund' ? 'fund' : 'unload', movement.id) : null;
    const updated = await this.prisma.$transaction(async tx => {
      const claimed = await tx.cardMovement.updateMany({
        where: { id: movement.id, status: { in: ['pending', 'unclear'] } },
        data: { status: succeeded ? 'succeeded' : 'failed', issuerMovementId: answer.id ?? movement.issuerMovementId, lastError: succeeded ? null : (answer.reason?.slice(0, 300) ?? null), completedAt: new Date(), nextCheckAt: null },
      });
      if (claimed.count !== 1) return null;
      if (settled) await this.ledger.write(tx, settled);
      if (cut) await this.writeCut(tx, cut);
      if (!settled && movement.kind === 'fund') await this.reverse(tx, `card_fund:${movement.id}:lock`, 'card_fund_returned', `card_fund:${movement.id}:returned`, 'Card load returned');
      else if (!settled) await this.reverse(tx, `card_unload:${movement.id}:lock`, 'card_unload_returned', `card_unload:${movement.id}:returned`, 'Card unload returned to the card');
      return tx.cardMovement.findUniqueOrThrow({ where: { id: movement.id } });
    });
    if (!updated) return this.prisma.cardMovement.findUniqueOrThrow({ where: { id: movement.id } });
    await this.mirror(card);
    await this.tellMovement(card, owner, updated);
    return updated;
  }

  private nextCheck(movement: CardMovement) {
    return new Date(Date.now() + checkScheduleMs[Math.min(movement.attempts, checkScheduleMs.length - 1)]);
  }

  /** Reads an unclear (or interrupted) movement back from the issuer by our reference. */
  async check(movement: CardMovement, now = new Date()) {
    if (movement.status === 'succeeded' || movement.status === 'failed') return movement;
    const card = await this.prisma.card.findUniqueOrThrow({ where: { id: movement.cardId } });
    const issuer = this.issuers.byCode(card.issuer);
    if (!issuer || !card.issuerCardId) return movement;
    let answer: IssuerMovement | null;
    try {
      answer = await issuer.movement(card.issuerCardId, movement.reference);
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      return this.waitLonger(movement, now, error.message);
    }
    if (!answer) {
      if (movement.createdAt.getTime() < now.getTime() - neverMadeAfterMs) {
        return this.settle(movement, { id: null, reference: movement.reference, status: 'failed', feeMinor: null, reason: 'Our card partner never received it.' });
      }
      return this.waitLonger(movement, now, 'Not found yet');
    }
    return this.settle(movement, answer);
  }

  private async waitLonger(movement: CardMovement, now: Date, why: string) {
    const updated = await this.prisma.cardMovement.update({ where: { id: movement.id }, data: { status: 'unclear', attempts: { increment: 1 }, lastError: why.slice(0, 300), nextCheckAt: this.nextCheck(movement) } });
    if (movement.createdAt.getTime() < now.getTime() - unclearAlertMs) {
      await this.inbox.admins('admin.card.movement_unclear', {
        subject: movement.id,
        title: 'Card load or unload unclear',
        body: `${movement.kind === 'fund' ? 'A load' : 'An unload'} of ${formatMoney(movement.amountMinor, usd)} (${movement.reference}) is still unclear an hour later. Check it with the card partner.`,
        link: '/orders/cards',
        mode: movement.mode,
      });
    }
    return updated;
  }

  /**
   * A closed card's balance goes back to the holder's US dollar wallet, withdrawable again (the issuer returns it to
   * BitoCard's balance when it closes a card); a business card's to the reseller's US dollar earnings. Run again whenever
   * a late reversal or refund adds to a closed card.
   */
  async refundClosed(card: Card) {
    if (card.status !== 'terminated') return null;
    const owner = await this.ownerOf(card);
    if (!owner) return null;
    const balanceId = await this.ledger.accountId(card.mode, { kind: 'card_balance', currency: usd, cardId: card.id });
    const walletRef = this.walletRef(owner, usd);
    const walletId = await this.ledger.accountId(card.mode, walletRef);
    const movement = await this.prisma.$transaction(async tx => {
      const balance = (await this.ledger.lockBalances(tx, [balanceId])).get(balanceId) ?? 0n;
      if (balance <= 0n) return null;
      const id = randomUUID();
      const row = await tx.cardMovement.create({
        data: { id, cardId: card.id, mode: card.mode, kind: 'termination_refund', reference: cardReference('bc_vcu', id), amountMinor: balance, sourceCurrency: usd, sourceAmountMinor: balance, rate: '1', status: 'succeeded', completedAt: new Date() },
      });
      await this.ledger.write(tx, {
        mode: card.mode,
        type: 'card_unload',
        reference: `card_unload:${id}`,
        resellerId: isResellerOwner(owner) ? owner.resellerId : null,
        description: `Balance of closed card •••• ${card.last4 ?? ''}`.trim(),
        metadata: { card_id: card.id, movement_id: id },
        postings: [
          { accountId: balanceId, kind: 'card_balance', amount: balance },
          { accountId: walletId, kind: walletRef.kind, amount: -balance },
        ],
      });
      return row;
    });
    if (movement) {
      await this.mirror(card);
      await this.tellMovement(card, owner, movement);
    }
    return movement;
  }

  /** Reads the card's transactions from the issuer since its last sweep and posts what is new. */
  async sweep(card: Card) {
    const issuer = this.issuers.byCode(card.issuer);
    if (!issuer || !card.issuerCardId) return 0;
    const started = new Date();
    let list: IssuerTransaction[];
    try {
      list = await issuer.transactions(card.issuerCardId, card.lastSweptAt ? new Date(card.lastSweptAt.getTime() - sweepOverlapMs) : null);
    } catch (error) {
      if (error instanceof IssuerError) return 0;
      throw error;
    }
    let applied = 0;
    for (const item of [...list].sort((a, b) => a.at.getTime() - b.at.getTime())) {
      if (await this.applyTransaction(card, item)) applied += 1;
    }
    await this.prisma.card.update({ where: { id: card.id }, data: { lastSweptAt: started } });
    return applied;
  }

  /**
   * Posts one transaction the issuer reported, once (unique per card and issuer ID; each entry's reference is the row's).
   * An authorisation holds money (`card_balance` to `card_authorised`); its settlement pays the merchant from the float,
   * with any difference from what was held put right; a reversal releases the hold; a merchant refund comes back to the
   * card; an issuer's fee is passed through at cost; a decline moves nothing and the holder is told why.
   */
  /**
   * Issuers that do not link a settlement or reversal to its authorisation (Bitnob): the oldest authorisation still
   * held on the card at the same merchant, the same amount first. BitoCard's sandbox always links them.
   */
  private async unlinkedParent(card: Card, item: IssuerTransaction, amount: bigint) {
    if (card.issuer === 'sandbox' || (item.kind !== 'settlement' && item.kind !== 'reversal')) return null;
    const open = await this.prisma.cardTransaction.findMany({
      where: { cardId: card.id, kind: 'authorisation', status: 'pending', merchantName: item.merchantName, createdAt: { lte: new Date(item.at.getTime() + 60_000) } },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    return open.find(row => row.amountMinor === amount) ?? open[0] ?? null;
  }

  async applyTransaction(card: Card, item: IssuerTransaction): Promise<CardTransaction | null> {
    const amount = item.amountMinor < 0n ? -item.amountMinor : item.amountMinor;
    const existing = await this.prisma.cardTransaction.findUnique({ where: { cardId_issuerTransactionId: { cardId: card.id, issuerTransactionId: item.id } } });
    const finishes = item.kind === 'settlement' || item.kind === 'reversal' || item.status === 'settled' || item.status === 'reversed';
    if (existing && !(existing.kind === 'authorisation' && existing.status === 'pending' && finishes)) return null;

    const balance = { kind: 'card_balance' as const, currency: usd, cardId: card.id };
    const authorised = { kind: 'card_authorised' as const, currency: usd, cardId: card.id };
    const floatAccount = { kind: 'card_float' as const, currency: usd, provider: card.issuer };
    // The authorisation this finishes: the row itself (same issuer ID) or its parent.
    const parent =
      existing ??
      (item.parentId
        ? await this.prisma.cardTransaction.findUnique({ where: { cardId_issuerTransactionId: { cardId: card.id, issuerTransactionId: item.parentId } } })
        : await this.unlinkedParent(card, item, amount));
    const held = parent && parent.kind === 'authorisation' && parent.status === 'pending' ? parent : null;
    const reversing = item.kind === 'reversal' || item.status === 'reversed';
    const settling = !reversing && (item.kind === 'settlement' || (existing !== null && item.status === 'settled'));

    let lines: Line[] = [];
    let type = '';
    if (item.kind === 'authorisation' && !existing && item.status === 'pending') {
      type = 'card_authorisation';
      lines = [{ account: balance, debit: amount }, { account: authorised, credit: amount }];
    } else if (item.kind === 'authorisation' && !existing && item.status === 'settled') {
      type = 'card_settlement';
      lines = [{ account: balance, debit: amount }, { account: floatAccount, credit: amount }];
    } else if (settling) {
      type = 'card_settlement';
      if (held) {
        lines = [{ account: authorised, debit: held.amountMinor }, { account: floatAccount, credit: amount }];
        if (amount > held.amountMinor) lines.push({ account: balance, debit: amount - held.amountMinor });
        if (amount < held.amountMinor) lines.push({ account: balance, credit: held.amountMinor - amount });
      } else {
        lines = [{ account: balance, debit: amount }, { account: floatAccount, credit: amount }];
      }
    } else if (reversing) {
      type = 'card_reversal';
      if (held) lines = [{ account: authorised, debit: held.amountMinor }, { account: balance, credit: held.amountMinor }];
    } else if (item.kind === 'refund') {
      type = 'card_refund';
      lines = [{ account: floatAccount, debit: amount }, { account: balance, credit: amount }];
    } else if (item.kind === 'fee') {
      type = 'card_issuer_fee';
      lines = [{ account: balance, debit: amount }, { account: floatAccount, credit: amount }];
    }
    lines = lines.filter(line => (line.debit ?? line.credit ?? 0n) > 0n);

    const rowId = existing?.id ?? randomUUID();
    // Prepared before the transaction (it may create ledger accounts, which must not wait on the transaction's lock).
    const entry = lines.length
      ? await this.ledger.prepare({
          mode: card.mode,
          type,
          reference: `card_txn:${rowId}:${type}`,
          description: `${item.merchantName ?? 'Card payment'} on card •••• ${card.last4 ?? ''}`.trim(),
          metadata: { card_id: card.id, card_transaction_id: rowId },
          lines,
        })
      : null;
    const rowData = {
      id: rowId,
      cardId: card.id,
      mode: card.mode,
      issuerTransactionId: item.id,
      kind: item.kind,
      status: item.kind === 'decline' ? ('declined' as const) : item.status,
      amountMinor: amount,
      merchantAmountMinor: item.merchantAmountMinor,
      merchantCurrency: item.merchantCurrency,
      merchantName: item.merchantName?.slice(0, 120) ?? null,
      merchantCountry: item.merchantCountry,
      mcc: item.mcc,
      declineReason: item.declineReason?.slice(0, 200) ?? null,
      parentId: held && held.id !== existing?.id ? held.id : null,
      authorisedAt: item.kind === 'authorisation' ? item.at : null,
      settledAt: item.status === 'settled' || settling ? item.at : null,
    };
    const write = async (withEntry: boolean) =>
      this.prisma.$transaction(async tx => {
        const row = existing
          ? await tx.cardTransaction.update({ where: { id: existing.id }, data: { status: reversing ? 'reversed' : 'settled', settledAt: settling ? item.at : existing.settledAt } })
          : await tx.cardTransaction.create({ data: rowData });
        if (held && held.id !== row.id) await tx.cardTransaction.update({ where: { id: held.id }, data: { status: reversing ? 'reversed' : 'settled', settledAt: settling ? item.at : held.settledAt } });
        if (withEntry && entry) await this.ledger.write(tx, entry);
        return row;
      });
    let row: CardTransaction;
    try {
      row = await write(true);
    } catch (error) {
      if (isUnique(error)) return null;
      if (!(error instanceof ApiError && error.code === 'insufficient_funds')) throw error;
      // The issuer let more be spent than the card holds per BitoCard's books: recorded, and finance told; the daily
      // reconciliation shows the difference until it is put right.
      this.logger.error({ card: card.id, transaction: item.id }, 'Card transaction exceeds the card balance in the ledger');
      row = await write(false).catch(inner => {
        if (isUnique(inner)) return null as unknown as CardTransaction;
        throw inner;
      });
      await this.inbox.admins('admin.card.reconciliation_mismatch', {
        subject: `txn:${card.id}:${item.id}`,
        title: 'Card spending exceeds its balance',
        body: `A ${item.kind} of ${formatMoney(amount, usd)} on card ${card.reference} is more than BitoCard's books hold on the card. It was recorded without moving money; check it with the card partner.`,
        link: '/orders/cards',
        mode: card.mode,
      });
      if (!row) return null;
    }
    if (item.kind === 'decline') await this.declined(card, row);
    for (const handler of this.appliedHandlers) {
      await handler(card, row).catch(error => this.logger.error({ err: error, card: card.id, transaction: row.id }, 'Card transaction handler failed'));
    }
    await this.mirror(card);
    if (card.status === 'terminated') await this.refundClosed(card);
    return row;
  }

  /**
   * The decline guard (plan, section 12): every decline counted and told to the holder with why and what to do; a
   * second within 24 hours also suggests freezing the card, since issuers close cards after repeated declines.
   */
  private async declined(card: Card, row: CardTransaction) {
    const updated = await this.prisma.card.update({ where: { id: card.id }, data: { declineCount: { increment: 1 } } });
    const owner = await this.ownerOf(card);
    if (!owner) return;
    const name = `•••• ${card.last4 ?? ''}`.trim();
    if (isResellerOwner(owner)) {
      await this.inbox.reseller(owner.resellerId, 'card.declined', {
        subject: row.id,
        title: `Business card ${name} payment declined`,
        body: `${row.merchantName ? `${row.merchantName}: ` : ''}${declineAdvice(row.declineReason, row.mcc)} Our card partner can close a card after repeated declines (${updated.declineCount} so far).`,
        link: `/wallet/cards/${card.id}`,
        mode: card.mode,
      });
      return;
    }
    const to = { customerId: owner.customerId, storeId: owner.storeId };
    const link = `/account/cards/${card.id}`;
    await this.inbox.customer(to, 'customer.card.declined', {
      subject: row.id,
      title: `Card ${name} payment declined`,
      body: `${row.merchantName ? `${row.merchantName}: ` : ''}${declineAdvice(row.declineReason, row.mcc)} Our card partner can close a card after repeated declines (${updated.declineCount} so far).`,
      link,
      mode: card.mode,
    });
    const lately = await this.prisma.cardTransaction.count({ where: { cardId: card.id, kind: 'decline', createdAt: { gte: new Date(Date.now() - dayMs) } } });
    if (lately >= 2) {
      await this.inbox.customer(to, 'customer.card.decline_warning', {
        subject: `${card.id}:${new Date().toISOString().slice(0, 10)}`,
        title: `Card ${name} declined ${lately} times today`,
        body: 'Freeze the card until you have checked which subscriptions or merchants use it, or add money to it: our card partner may close a card after more declines.',
        link,
        mode: card.mode,
      });
    }
  }

  /** Called for every transaction posted (once), for the risk checks; registered by `CardRiskService`. */
  onApplied(handler: (card: Card, row: CardTransaction) => Promise<void>) {
    this.appliedHandlers.push(handler);
  }

  /** Keeps `cards.balance_minor` in step with the ledger (the ledger is the truth). */
  private async mirror(card: Card) {
    const { balance } = await this.balances(card.id, card.mode);
    await this.prisma.card.update({ where: { id: card.id }, data: { balanceMinor: balance } });
  }

  /** Called for every load, unload and closed card's balance once it is settled; registered by `BusinessCardsService` (events). */
  onMovement(handler: (card: Card, movement: CardMovement) => Promise<void>) {
    this.movementHandlers.push(handler);
  }

  private async tellMovement(card: Card, owner: CardOwner, movement: CardMovement) {
    for (const handler of this.movementHandlers) {
      await handler(card, movement).catch(error => this.logger.error({ err: error, card: card.id, movement: movement.id }, 'Card movement handler failed'));
    }
    if (isResellerOwner(owner)) {
      if (movement.kind === 'fund' && movement.status === 'failed') {
        await this.inbox.reseller(owner.resellerId, 'card.load_failed', {
          subject: movement.id,
          title: `Loading business card •••• ${card.last4 ?? ''} did not go through`,
          body: `${formatMoney(movement.sourceAmountMinor, movement.sourceCurrency)} is back in your earnings.${movement.lastError ? ` ${movement.lastError}` : ''}`,
          link: `/wallet/cards/${card.id}`,
          mode: card.mode,
        });
      }
      return;
    }
    const to = { customerId: owner.customerId, storeId: owner.storeId };
    const name = `•••• ${card.last4 ?? ''}`.trim();
    const link = `/account/cards/${card.id}`;
    if (movement.kind === 'fund' && movement.status === 'succeeded') {
      await this.inbox.customer(to, 'customer.card.funded', { subject: movement.id, title: `${formatMoney(movement.amountMinor, usd)} loaded onto card ${name}`, body: 'It is ready to spend.', link, mode: card.mode });
    } else if (movement.kind === 'fund' && movement.status === 'failed') {
      await this.inbox.customer(to, 'customer.card.load_failed', {
        subject: movement.id,
        title: `Loading card ${name} did not go through`,
        body: `${formatMoney(movement.sourceAmountMinor, movement.sourceCurrency)} is back in your wallet.${movement.lastError ? ` ${movement.lastError}` : ''}`,
        link,
        mode: card.mode,
      });
    } else if (movement.status === 'succeeded') {
      await this.inbox.customer(to, 'customer.card.unloaded', {
        subject: movement.id,
        title: `${formatMoney(movement.sourceAmountMinor, movement.sourceCurrency)} moved to your wallet`,
        body: movement.kind === 'termination_refund' ? `The balance of closed card ${name}.` : `From card ${name}.`,
        link: '/account/wallet',
        mode: card.mode,
      });
    }
  }

  /** The card's money movements and spending, newest first. */
  async activity(card: Card, limit = 50) {
    const [movements, transactions] = await Promise.all([
      this.prisma.cardMovement.findMany({ where: { cardId: card.id }, orderBy: { createdAt: 'desc' }, take: limit }),
      this.prisma.cardTransaction.findMany({ where: { cardId: card.id }, orderBy: { createdAt: 'desc' }, take: limit }),
    ]);
    const settled = new Set(transactions.filter(row => row.kind === 'settlement' && row.parentId).map(row => row.parentId!));
    const disputes = await this.prisma.cardDispute.findMany({ where: { cardId: card.id }, select: { transactionId: true, disputeId: true, status: true } });
    const numbers = new Map((await this.prisma.dispute.findMany({ where: { id: { in: disputes.map(item => item.disputeId) } }, select: { id: true, number: true } })).map(row => [row.id, row.number]));
    const byTransaction = new Map(disputes.map(item => [item.transactionId, item]));
    const now = Date.now();
    const items = [
      ...movements.map(presentMovement),
      ...transactions.map(row => {
        const dispute = byTransaction.get(row.id);
        return {
          ...presentTransaction(row),
          dispute: dispute ? { id: dispute.disputeId, reference: disputeReference(numbers.get(dispute.disputeId) ?? 0), status: dispute.status } : null,
          can_dispute: !dispute && card.status !== 'creating' && disputable(row, settled, now),
        };
      }),
    ].sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { object: 'list' as const, data: items.slice(0, limit) };
  }

  /** The `cards` job's money part: movements due a check, and cards due a transaction sweep. Safe to run twice. */
  async job(now = new Date()) {
    const due = await this.prisma.cardMovement.findMany({ where: { status: { in: ['pending', 'unclear'] }, nextCheckAt: { lte: now } }, orderBy: { nextCheckAt: 'asc' }, take: 50 });
    const outcome = { movements: 0, settled: 0, returned: 0, swept: 0, transactions: 0 };
    for (const movement of due) {
      const after = await this.check(movement, now).catch(error => {
        this.logger.error({ err: error, movement: movement.id }, 'Card movement check failed');
        return movement;
      });
      outcome.movements += 1;
      if (after.status === 'succeeded') outcome.settled += 1;
      if (after.status === 'failed') outcome.returned += 1;
    }
    const cards = await this.prisma.card.findMany({
      where: {
        issuerCardId: { not: null },
        OR: [{ status: { in: ['active', 'frozen', 'terminating'] } }, { status: 'terminated', terminatedAt: { gte: new Date(now.getTime() - closedSweepMs) } }],
        AND: [{ OR: [{ lastSweptAt: null }, { lastSweptAt: { lte: new Date(now.getTime() - 60 * minuteMs) } }] }],
      },
      orderBy: { lastSweptAt: { sort: 'asc', nulls: 'first' } },
      take: 50,
    });
    for (const card of cards) {
      outcome.transactions += await this.sweep(card).catch(error => {
        this.logger.error({ err: error, card: card.id }, 'Card transaction sweep failed');
        return 0;
      });
      outcome.swept += 1;
    }
    return outcome;
  }

  /**
   * The daily reconciliation (`card-reconciliation`): for each issuer and mode, every open card's balance at the issuer
   * against `card_balance`; the issuer's own balance against the float less what is on cards; and every settled
   * movement of the last two days against its entry. Recorded per day; finance and operations told of any difference.
   * Nothing is corrected automatically.
   */
  async reconcile(now = new Date()) {
    const day = new Date(now.toISOString().slice(0, 10));
    const pairs = await this.prisma.card.groupBy({ by: ['issuer', 'mode'], where: { issuerCardId: { not: null } } });
    const results = [];
    for (const { issuer: code, mode } of pairs) {
      const issuer = this.issuers.byCode(code);
      if (!issuer) continue;
      const mismatches: Array<Record<string, unknown>> = [];
      const cards = await this.prisma.card.findMany({ where: { issuer: code, mode, issuerCardId: { not: null }, status: { in: ['active', 'frozen', 'terminating'] } }, take: 500, orderBy: { createdAt: 'asc' } });
      let checked = 0;
      for (const card of cards) {
        try {
          const at = await issuer.card(card.issuerCardId!);
          checked += 1;
          const ours = (await this.balances(card.id, mode)).balance;
          if (at.balanceMinor !== null && at.balanceMinor !== ours) mismatches.push({ kind: 'card_balance', card_id: card.id, reference: card.reference, issuer: Number(at.balanceMinor), ledger: Number(ours) });
        } catch (error) {
          if (!(error instanceof IssuerError)) throw error;
          mismatches.push({ kind: 'card_unreadable', card_id: card.id, reference: card.reference, error: error.message.slice(0, 200) });
        }
      }
      const books = await this.float(code, mode);
      let issuerFloat: bigint | null = null;
      try {
        issuerFloat = await issuer.float();
      } catch (error) {
        if (!(error instanceof IssuerError)) throw error;
        mismatches.push({ kind: 'float_unreadable', error: error.message.slice(0, 200) });
      }
      if (issuerFloat !== null && issuerFloat !== books.company) mismatches.push({ kind: 'float', issuer: Number(issuerFloat), ledger: Number(books.company) });
      const since = new Date(now.getTime() - 2 * dayMs);
      const settled = await this.prisma.cardMovement.findMany({ where: { mode, status: 'succeeded', completedAt: { gte: since }, card: { issuer: code } }, select: { id: true, kind: true, reference: true } });
      if (settled.length) {
        const refs = settled.map(row => (row.kind === 'fund' ? `card_fund:${row.id}` : `card_unload:${row.id}`));
        const found = new Set((await this.prisma.journalEntry.findMany({ where: { reference: { in: refs } }, select: { reference: true } })).map(row => row.reference));
        for (const [index, row] of settled.entries()) if (!found.has(refs[index])) mismatches.push({ kind: 'movement_unposted', movement_id: row.id, reference: row.reference });
      }
      const status = mismatches.length ? 'mismatch' : 'clean';
      const record = await this.prisma.cardReconciliation.upsert({
        where: { issuer_mode_day: { issuer: code, mode, day } },
        create: { issuer: code, mode, day, issuerFloat, ledgerFloat: books.ledger, cardsChecked: checked, mismatches: mismatches as Prisma.InputJsonValue, status },
        update: { issuerFloat, ledgerFloat: books.ledger, cardsChecked: checked, mismatches: mismatches as Prisma.InputJsonValue, status },
      });
      if (mismatches.length) {
        await this.inbox.admins('admin.card.reconciliation_mismatch', {
          subject: `${code}:${mode}:${day.toISOString().slice(0, 10)}`,
          title: 'Card reconciliation found differences',
          body: `${mismatches.length} difference${mismatches.length === 1 ? '' : 's'} between ${code} and BitoCard's books today. Check them before correcting anything.`,
          link: '/orders/cards',
          mode,
        });
      }
      results.push(presentReconciliation(record));
    }
    return { reconciled: results.length, results };
  }

  /** Treasury sends money to an issuer: recorded as the float (finance, step-up, audited by the caller). */
  async addFloat(input: { mode: LedgerMode; issuer: string; amount: bigint; reason: string; actorId: string | null }) {
    const id = randomUUID();
    const entry = await this.ledger.post({
      mode: input.mode,
      type: 'card_float_funded',
      reference: `card_float:${id}`,
      description: `Card float sent to ${input.issuer}`,
      metadata: { issuer: input.issuer, reason: input.reason, actor_id: input.actorId },
      lines: [
        { account: { kind: 'card_float', currency: usd, provider: input.issuer }, debit: input.amount },
        { account: { kind: 'provider_balance', currency: usd, provider: 'manual' }, credit: input.amount },
      ],
    });
    return { id, entry_id: entry.id, created_at: entry.createdAt.toISOString() };
  }

  /** The float, what is on cards and the latest reconciliations, per issuer (admins). */
  async floatReport(mode: LedgerMode) {
    const issuers = new Set((await this.prisma.card.groupBy({ by: ['issuer'], where: { mode } })).map(row => row.issuer));
    const floats = await this.prisma.ledgerAccount.findMany({ where: { mode, kind: 'card_float' }, select: { ownerKey: true } });
    for (const row of floats) issuers.add(row.ownerKey.replace(/^provider:/, ''));
    const floor = BigInt(Math.round((this.integrations.config.CARD_FLOAT_MIN_USD ?? 500) * 100));
    const data = [];
    for (const issuer of [...issuers].sort()) {
      const books = await this.float(issuer, mode);
      const latest = await this.prisma.cardReconciliation.findMany({ where: { issuer, mode }, orderBy: { day: 'desc' }, take: 10 });
      data.push({
        object: 'card_float' as const,
        issuer,
        mode,
        currency: usd,
        float: minor(books.ledger),
        on_cards: minor(books.onCards),
        company: minor(books.company),
        floor: issuer === 'sandbox' ? null : minor(floor),
        below_floor: issuer !== 'sandbox' && books.company < floor,
        reconciliations: latest.map(presentReconciliation),
      });
    }
    return { object: 'list' as const, data };
  }
}

export function presentMovement(movement: CardMovement) {
  return {
    object: 'card_movement' as const,
    id: movement.id,
    kind: movement.kind,
    status: movement.status === 'unclear' ? ('pending' as const) : movement.status,
    amount: minor(movement.amountMinor),
    currency: usd,
    fee: minor(movement.feeMinor),
    wallet: { amount: minor(movement.sourceAmountMinor), currency: movement.sourceCurrency },
    rate: movement.rate,
    failure_reason: movement.status === 'failed' ? movement.lastError : null,
    created_at: movement.createdAt.toISOString(),
    completed_at: movement.completedAt?.toISOString() ?? null,
  };
}

export function presentTransaction(row: CardTransaction) {
  return {
    object: 'card_transaction' as const,
    id: row.id,
    kind: row.kind,
    status: row.status,
    amount: minor(row.amountMinor),
    currency: usd,
    merchant: { name: row.merchantName, country: row.merchantCountry, amount: row.merchantAmountMinor === null ? null : minor(row.merchantAmountMinor), currency: row.merchantCurrency },
    decline_reason: row.declineReason,
    created_at: row.createdAt.toISOString(),
    settled_at: row.settledAt?.toISOString() ?? null,
  };
}

export function presentReconciliation(row: { id: string; issuer: string; mode: LedgerMode; day: Date; issuerFloat: bigint | null; ledgerFloat: bigint; cardsChecked: number; mismatches: Prisma.JsonValue; status: string; createdAt: Date }) {
  return {
    object: 'card_reconciliation' as const,
    id: row.id,
    issuer: row.issuer,
    mode: row.mode,
    day: row.day.toISOString().slice(0, 10),
    issuer_float: row.issuerFloat === null ? null : minor(row.issuerFloat),
    ledger_float: minor(row.ledgerFloat),
    cards_checked: row.cardsChecked,
    mismatches: row.mismatches,
    status: row.status,
    created_at: row.createdAt.toISOString(),
  };
}

export const quoteMoney = { rateText };

/**
 * Why a payment was declined, in the holder's words, with what to do: not enough on the card, a blocked kind of
 * merchant, a limit, a frozen card, or the issuer's own reason.
 */
export function declineAdvice(reason: string | null, mcc: string | null, blocked: readonly string[] = defaultBlockedMccs) {
  const text = (reason ?? '').toLowerCase();
  if ((mcc && blocked.includes(mcc)) || /merchant|category|mcc|gambl|crypto|not allowed|restricted/.test(text)) {
    return 'BitoCard cards cannot be used for gambling, crypto or money transfers, so this kind of merchant is blocked.';
  }
  if (/insufficient|balance|funds/.test(text)) return 'There was not enough money on the card. Add money to it and try again.';
  if (/limit|velocity|too many/.test(text)) return 'It went over a spending limit on the card. Try a smaller amount, or again later.';
  if (/frozen|inactive|blocked card|terminated/.test(text)) return 'The card is frozen or closed. Unfreeze it in your cards, or use another card.';
  return reason ? `${reason.replace(/\.?$/, '.')} Check the details and try again.` : 'The payment was declined. Check the details and try again.';
}

/** How long after a payment its holder can dispute it. */
export const disputeWindowMs = 120 * 86_400_000;

/**
 * Whether a holder can dispute a card transaction: money that left the card (a payment, its settlement or an issuer's
 * fee), within the window. A payment held then settled is disputed once, on its settlement.
 */
export function disputable(row: Pick<CardTransaction, 'id' | 'kind' | 'status' | 'createdAt'>, settledParents: Set<string>, now = Date.now()) {
  if (row.createdAt.getTime() < now - disputeWindowMs) return false;
  if (row.status === 'declined' || row.status === 'reversed') return false;
  if (row.kind === 'settlement' || row.kind === 'fee') return true;
  return row.kind === 'authorisation' && !settledParents.has(row.id);
}
