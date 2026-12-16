import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp } from '../auth/caller.js';
import { ApiError } from '../common/errors/api-error.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Card, CardStatus, CardholderStatus, LedgerMode, Prisma } from '../generated/prisma/client.js';
import { minor } from '../ledger/mode.js';
import { ProductOnly } from '../products/product.js';
import { CardMoneyService, presentMovement, presentTransaction } from './card-money.js';
import { CardsService, presentCard, presentCardholder } from './cards.service.js';
import { CardDisputesService } from './card-disputes.js';

const dayMs = 86_400_000;
/** A load or unload still unsettled this long after it was asked needs someone to look. */
const unclearAfterMs = 60 * 60 * 1000;
const cardStatuses: CardStatus[] = ['creating', 'active', 'frozen', 'terminating', 'terminated', 'failed'];
const holderStatuses: CardholderStatus[] = ['pending', 'approved', 'rejected', 'suspended'];

class OverviewDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

class ListDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  /** A card status, or `attention`: frozen by BitoCard, being made or closed too long, or with a load or unload unclear. */
  @IsOptional() @IsIn([...cardStatuses, 'attention']) status?: CardStatus | 'attention';
  /** The last four digits, our reference, the issuer's ID, the card or holder ID, or the holder's email, phone or name. */
  @IsOptional() @IsString() @Length(1, 120) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

class HolderListDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  @IsOptional() @IsIn(holderStatuses) status?: CardholderStatus;
  @IsOptional() @IsString() @Length(1, 120) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

class ReportDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
}

