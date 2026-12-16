import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Logger, Module, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp } from '../auth/caller.js';
import { ApiError } from '../common/errors/api-error.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import { FxModule } from '../fx/fx.module.js';
import { FxService } from '../fx/fx.service.js';
import type { LedgerMode, PayoutStatus, Prisma } from '../generated/prisma/client.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { minor } from '../ledger/mode.js';
import { PaymentProviders } from '../payments/payment-providers.js';
import { ProviderError } from '../payments/provider-error.js';
import { ProductOnly } from '../products/product.js';
import { PayoutsModule } from './payouts.module.js';
import { PayoutsService } from './payouts.service.js';
import { CustomerWalletPayoutsService, deliveryLabel } from './wallet-payouts.js';

const dayMs = 86_400_000;
const unclearAfterMs = 60 * 60 * 1000;
type Holder = 'customer' | 'reseller';
const holders: Holder[] = ['customer', 'reseller'];
/** Both apps' Tremendous payouts, live through Tremendous or in the sandbox. */
const tremendousProviders = ['tremendous', 'sandbox'];

class OverviewDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

class ListDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  @IsOptional() @IsIn(['all', 'customer', 'reseller']) holder?: 'all' | Holder;
  @IsOptional() @IsIn(['pending', 'processing', 'paid', 'failed', 'in_progress']) status?: PayoutStatus | 'in_progress';
  /** `failed`: delivered emails that bounced; `attention`: bounced, or unsettled for an hour. */
  @IsOptional() @IsIn(['failed', 'delivered', 'cancelled', 'attention']) delivery?: 'failed' | 'delivered' | 'cancelled' | 'attention';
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
  @IsString() @Length(3, 500) reason: string;
}

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such Tremendous payout.');

type Row = {
  kind: Holder;
  id: string;
  mode: LedgerMode;
  status: PayoutStatus;
  amountMinor: bigint;
  feeMinor: bigint;
  currency: string;
  reference: string;
  provider: string;
  providerTransferId: string | null;
  rewardId: string | null;
  deliveryStatus: string | null;
  deliveryCheckedAt: Date | null;
  cancelledAt: Date | null;
  failureReason: string | null;
  createdAt: Date;
  completedAt: Date | null;
  detail: string;
  holderId: string;
  holderName: string;
  holderEmail: string | null;
  store: string | null;
};

/** What finance can do with a payout now. */
function actions(row: Row) {
  const bounced = row.status === 'paid' && row.deliveryStatus === 'FAILED' && !row.cancelledAt;
  return { resend: bounced && !!row.rewardId, cancel: bounced && !!row.rewardId, check: row.status === 'paid' || row.status === 'processing' || row.status === 'pending' };
}

function present(row: Row) {
  const delivery = row.cancelledAt ? 'CANCELED' : row.status === 'paid' ? row.deliveryStatus : null;
  return {
    object: 'tremendous_payout' as const,
    kind: row.kind,
    id: row.id,
    mode: row.mode,
    status: row.status,
    amount: minor(row.amountMinor),
    fee: minor(row.feeMinor),
    currency: row.currency,
    reference: row.reference,
    provider: row.provider,
    order_id: row.providerTransferId,
    reward_id: row.rewardId,
    delivery_status: delivery,
    delivery_label: deliveryLabel(delivery),
    delivery_checked_at: row.deliveryCheckedAt?.toISOString() ?? null,
    cancelled_at: row.cancelledAt?.toISOString() ?? null,
    failure_reason: row.failureReason,
    /** The masked email the reward was sent to. */
    sent_to: row.detail,
    holder: { kind: row.kind, id: row.holderId, name: row.holderName, email: row.holderEmail, store: row.store },
    unsettled: (row.status === 'pending' || row.status === 'processing') && row.createdAt.getTime() < Date.now() - unclearAfterMs,
    actions: actions(row),
    created_at: row.createdAt.toISOString(),
    completed_at: row.completedAt?.toISOString() ?? null,
  };
}

const customerInclude = { bankAccount: true, customer: { select: { id: true, name: true, email: true, store: { select: { name: true } } } } } as const;
const resellerInclude = { bankAccount: true, reseller: { select: { id: true, name: true } } } as const;

type CustomerRow = Prisma.CustomerPayoutGetPayload<{ include: typeof customerInclude }>;
type ResellerRow = Prisma.PayoutGetPayload<{ include: typeof resellerInclude }>;

const fromCustomer = (row: CustomerRow): Row => ({
  kind: 'customer',
  id: row.id,
  mode: row.mode,
  status: row.status,
  amountMinor: row.amountMinor,
  feeMinor: 0n,
  currency: row.currency,
  reference: row.reference,
  provider: row.provider,
  providerTransferId: row.providerTransferId,
  rewardId: row.rewardId,
  deliveryStatus: row.deliveryStatus,
  deliveryCheckedAt: row.deliveryCheckedAt,
  cancelledAt: row.cancelledAt,
  failureReason: row.failureReason,
  createdAt: row.createdAt,
  completedAt: row.completedAt,
  detail: row.bankAccount.accountNumberLast4,
  holderId: row.customer.id,
  holderName: row.customer.name,
  holderEmail: row.customer.email,
  store: row.customer.store?.name ?? null,
});

const fromReseller = (row: ResellerRow): Row => ({
  kind: 'reseller',
  id: row.id,
  mode: row.mode,
  status: row.status,
  amountMinor: row.amountMinor,
  feeMinor: row.feeMinor,
  currency: row.currency,
  reference: row.reference,
  provider: row.provider,
  providerTransferId: row.providerTransferId,
  rewardId: row.rewardId,
  deliveryStatus: row.deliveryStatus,
  deliveryCheckedAt: row.deliveryCheckedAt,
  cancelledAt: row.cancelledAt,
  failureReason: row.failureReason,
  createdAt: row.createdAt,
  completedAt: row.completedAt,
  detail: row.bankAccount.accountNumberLast4,
  holderId: row.reseller.id,
  holderName: row.reseller.name,
  holderEmail: null,
  store: null,
});