class ReasonDto {
  @IsString() @Length(3, 500) reason!: string;
}

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such card.');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A CSV cell, quoted, and safe against formula injection in spreadsheets. */
function cell(value: string | number | null | undefined) {
  const text = value == null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
const dollars = (cents: bigint | number) => (Number(cents) / 100).toFixed(2);

const cardInclude = {
  cardholder: { select: { id: true, status: true, reference: true, ownerKind: true, customerReference: true, customer: { select: { id: true, name: true, email: true, phone: true, country: true } } } },
  store: { select: { id: true, name: true, subdomain: true } },
  reseller: { select: { id: true, name: true, house: true, country: true } },
} satisfies Prisma.CardInclude;
type AdminCard = Prisma.CardGetPayload<{ include: typeof cardInclude }>;

/**
 * Admins: every virtual card and cardholder, the period's figures, a card's whole story (movements, spending, ledger
 * entries, reveals counted, admins' actions) and the actions on it. Never a card number, CVV or expiry beyond what the
 * holder sees: BitoCard keeps none.
 */
@Injectable()
export class AdminCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cards: CardsService,
    private readonly cash: CardMoneyService,
    private readonly audit: AuditService,
    private readonly cardDisputes: CardDisputesService,
  ) {}

  /** The period's figures, what needs attention, the float per issuer, and a series per day. */
  async overview(input: OverviewDto, now = new Date()) {
    const mode = input.mode ?? 'live';
    const days = input.days ?? 30;
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * dayMs);
    const range = { gte: from, lte: now };
    const [statusRows, holderRows, created, movements, transactions, revenue, costs, terminated, unclear, floats, cuts] = await Promise.all([
      this.prisma.card.groupBy({ by: ['status'], where: { mode }, _count: { _all: true } }),
      this.prisma.cardholder.groupBy({ by: ['status'], where: { mode }, _count: { _all: true } }),
      this.prisma.card.findMany({ where: { mode, createdAt: range }, select: { createdAt: true, status: true, reseller: { select: { house: true } }, cardholder: { select: { customer: { select: { country: true } } } } }, take: 50_000 }),
      this.prisma.cardMovement.findMany({ where: { mode, createdAt: range }, select: { kind: true, status: true, amountMinor: true, feeMinor: true, createdAt: true }, take: 100_000 }),
      this.prisma.cardTransaction.findMany({ where: { mode, createdAt: range }, select: { id: true, kind: true, status: true, amountMinor: true, parentId: true, createdAt: true }, take: 200_000 }),
      this.prisma.ledgerPosting.aggregate({ _sum: { amountMinor: true }, where: { account: { mode, kind: 'card_revenue' }, entry: { createdAt: range } } }),
      this.prisma.ledgerPosting.aggregate({ _sum: { amountMinor: true }, where: { account: { mode, kind: 'card_costs' }, entry: { createdAt: range } } }),
      this.prisma.card.count({ where: { mode, terminatedAt: range } }),
      this.prisma.cardMovement.count({ where: { mode, status: { in: ['pending', 'unclear'] }, createdAt: { lt: new Date(now.getTime() - unclearAfterMs) } } }),
      this.cash.floatReport(mode),
      this.prisma.ledgerPosting.aggregate({ _sum: { amountMinor: true }, where: { account: { mode, kind: 'card_revenue' }, entry: { type: 'card_fee_cut', createdAt: range } } }),
    ]);
    const count = (rows: { status: string; _count: { _all: number } }[], status: string) => rows.find(row => row.status === status)?._count._all ?? 0;
    const sum = (rows: { amountMinor: bigint }[]) => rows.reduce((total, row) => total + row.amountMinor, 0n);
    const done = movements.filter(row => row.status === 'succeeded');
    const loads = done.filter(row => row.kind === 'fund');
    const declines = transactions.filter(row => row.kind === 'decline').length;
    // Spent: settlements, and authorisations settled in one step (a purchase) that have no settlement row of their own.
    const settledParents = new Set(transactions.filter(row => row.kind === 'settlement' && row.parentId).map(row => row.parentId));
    const isSpend = (row: (typeof transactions)[number]) => row.kind === 'settlement' || (row.kind === 'authorisation' && row.status === 'settled' && !settledParents.has(row.id));
    const attempts = declines + transactions.filter(row => row.kind === 'authorisation' || (row.kind === 'settlement' && !row.parentId)).length;
    const earned = -(revenue._sum.amountMinor ?? 0n);
    const spentOnCosts = costs._sum.amountMinor ?? 0n;

    const series = new Map<string, { day: string; created: number; funded: bigint; spent: bigint; declines: number }>();
    for (let index = 0; index < days; index += 1) {
      const day = new Date(from.getTime() + index * dayMs).toISOString().slice(0, 10);
      series.set(day, { day, created: 0, funded: 0n, spent: 0n, declines: 0 });
    }
    for (const row of created) {
      const entry = series.get(row.createdAt.toISOString().slice(0, 10));
      if (entry) entry.created += 1;
    }
    for (const row of loads) {
      const entry = series.get(row.createdAt.toISOString().slice(0, 10));
      if (entry) entry.funded += row.amountMinor;
    }
    for (const row of transactions) {
      const entry = series.get(row.createdAt.toISOString().slice(0, 10));
      if (!entry) continue;
      if (isSpend(row)) entry.spent += row.amountMinor;
      if (row.kind === 'decline') entry.declines += 1;
    }
    const markets = new Map<string, number>();
    for (const row of created) {
      const country = row.cardholder.customer?.country ?? 'unknown';
      markets.set(country, (markets.get(country) ?? 0) + 1);
    }
    const throughStores = created.filter(row => !row.reseller.house).length;

    return {
      object: 'card_overview' as const,
      mode,
      days,
      from: from.toISOString(),
      to: now.toISOString(),
      currency: 'USD',
      cards: Object.fromEntries(cardStatuses.map(status => [status, count(statusRows, status)])),
      cardholders: Object.fromEntries(holderStatuses.map(status => [status, count(holderRows, status)])),
      period: {
        created: created.length,
        terminated,
        funded: minor(sum(loads)),
        loads: loads.length,
        funding_fees: minor(loads.reduce((total, row) => total + row.feeMinor, 0n)),
        unloaded: minor(sum(done.filter(row => row.kind === 'unload'))),
        returned_on_close: minor(sum(done.filter(row => row.kind === 'termination_refund'))),
        failed_movements: movements.filter(row => row.status === 'failed').length,
        spent: minor(sum(transactions.filter(isSpend))),
        refunds: minor(sum(transactions.filter(row => row.kind === 'refund'))),
        declines,
        decline_rate: attempts ? Math.round((declines / attempts) * 1000) / 10 : 0,
        fees_earned: minor(earned),
        /** Resellers' markup on card fees paid out of the fees (already taken off `fees_earned`). */
        resellers_markup: minor(cuts._sum.amountMinor ?? 0n),
        issuer_costs: minor(spentOnCosts),
        margin: minor(earned - spentOnCosts),
      },
      channels: { bitocard: created.length - throughStores, stores: throughStores },
      markets: [...markets.entries()].sort((a, b) => b[1] - a[1]).map(([country, cards]) => ({ country, cards })),
      attention: {
        unclear_movements: unclear,
        frozen_by_bitocard: await this.prisma.card.count({ where: { mode, status: 'frozen', frozenBy: { notIn: ['holder'] } } }),
        stuck: await this.prisma.card.count({ where: { mode, status: { in: ['creating', 'terminating'] }, updatedAt: { lt: new Date(now.getTime() - unclearAfterMs) } } }),
        holders_pending: count(holderRows, 'pending'),
        reconciliation_mismatches: floats.data.filter(item => item.reconciliations[0]?.status === 'mismatch').length,
        disputes_to_file: await this.prisma.cardDispute.count({ where: { mode, status: 'open' } }),
        disputes_with_issuer: await this.prisma.cardDispute.count({ where: { mode, status: 'filed' } }),
      },
      floats: floats.data,
      daily: [...series.values()].map(entry => ({ day: entry.day, created: entry.created, funded: minor(entry.funded), spent: minor(entry.spent), declines: entry.declines })),
    };
  }

  private search(q: string | undefined): Prisma.CardWhereInput {
    const text = q?.trim();
    if (!text) return {};
    if (/^\d{4}$/.test(text)) return { last4: text };
    if (uuid.test(text)) return { OR: [{ id: text }, { cardholderId: text }, { cardholder: { customerId: text } }] };
    const contains = { contains: text, mode: 'insensitive' as const };
    return {
      OR: [
        { reference: text },
        { issuerCardId: text },
        { label: contains },
        { cardholder: { reference: text } },
        { cardholder: { customerReference: text } },
        { cardholder: { customer: { email: contains } } },
        { cardholder: { customer: { phone: { contains: text.replace(/\s+/g, '') } } } },
        { cardholder: { customer: { name: contains } } },
        { movements: { some: { reference: text } } },
      ],
    };
  }

  /** Cards, newest first, with their holder, store and money. */
  async list(input: ListDto, now = new Date()) {
    const mode = input.mode ?? 'live';
    const limit = input.limit ?? 50;
    const offset = input.offset ?? 0;
    const attention: Prisma.CardWhereInput = {
      OR: [
        { status: 'frozen', frozenBy: { notIn: ['holder'] } },
        { status: { in: ['creating', 'terminating'] }, updatedAt: { lt: new Date(now.getTime() - unclearAfterMs) } },
        { movements: { some: { status: { in: ['pending', 'unclear'] }, createdAt: { lt: new Date(now.getTime() - unclearAfterMs) } } } },
        { disputes: { some: { status: 'open' } } },
      ],
    };
    const where: Prisma.CardWhereInput = {
      AND: [{ mode }, input.status === 'attention' ? attention : input.status ? { status: input.status } : {}, this.search(input.q)],
    };
    const [rows, total] = await Promise.all([this.prisma.card.findMany({ where, include: cardInclude, orderBy: { createdAt: 'desc' }, take: limit, skip: offset }), this.prisma.card.count({ where })]);
    const money = await this.cards.money(rows.map(row => row.id), mode);
    return { object: 'list' as const, data: rows.map(row => this.present(row, money.get(row.id))), total, limit, offset, has_more: offset + rows.length < total };
  }

  /** Cardholders, newest first, with their customer and how many cards they hold. */
  async holders(input: HolderListDto) {
    const mode = input.mode ?? 'live';
    const limit = input.limit ?? 50;
    const offset = input.offset ?? 0;
    const text = input.q?.trim();
    const contains = text ? { contains: text, mode: 'insensitive' as const } : undefined;
    const where: Prisma.CardholderWhereInput = {
      mode,
      ...(input.status ? { status: input.status } : {}),
      ...(text
        ? { OR: [{ reference: text }, { issuerCardholderId: text }, { customerReference: text }, ...(uuid.test(text) ? [{ id: text }, { customerId: text }] : []), { customer: { email: contains } }, { customer: { name: contains } }, { customer: { phone: { contains: text } } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.cardholder.findMany({ where, include: { customer: { select: { id: true, name: true, email: true, country: true } }, _count: { select: { cards: true } } }, orderBy: { createdAt: 'desc' }, take: limit, skip: offset }),
      this.prisma.cardholder.count({ where }),
    ]);
    return {
      object: 'list' as const,
      data: rows.map(row => ({ ...presentCardholder(row), reference: row.reference, issuer: row.issuer, issuer_cardholder_id: row.issuerCardholderId, customer: row.customer, customer_reference: row.customerReference, cards: row._count.cards })),
      total,
      limit,
      offset,
      has_more: offset + rows.length < total,
    };
  }

  private present(row: AdminCard, money?: { balance: bigint; pending: bigint; loading: bigint }) {
    return {
      ...presentCard(row, money),
      mode: row.mode,
      issuer: row.issuer,
      issuer_card_id: row.issuerCardId,
      reference: row.reference,
      decline_count: row.declineCount,
      frozen_by_raw: row.frozenBy,
      holder: {
        id: row.cardholder.id,
        status: row.cardholder.status,
        reference: row.cardholder.reference,
        customer: row.cardholder.customer,
        customer_reference: row.cardholder.customerReference,
      },
      store: row.store,
      reseller: { id: row.reseller.id, name: row.reseller.name, house: row.reseller.house },
      updated_at: row.updatedAt.toISOString(),
    };
  }

  private async find(id: string) {
    const card = await this.prisma.card.findUnique({ where: { id }, include: cardInclude });
    if (!card) throw notFound();
    return card;
  }

  /** A card's whole story: movements, spending, ledger entries, reveals (counted, never their data) and admins' actions. */
  async get(id: string, now = new Date()) {
    const card = await this.find(id);
    const [money, movements, transactions, entries, reveals, revealsToday, revealCount, audit] = await Promise.all([
      this.cards.money([card.id], card.mode),
      this.prisma.cardMovement.findMany({ where: { cardId: id }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.prisma.cardTransaction.findMany({ where: { cardId: id }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.prisma.journalEntry.findMany({
        where: { mode: card.mode, metadata: { path: ['card_id'], equals: id } },
        include: { postings: { include: { account: { select: { kind: true, currency: true, ownerKey: true } } } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.prisma.cardReveal.findMany({ where: { cardId: id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, viewerKind: true, channel: true, createdAt: true } }),
      this.prisma.cardReveal.count({ where: { cardId: id, createdAt: { gte: new Date(now.getTime() - dayMs) } } }),
      this.prisma.cardReveal.count({ where: { cardId: id } }),
      this.prisma.auditLog.findMany({ where: { targetType: 'card', targetId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    const actorIds = [...new Set(audit.map(row => row.actorId).filter((value): value is string => Boolean(value)))];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } }) : [];
    return {
      object: 'admin_card' as const,
      card: this.present(card, money.get(card.id)),
      movements: movements.map(row => ({ ...presentMovement(row), reference: row.reference, raw_status: row.status, attempts: row.attempts, last_error: row.lastError, issuer_movement_id: row.issuerMovementId, can_check: row.status === 'pending' || row.status === 'unclear' })),
      transactions: transactions.map(row => ({ ...presentTransaction(row), issuer_transaction_id: row.issuerTransactionId, mcc: row.mcc, parent_id: row.parentId })),
      ledger: entries.map(entry => ({
        id: entry.id,
        type: entry.type,
        reference: entry.reference,
        description: entry.description,
        created_at: entry.createdAt.toISOString(),
        postings: entry.postings.map(posting => ({ account: posting.account.kind, owner: posting.account.ownerKey, currency: posting.account.currency, amount: minor(posting.amountMinor) })),
      })),
      reveals: { total: revealCount, last_24_hours: revealsToday, latest: reveals.map(row => ({ id: row.id, viewer: row.viewerKind, channel: row.channel, created_at: row.createdAt.toISOString() })) },
      disputes: await this.cardDisputes.forCard(card),
      activity: audit.map(row => ({ id: row.id, action: row.action, actor: actors.find(actor => actor.id === row.actorId) ?? null, after: row.after, created_at: row.createdAt.toISOString() })),
      can: {
        freeze: card.status === 'active' || (card.status === 'frozen' && card.frozenBy === 'holder'),
        unfreeze: card.status === 'frozen',
        terminate: (card.status === 'active' || card.status === 'frozen' || card.status === 'terminating') && (money.get(card.id)?.pending ?? 0n) === 0n && (money.get(card.id)?.loading ?? 0n) === 0n,
      },
    };
  }

  private async record(actor: string | null, action: string, card: Card, after: Card, extra: Record<string, unknown> = {}) {
    await this.audit.record({ actorId: actor, action, targetType: 'card', targetId: card.id, before: { status: card.status, frozen_by: card.frozenBy }, after: { status: after.status, frozen_by: after.frozenBy, ...extra } });
  }

  async check(actor: string | null, id: string) {
    const card = await this.find(id);
    const result = await this.cards.adminCheck(card);
    await this.record(actor, 'card.checked', card, result.card, { transactions_posted: result.transactions_posted, movements_settled: result.movements_settled, balance_returned: result.balance_returned });
    return { object: 'card_check' as const, status_before: result.status_before, status: result.card.status, transactions_posted: result.transactions_posted, movements_settled: result.movements_settled, balance_returned: result.balance_returned, detail: await this.get(id) };
  }

  async freeze(actor: string | null, id: string, reason: string) {
    const card = await this.find(id);
    const after = await this.cards.adminFreeze(card, reason);
    await this.record(actor, 'card.frozen', card, after, { reason });
    return this.get(id);
  }

  async unfreeze(actor: string | null, id: string, reason: string) {
    const card = await this.find(id);
    const after = await this.cards.adminUnfreeze(card);
    await this.record(actor, 'card.unfrozen', card, after, { reason });
    return this.get(id);
  }

  async terminate(actor: string | null, id: string, reason: string) {
    const card = await this.find(id);
    const after = await this.cards.adminTerminate(card, reason);
    await this.record(actor, 'card.terminated', card, after, { reason });
    return this.get(id);
  }

  /** An unclear load or unload, settled only from what the issuer says about it (never by hand). */
  async checkMovement(actor: string | null, movementId: string) {
    const movement = await this.prisma.cardMovement.findUnique({ where: { id: movementId } });
    if (!movement) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such card movement.');
    const after = await this.cash.check(movement);
    await this.audit.record({ actorId: actor, action: 'card.movement_checked', targetType: 'card', targetId: movement.cardId, before: { movement: movement.id, status: movement.status }, after: { movement: movement.id, status: after.status, reference: movement.reference } });
    return this.get(movement.cardId);
  }

  /** Every load, unload and transaction in the period, one row each, as CSV. */
  async report(input: ReportDto) {
    const mode = input.mode ?? 'live';
    const to = input.to ? new Date(Date.parse(`${input.to}T00:00:00Z`) + dayMs) : new Date();
    const from = input.from ? new Date(`${input.from}T00:00:00Z`) : new Date(to.getTime() - 30 * dayMs);
    if (from >= to) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'The end must be after the start.', 'to');
    const range = { gte: from, lt: to };
    const select = { id: true, reference: true, last4: true, issuer: true, cardholder: { select: { customer: { select: { email: true, country: true } }, customerReference: true } } } as const;
    const [movements, transactions] = await Promise.all([
      this.prisma.cardMovement.findMany({ where: { mode, createdAt: range }, include: { card: { select } }, orderBy: { createdAt: 'asc' }, take: 100_000 }),
      this.prisma.cardTransaction.findMany({ where: { mode, createdAt: range }, include: { card: { select } }, orderBy: { createdAt: 'asc' }, take: 200_000 }),
    ]);
    type Line = { at: Date; values: (string | number | null)[] };
    const holderOf = (card: (typeof movements)[number]['card']) => card.cardholder.customer?.email ?? card.cardholder.customerReference ?? '';
    const rows: Line[] = [
      ...movements.map(row => ({
        at: row.createdAt,
        values: [row.createdAt.toISOString(), row.completedAt?.toISOString() ?? '', row.card.reference, row.card.last4 ?? '', holderOf(row.card), row.card.cardholder.customer?.country ?? '', row.card.issuer, row.kind, row.status, row.reference, dollars(row.amountMinor), dollars(row.feeMinor), dollars(row.sourceAmountMinor), row.sourceCurrency, '', '', row.status === 'failed' ? (row.lastError ?? '') : ''],
      })),
      ...transactions.map(row => ({
        at: row.createdAt,
        values: [row.createdAt.toISOString(), row.settledAt?.toISOString() ?? '', row.card.reference, row.card.last4 ?? '', holderOf(row.card), row.card.cardholder.customer?.country ?? '', row.card.issuer, row.kind, row.status, row.issuerTransactionId, dollars(row.amountMinor), '', '', '', row.merchantName ?? '', row.mcc ?? '', row.declineReason ?? ''],
      })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());
    const header = ['created_at', 'completed_at', 'card', 'last4', 'holder', 'country', 'issuer', 'kind', 'status', 'reference', 'amount_usd', 'fee_usd', 'wallet_amount', 'wallet_currency', 'merchant', 'mcc', 'reason'];
    const csv = [header.join(','), ...rows.map(row => row.values.map(cell).join(','))].join('\r\n') + '\r\n';
    return { name: `virtual-cards-${mode}-${from.toISOString().slice(0, 10)}-${new Date(to.getTime() - dayMs).toISOString().slice(0, 10)}.csv`, csv };
  }
}

/**
 * Admins: Orders > Cards. Finance, operations and support read; finance and operations check a card or a movement with
 * the issuer; operations freeze and unfreeze; operations close a card after step-up (its balance back to the wallet).
 */
@ApiExcludeController()
@RealmOnly('admin')
@AdminRoles('finance', 'operations', 'support')
@Controller('admin/cards')
@ProductOnly('bitocard')
export class AdminCardsController {
  constructor(private readonly service: AdminCardsService) {}

  @Get('overview')
  overview(@Query() query: OverviewDto) {
    return this.service.overview(query);
  }

  @Get('cardholders')
  holders(@Query() query: HolderListDto) {
    return this.service.holders(query);
  }

  @Get('report.csv')
  async report(@Query() query: ReportDto, @Res() res: Response) {
    const { name, csv } = await this.service.report(query);
    res.set({
      'content-type': 'text/csv; charset=utf-8',
      'content-length': String(Buffer.byteLength(csv)),
      'cache-control': 'no-store, private',
      'content-disposition': `attachment; filename="${name}"`,
      'x-content-type-options': 'nosniff',
    });
    res.end(csv);
  }

  @Get('list')
  list(@Query() query: ListDto) {
    return this.service.list(query);
  }

  @AdminRoles('finance', 'operations')
  @Post('movements/:id/check')
  @HttpCode(HttpStatus.OK)
  checkMovement(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.checkMovement(adminId(caller), id);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @AdminRoles('finance', 'operations')
  @Post(':id/check')
  @HttpCode(HttpStatus.OK)
  check(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.check(adminId(caller), id);
  }

  @AdminRoles('operations')
  @Post(':id/freeze')
  @HttpCode(HttpStatus.OK)
  freeze(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.service.freeze(adminId(caller), id, body.reason);
  }

  @AdminRoles('operations')
  @Post(':id/unfreeze')
  @HttpCode(HttpStatus.OK)
  unfreeze(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.service.unfreeze(adminId(caller), id, body.reason);
  }

  /** The card closed for good and its balance returned to the holder's wallet: operations, after step-up. */
  @AdminRoles('operations')
  @StepUp()
  @Post(':id/terminate')
  @HttpCode(HttpStatus.OK)
  terminate(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.service.terminate(adminId(caller), id, body.reason);
  }
}