/** A CSV cell: quoted, and never read as a formula by a spreadsheet. */
function cell(value: string | number | null) {
  const text = value == null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * BitoCard's view of every withdrawal paid as a Tremendous reward, customers' and resellers' together: the live
 * Tremendous balance, what was paid, is on its way or failed, rewards whose email bounced (resent or cancelled, the
 * money returned), and a report. Tremendous gives BitoCard no card details, balances or redemption state, so none is
 * shown: only the order, the reward and its email delivery.
 */
@Injectable()
export class TremendousAdminService {
  private readonly logger = new Logger('TremendousAdmin');

  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: PaymentProviders,
    private readonly integrations: IntegrationsService,
    private readonly payouts: PayoutsService,
    private readonly walletPayouts: CustomerWalletPayoutsService,
    private readonly fx: FxService,
    private readonly audit: AuditService,
  ) {}

  private customerWhere(mode: LedgerMode, extra: Prisma.CustomerPayoutWhereInput = {}): Prisma.CustomerPayoutWhereInput {
    return { mode, provider: { in: tremendousProviders }, bankAccount: { kind: 'tremendous' }, ...extra };
  }

  private resellerWhere(mode: LedgerMode, extra: Prisma.PayoutWhereInput = {}): Prisma.PayoutWhereInput {
    return { mode, provider: { in: tremendousProviders }, bankAccount: { kind: 'tremendous' }, ...extra };
  }

  /** Whether Tremendous is set up for live payouts, and BitoCard's balance there, read live. */
  async account() {
    const settings = this.integrations.config;
    const configured = this.providers.tremendousReady();
    let balance: { available: number; pending: number | null; currency: string } | null = null;
    let balanceError: string | null = null;
    if (configured) {
      try {
        balance = await this.providers.tremendous('live').balance();
      } catch (error) {
        balanceError = error instanceof ProviderError ? error.message.replace(/^tremendous:\s*/, '') : 'Tremendous did not answer.';
        this.logger.warn({ err: error }, 'Could not read the Tremendous balance');
      }
    }
    return {
      configured,
      sandbox: String(settings.TREMENDOUS_SANDBOX ?? '').toLowerCase() === 'true',
      campaign: Boolean(settings.TREMENDOUS_CAMPAIGN_ID?.trim()),
      products: Boolean(settings.TREMENDOUS_PRODUCTS?.trim()),
      webhook: Boolean(settings.TREMENDOUS_WEBHOOK_SECRET?.trim()),
      balance,
      balance_error: balanceError,
      read_at: new Date().toISOString(),
    };
  }

  /** The period's figures: totals per currency and in US dollars, by status and holder, each day, and what needs action. */
  async overview(input: OverviewDto) {
    const mode = input.mode ?? 'live';
    const days = input.days ?? 30;
    const since = new Date(Date.now() - days * dayMs);
    const select = { status: true, amountMinor: true, currency: true, createdAt: true, deliveryStatus: true, cancelledAt: true } as const;
    const customers = await this.prisma.customerPayout.findMany({ where: this.customerWhere(mode, { createdAt: { gte: since } }), select, take: 20_000 });
    const resellers = await this.prisma.payout.findMany({ where: this.resellerWhere(mode, { createdAt: { gte: since } }), select: { ...select, feeMinor: true }, take: 20_000 });
    const rows = [...customers.map(row => ({ ...row, kind: 'customer' as const, feeMinor: 0n })), ...resellers.map(row => ({ ...row, kind: 'reseller' as const }))];
    const rates = await this.fx.reportingRates(rows.map(row => row.currency));

    type Totals = { paid: bigint; paid_count: number; in_progress: bigint; in_progress_count: number; failed: bigint; failed_count: number; returned: bigint; returned_count: number; fees: bigint };
    const blank = (): Totals => ({ paid: 0n, paid_count: 0, in_progress: 0n, in_progress_count: 0, failed: 0n, failed_count: 0, returned: 0n, returned_count: 0, fees: 0n });
    const byCurrency = new Map<string, Totals>();
    const byHolder = new Map<Holder, { count: number; paid_count: number; paid_usd_cents: number }>(holders.map(kind => [kind, { count: 0, paid_count: 0, paid_usd_cents: 0 }]));
    const daily = new Map<string, { paid: number; failed: number; paid_usd_cents: number }>();
    for (let index = days - 1; index >= 0; index -= 1) daily.set(new Date(Date.now() - index * dayMs).toISOString().slice(0, 10), { paid: 0, failed: 0, paid_usd_cents: 0 });
    const delivery = { delivered: 0, waiting: 0, bounced: 0, cancelled: 0 };
    let paidUsd = 0;
    let inProgressUsd = 0;
    for (const row of rows) {
      const totals = byCurrency.get(row.currency) ?? blank();
      byCurrency.set(row.currency, totals);
      const holder = byHolder.get(row.kind)!;
      holder.count += 1;
      const day = daily.get(row.createdAt.toISOString().slice(0, 10));
      const usd = rates.toUsdCents(row.amountMinor, row.currency);
      if (row.status === 'paid') {
        totals.paid += row.amountMinor;
        totals.paid_count += 1;
        totals.fees += row.feeMinor;
        holder.paid_count += 1;
        holder.paid_usd_cents += usd;
        paidUsd += usd;
        if (day) {
          day.paid += 1;
          day.paid_usd_cents += usd;
        }
        if (row.deliveryStatus === 'SUCCEEDED') delivery.delivered += 1;
        else if (row.deliveryStatus === 'FAILED') delivery.bounced += 1;
        else delivery.waiting += 1;
      } else if (row.status === 'failed') {
        if (row.cancelledAt) {
          totals.returned += row.amountMinor;
          totals.returned_count += 1;
          delivery.cancelled += 1;
        } else {
          totals.failed += row.amountMinor;
          totals.failed_count += 1;
        }
        if (day) day.failed += 1;
      } else {
        totals.in_progress += row.amountMinor;
        totals.in_progress_count += 1;
        inProgressUsd += usd;
      }
    }
    const unsettledBefore = new Date(Date.now() - unclearAfterMs);
    const attention = {
      bounced:
        (await this.prisma.customerPayout.count({ where: this.customerWhere(mode, { status: 'paid', deliveryStatus: 'FAILED', cancelledAt: null }) })) +
        (await this.prisma.payout.count({ where: this.resellerWhere(mode, { status: 'paid', deliveryStatus: 'FAILED', cancelledAt: null }) })),
      unsettled:
        (await this.prisma.customerPayout.count({ where: this.customerWhere(mode, { status: { in: ['pending', 'processing'] }, createdAt: { lt: unsettledBefore } }) })) +
        (await this.prisma.payout.count({ where: this.resellerWhere(mode, { status: { in: ['pending', 'processing'] }, createdAt: { lt: unsettledBefore } }) })),
    };
    const count = rows.length;
    const paidCount = rows.filter(row => row.status === 'paid').length;
    const settled = rows.filter(row => row.status === 'paid' || row.status === 'failed').length;
    return {
      object: 'tremendous_overview' as const,
      mode,
      days,
      account: mode === 'live' ? await this.account() : { ...(await this.account()), balance: null, balance_error: null },
      totals: {
        count,
        paid_count: paidCount,
        paid_usd_cents: paidUsd,
        in_progress_usd_cents: inProgressUsd,
        /** Paid out of those that finished. */
        success_rate: settled ? paidCount / settled : null,
        average_usd_cents: paidCount ? Math.round(paidUsd / paidCount) : null,
        unconverted: rates.unconverted,
      },
      currencies: [...byCurrency.entries()]
        .map(([currency, totals]) => ({
          currency,
          paid: minor(totals.paid),
          paid_count: totals.paid_count,
          in_progress: minor(totals.in_progress),
          in_progress_count: totals.in_progress_count,
          failed: minor(totals.failed),
          failed_count: totals.failed_count,
          returned: minor(totals.returned),
          returned_count: totals.returned_count,
          fees: minor(totals.fees),
          paid_usd_cents: rates.toUsdCents(totals.paid, currency),
        }))
        .sort((a, b) => b.paid_usd_cents - a.paid_usd_cents),
      holders: holders.map(kind => ({ kind, ...byHolder.get(kind)! })),
      delivery,
      attention,
      daily: [...daily.entries()].map(([date, figures]) => ({ date, ...figures })),
    };
  }

  /** Customers' and resellers' Tremendous payouts together, newest first. */
  async list(input: ListDto) {
    const mode = input.mode ?? 'live';
    const limit = input.limit ?? 50;
    const offset = input.offset ?? 0;
    const status: Prisma.EnumPayoutStatusFilter | undefined =
      input.status === 'in_progress' ? { in: ['pending', 'processing'] } : input.status ? { equals: input.status } : undefined;
    const unsettledBefore = new Date(Date.now() - unclearAfterMs);
    const delivery = (() => {
      switch (input.delivery) {
        case 'failed':
          return { status: 'paid' as const, deliveryStatus: 'FAILED', cancelledAt: null };
        case 'delivered':
          return { status: 'paid' as const, deliveryStatus: 'SUCCEEDED' };
        case 'cancelled':
          return { cancelledAt: { not: null } };
        case 'attention':
          return {
            OR: [
              { status: 'paid' as const, deliveryStatus: 'FAILED', cancelledAt: null },
              { status: { in: ['pending' as const, 'processing' as const] }, createdAt: { lt: unsettledBefore } },
            ],
          };
        default:
          return {};
      }
    })();
    const q = input.q?.trim();
    const take = offset + limit + 1;
    const wantCustomers = input.holder !== 'reseller';
    const wantResellers = input.holder !== 'customer';
    const customers = wantCustomers
      ? await this.prisma.customerPayout.findMany({
          where: this.customerWhere(mode, {
            ...(status ? { status } : {}),
            ...delivery,
            ...(q
              ? {
                  AND: [
                    {
                      OR: [
                        { reference: { contains: q, mode: 'insensitive' } },
                        { rewardId: { contains: q, mode: 'insensitive' } },
                        { providerTransferId: { contains: q, mode: 'insensitive' } },
                        { customer: { email: { contains: q, mode: 'insensitive' } } },
                        { customer: { name: { contains: q, mode: 'insensitive' } } },
                      ],
                    },
                  ],
                }
              : {}),
          }),
          include: customerInclude,
          orderBy: { createdAt: 'desc' },
          take,
        })
      : [];
    const resellers = wantResellers
      ? await this.prisma.payout.findMany({
          where: this.resellerWhere(mode, {
            ...(status ? { status } : {}),
            ...delivery,
            ...(q
              ? {
                  AND: [
                    {
                      OR: [
                        { reference: { contains: q, mode: 'insensitive' } },
                        { rewardId: { contains: q, mode: 'insensitive' } },
                        { providerTransferId: { contains: q, mode: 'insensitive' } },
                        { reseller: { name: { contains: q, mode: 'insensitive' } } },
                      ],
                    },
                  ],
                }
              : {}),
          }),
          include: resellerInclude,
          orderBy: { createdAt: 'desc' },
          take,
        })
      : [];
    const merged = [...customers.map(fromCustomer), ...resellers.map(fromReseller)].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const page = merged.slice(offset, offset + limit);
    return { object: 'list' as const, data: page.map(present), has_more: merged.length > offset + limit };
  }

  private async row(kind: Holder, id: string): Promise<Row> {
    if (kind === 'customer') {
      const row = await this.prisma.customerPayout.findUnique({ where: { id }, include: customerInclude });
      if (!row || row.bankAccount.kind !== 'tremendous') throw notFound();
      return fromCustomer(row);
    }
    const row = await this.prisma.payout.findUnique({ where: { id }, include: resellerInclude });
    if (!row || row.bankAccount.kind !== 'tremendous') throw notFound();
    return fromReseller(row);
  }

  /** One payout with its ledger entries and the audit trail. */
  async get(kind: Holder, id: string) {
    const row = await this.row(kind, id);
    const entries = await this.prisma.journalEntry.findMany({
      where: {
        reference: {
          in:
            kind === 'customer'
              ? [`customer_wallet_payout:${id}`, `customer_wallet_payout_paid:${id}`, `customer_wallet_payout_failed:${id}`, `customer_wallet_payout_cancelled:${id}`]
              : [`payout_paid:${id}`, `payout_failed:${id}`, `payout_cancelled:${id}`],
        },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, type: true, reference: true, description: true, createdAt: true },
    });
    const history = await this.prisma.auditLog.findMany({ where: { targetType: `tremendous_${kind}_payout`, targetId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
    return {
      ...present(row),
      entries: entries.map(entry => ({ id: entry.id, type: entry.type, reference: entry.reference, description: entry.description, created_at: entry.createdAt.toISOString() })),
      history: history.map(item => ({ action: item.action, actor_id: item.actorId, after: item.after, created_at: item.createdAt.toISOString() })),
    };
  }

  /** Reads the order (in progress) or the reward's delivery (paid) from Tremendous now. */
  async check(kind: Holder, id: string) {
    const row = await this.row(kind, id);
    const client = this.providers.tremendousByName(row.provider);
    if (!client) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous is not set up for live payouts.');
    try {
      if (kind === 'customer') {
        const payout = await this.prisma.customerPayout.findUniqueOrThrow({ where: { id } });
        if (payout.status === 'pending' || payout.status === 'processing') await this.walletPayouts.apply(payout, await client.status(payout.reference, payout.currency));
        else if (payout.status === 'paid' && !payout.cancelledAt) await this.walletPayouts.readDelivery(payout, client);
      } else {
        const payout = await this.prisma.payout.findUniqueOrThrow({ where: { id } });
        if (payout.status === 'pending' || payout.status === 'processing') await this.payouts.apply(payout, await client.status(payout.reference, payout.currency));
        else if (payout.status === 'paid' && !payout.cancelledAt) await this.payouts.readTremendousDelivery(payout, client);
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous did not answer. Try again shortly.');
    }
    return this.get(kind, id);
  }

  async resend(actor: string | null, kind: Holder, id: string, reason: string) {
    const before = await this.row(kind, id);
    if (kind === 'customer') await this.walletPayouts.resendReward(await this.prisma.customerPayout.findUniqueOrThrow({ where: { id } }));
    else await this.payouts.resendTremendousReward(id);
    await this.audit.record({ actorId: actor, action: 'tremendous.reward_resent', targetType: `tremendous_${kind}_payout`, targetId: id, before: { delivery_status: before.deliveryStatus }, after: { reason } });
    return this.get(kind, id);
  }

  async cancel(actor: string | null, kind: Holder, id: string, reason: string) {
    const before = await this.row(kind, id);
    if (kind === 'customer') await this.walletPayouts.cancelReward(id, reason);
    else await this.payouts.cancelTremendousReward(id, reason);
    await this.audit.record({
      actorId: actor,
      action: 'tremendous.reward_cancelled',
      targetType: `tremendous_${kind}_payout`,
      targetId: id,
      before: { status: before.status, delivery_status: before.deliveryStatus },
      after: { status: 'failed', delivery_status: 'CANCELED', amount: minor(before.amountMinor), currency: before.currency, reason },
    });
    return this.get(kind, id);
  }

  /** Every Tremendous payout in the period (both kinds), as CSV. */
  async report(input: ReportDto) {
    const mode = input.mode ?? 'live';
    const to = input.to ? new Date(Date.parse(`${input.to}T00:00:00Z`) + dayMs) : new Date();
    const from = input.from ? new Date(`${input.from}T00:00:00Z`) : new Date(to.getTime() - 30 * dayMs);
    if (from >= to) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'The end must be after the start.', 'to');
    const range = { gte: from, lt: to };
    const customers = await this.prisma.customerPayout.findMany({ where: this.customerWhere(mode, { createdAt: range }), include: customerInclude, orderBy: { createdAt: 'asc' }, take: 50_000 });
    const resellers = await this.prisma.payout.findMany({ where: this.resellerWhere(mode, { createdAt: range }), include: resellerInclude, orderBy: { createdAt: 'asc' }, take: 50_000 });
    const rows = [...customers.map(fromCustomer), ...resellers.map(fromReseller)].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const digits = (currency: string) => (['JPY', 'KRW', 'XAF', 'XOF', 'UGX', 'RWF', 'BIF', 'DJF', 'GNF', 'KMF', 'PYG', 'VND', 'VUV'].includes(currency) ? 0 : 2);
    const money = (amount: bigint, currency: string) => (Number(amount) / 10 ** digits(currency)).toFixed(digits(currency));
    const header = ['created_at', 'completed_at', 'holder', 'holder_name', 'store', 'reference', 'tremendous_order', 'reward', 'status', 'delivery', 'amount', 'fee', 'currency', 'sent_to', 'failure_reason'];
    const lines = rows.map(row =>
      [
        row.createdAt.toISOString(),
        row.completedAt?.toISOString() ?? '',
        row.kind,
        row.holderName,
        row.store ?? '',
        row.reference,
        row.providerTransferId ?? '',
        row.rewardId ?? '',
        row.status,
        row.cancelledAt ? 'CANCELED' : (row.deliveryStatus ?? ''),
        money(row.amountMinor, row.currency),
        money(row.feeMinor, row.currency),
        row.currency,
        row.detail,
        row.failureReason ?? '',
      ]
        .map(cell)
        .join(','),
    );
    return { name: `tremendous-payouts-${mode}-${from.toISOString().slice(0, 10)}-${new Date(to.getTime() - dayMs).toISOString().slice(0, 10)}.csv`, csv: [header.join(','), ...lines].join('\r\n') + '\r\n' };
  }
}

/** Admins: Tremendous payouts. Finance, operations and support read; finance and operations resend; finance cancels. */
@ApiExcludeController()
@RealmOnly('admin')
@AdminRoles('finance', 'operations', 'support')
@Controller('admin/tremendous')
@ProductOnly('bitocard')
export class AdminTremendousController {
  constructor(private readonly service: TremendousAdminService) {}

  @Get('overview')
  overview(@Query() query: OverviewDto) {
    return this.service.overview(query);
  }

  @Get('payouts')
  list(@Query() query: ListDto) {
    return this.service.list(query);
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

  @Get('payouts/:kind/:id')
  get(@Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(holderOf(kind), id);
  }

  @AdminRoles('finance', 'operations')
  @Post('payouts/:kind/:id/check')
  @HttpCode(HttpStatus.OK)
  check(@Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.check(holderOf(kind), id);
  }

  @AdminRoles('finance', 'operations')
  @Post('payouts/:kind/:id/resend')
  @HttpCode(HttpStatus.OK)
  resend(@CurrentCaller() caller: Caller, @Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.service.resend(adminId(caller), holderOf(kind), id, body.reason);
  }

  /** Money returns to the customer's wallet or the reseller's earnings: finance, after step-up. */
  @AdminRoles('finance')
  @StepUp()
  @Post('payouts/:kind/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentCaller() caller: Caller, @Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.service.cancel(adminId(caller), holderOf(kind), id, body.reason);
  }
}

function holderOf(kind: string): Holder {
  if (kind === 'customer' || kind === 'reseller') return kind;
  throw notFound();
}

@Module({
  imports: [PayoutsModule, FxModule],
  controllers: [AdminTremendousController],
  providers: [TremendousAdminService],
})
export class TremendousAdminModule {}
