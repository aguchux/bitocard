import { createHmac, timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsIn, IsOptional } from 'class-validator';
import { Public } from '../auth/caller.js';
import { ApiError } from '../common/errors/api-error.js';
import { CurrentCustomer, type CustomerCaller, CustomerGuard } from '../customers/customer-session.js';
import { CustomersService, type CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { CheckoutStatus, ProductCategory } from '../generated/prisma/client.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { minor } from '../ledger/mode.js';
import { ProductOnly } from '../products/product.js';
import { categoryLabels } from '../storefront/layout.js';
import { customerReportPdf } from './customer-report-pdf.js';
import { StoreSellers } from './store-sellers.js';

export const reportPeriods = ['all', '30d', '90d', '12m'] as const;
export type ReportPeriod = (typeof reportPeriods)[number];

const periodLabels: Record<ReportPeriod, string> = { all: 'Since you joined', '30d': 'Last 30 days', '90d': 'Last 90 days', '12m': 'Last 12 months' };

type Money = { currency: string; amount: number };

/** How a checkout's status reads in the report: delivered, on its way, refunded or failed (a payment never completed counts as failed). */
export function outcomeOf(status: CheckoutStatus): 'successful' | 'in_progress' | 'refunded' | 'failed' {
  if (status === 'completed') return 'successful';
  if (status === 'refunded') return 'refunded';
  if (status === 'failed') return 'failed';
  return 'in_progress';
}

/** Wallet movements by their ledger entry type, in words a customer knows. */
const walletLabels: Record<string, string> = {
  customer_top_up: 'Top-ups',
  bank_deposit: 'Bank deposits',
  wallet_purchase: 'Purchases',
  checkout_refund: 'Refunds',
  conversion: 'Moved between wallets',
  spin_exchange: 'Spin and win rewards',
  public_spin_claim: 'Spin and win rewards',
  welcome_bonus: 'Bonuses',
  top_up_bonus: 'Bonuses',
  referral_bonus: 'Bonuses',
  gift_lock: 'Gifts sent',
  gift_unlock: 'Gifts returned',
  gift_card_sale: 'Gift cards sold',
  airtime_sale: 'Airtime sold',
  airtime_purchase: 'Airtime bought',
  airtime_refund: 'Airtime refunds',
  adjustment: 'Adjustments',
  card_fund: 'Loaded onto cards',
  card_fund_returned: 'Card loads returned',
  card_unload: 'Moved from cards',
  card_fee: 'Card fees',
  card_fee_returned: 'Card fees returned',
};
export const walletLabel = (type: string) => walletLabels[type] ?? type.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

const add = (map: Map<string, bigint>, currency: string, amount: bigint) => map.set(currency, (map.get(currency) ?? 0n) + amount);
const list = (map: Map<string, bigint>): Money[] => [...map].map(([currency, amount]) => ({ currency, amount: minor(amount) })).sort((a, b) => b.amount - a.amount);

const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const monthKey = (date: Date) => date.toISOString().slice(0, 7);

/** Where the period starts (null: since the account was opened) and how its chart is bucketed. */
export function periodRange(period: ReportPeriod, joined: Date, now: Date) {
  const days = period === '30d' ? 30 : period === '90d' ? 90 : null;
  if (days) {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1));
    return { from, bucket: 'day' as const };
  }
  if (period === '12m') return { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)), bucket: 'month' as const };
  return { from: null, bucket: 'month' as const, start: new Date(Date.UTC(joined.getUTCFullYear(), joined.getUTCMonth(), 1)) };
}

/** Every bucket from the start to now, so the chart shows quiet days and months as zero (at most 120 months). */
export function bucketsOf(bucket: 'day' | 'month', start: Date, now: Date): string[] {
  const keys: string[] = [];
  if (bucket === 'day') {
    for (let d = new Date(start); d <= now && keys.length < 400; d = new Date(d.getTime() + 86_400_000)) keys.push(dayKey(d));
    return keys;
  }
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth();
  while ((year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month <= now.getUTCMonth())) && keys.length < 120) {
    keys.push(`${year}-${String(month + 1).padStart(2, '0')}`);
    month += 1;
    if (month === 12) [year, month] = [year + 1, 0];
  }
  return keys.slice(-120);
}

/**
 * A store customer's report of everything they did since they joined (or a recent period): orders by how they ended,
 * what they spent and got back, money in and out of their wallets, a chart, their categories and products, and every
 * order and wallet movement. Only their own records in their store's mode; never costs, suppliers or other customers.
 */
@Injectable()
export class CustomerReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: StoreSellers,
  ) {}

  async report(customer: CustomerWithStore, period: ReportPeriod = 'all', options: { rows?: number; now?: Date } = {}) {
    const now = options.now ?? new Date();
    const rows = options.rows ?? 30;
    const mode = this.stores.mode(customer.store);
    const range = periodRange(period, customer.createdAt, now);
    const since = range.from ? { gte: range.from } : undefined;
    const currency = customer.market?.currency ?? 'USD';

    const [rawCheckouts, postings, balances] = await Promise.all([
      this.prisma.checkout.findMany({
        where: { customerId: customer.id, mode, ...(since ? { createdAt: since } : {}) },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true, amountMinor: true, currency: true, createdAt: true, quoteId: true },
      }),
      this.prisma.ledgerPosting.findMany({
        where: { account: { kind: 'customer_wallet', customerId: customer.id, mode }, ...(since ? { entry: { createdAt: since } } : {}) },
        orderBy: [{ entry: { createdAt: 'desc' } }, { id: 'desc' }],
        select: { id: true, amountMinor: true, account: { select: { currency: true } }, entry: { select: { type: true, description: true, createdAt: true } } },
      }),
      this.prisma.ledgerAccount.findMany({ where: { kind: 'customer_wallet', customerId: customer.id, mode }, select: { currency: true, balanceMinor: true }, orderBy: { currency: 'asc' } }),
    ]);

    const quoteRows = await this.prisma.quote.findMany({
      where: { id: { in: rawCheckouts.map(c => c.quoteId) } },
      select: { id: true, recipient: true, product: { select: { name: true, category: true, brand: true } } },
    });
    const quotes = new Map(quoteRows.map(q => [q.id, q]));
    const checkouts = rawCheckouts.flatMap(c => {
      const quote = quotes.get(c.quoteId);
      return quote ? [{ ...c, quote }] : [];
    });

    // Orders: a payment page left unpaid is not an order the customer made, but one they started and did not finish.
    const counts = { total: checkouts.length, successful: 0, in_progress: 0, refunded: 0, failed: 0 };
    const spent = new Map<string, bigint>();
    const refunded = new Map<string, bigint>();
    const categories = new Map<ProductCategory, { count: number; amount: bigint }>();
    const products = new Map<string, { name: string; category: ProductCategory; brand: string; count: number; amount: bigint; currency: string }>();
    const series = new Map<string, { orders: number; successful: number; failed: number; refunded: number; spent: bigint }>();
    const start = range.from ?? range.start!;
    for (const key of bucketsOf(range.bucket, start, now)) series.set(key, { orders: 0, successful: 0, failed: 0, refunded: 0, spent: 0n });
    const bucketOf = (date: Date) => (range.bucket === 'day' ? dayKey(date) : monthKey(date));

    for (const checkout of checkouts) {
      const outcome = outcomeOf(checkout.status);
      counts[outcome] += 1;
      const point = series.get(bucketOf(checkout.createdAt));
      if (point) {
        point.orders += 1;
        if (outcome === 'successful') point.successful += 1;
        if (outcome === 'failed') point.failed += 1;
        if (outcome === 'refunded') point.refunded += 1;
      }
      if (outcome === 'refunded') add(refunded, checkout.currency, checkout.amountMinor);
      if (outcome !== 'successful') continue;
      add(spent, checkout.currency, checkout.amountMinor);
      if (point && checkout.currency === currency) point.spent += checkout.amountMinor;
      const product = checkout.quote.product;
      if (checkout.currency === currency) {
        const category = categories.get(product.category) ?? { count: 0, amount: 0n };
        categories.set(product.category, { count: category.count + 1, amount: category.amount + checkout.amountMinor });
      }
      const name = products.get(product.name) ?? { name: product.name, category: product.category, brand: product.brand, count: 0, amount: 0n, currency: checkout.currency };
      name.count += 1;
      if (checkout.currency === name.currency) name.amount += checkout.amountMinor;
      products.set(product.name, name);
    }

    const moneyIn = new Map<string, bigint>();
    const moneyOut = new Map<string, bigint>();
    const byType = new Map<string, { label: string; direction: 'in' | 'out'; currency: string; amount: bigint; count: number }>();
    for (const posting of postings) {
      // The wallet is owed to the customer: money in is a credit (a negative posting).
      const amount = -posting.amountMinor;
      const direction = amount >= 0n ? 'in' : 'out';
      const size = amount >= 0n ? amount : -amount;
      add(direction === 'in' ? moneyIn : moneyOut, posting.account.currency, size);
      const label = walletLabel(posting.entry.type);
      const key = `${label}:${direction}:${posting.account.currency}`;
      const row = byType.get(key) ?? { label, direction, currency: posting.account.currency, amount: 0n, count: 0 };
      row.amount += size;
      row.count += 1;
      byType.set(key, row);
    }

    const successfulHome = checkouts.filter(c => c.status === 'completed' && c.currency === currency);
    const spentHome = successfulHome.reduce((sum, c) => sum + c.amountMinor, 0n);
    const firstOrder = checkouts.at(-1)?.createdAt ?? null;

    return {
      object: 'customer_report' as const,
      period: { key: period, label: periodLabels[period], from: (range.from ?? customer.createdAt).toISOString(), to: now.toISOString(), bucket: range.bucket },
      generated_at: now.toISOString(),
      mode,
      customer: { name: customer.name, email: customer.email, country: customer.country, currency, member_since: customer.createdAt.toISOString() },
      store: customer.store.name,
      currency,
      orders: counts,
      /** Delivered orders as a share of those that ended (on their way left out), in basis points; null with none ended. */
      success_rate_bps: counts.successful + counts.failed + counts.refunded ? Math.round((counts.successful * 10_000) / (counts.successful + counts.failed + counts.refunded)) : null,
      spent: list(spent),
      refunded: list(refunded),
      average_order: successfulHome.length ? { currency, amount: minor(spentHome / BigInt(successfulHome.length)) } : null,
      first_order_at: firstOrder?.toISOString() ?? null,
      last_order_at: checkouts[0]?.createdAt.toISOString() ?? null,
      wallet: {
        in: list(moneyIn),
        out: list(moneyOut),
        balances: balances.map(b => ({ currency: b.currency, amount: minor(b.balanceMinor) })),
        by_type: [...byType.values()].sort((a, b) => (a.direction === b.direction ? Number(b.amount - a.amount) : a.direction === 'in' ? -1 : 1)).map(row => ({ ...row, amount: minor(row.amount) })),
      },
      /** What the delivered orders were, in the customer's own currency. */
      categories: [...categories]
        .map(([category, row]) => ({ category, label: categoryLabels[category], count: row.count, amount: minor(row.amount), currency }))
        .sort((a, b) => b.amount - a.amount || b.count - a.count),
      top_products: [...products.values()]
        .sort((a, b) => b.count - a.count || Number(b.amount - a.amount))
        .slice(0, 5)
        .map(p => ({ name: p.name, category: p.category, brand: p.brand, count: p.count, amount: minor(p.amount), currency: p.currency })),
      /** Orders and delivered spend (the customer's own currency) per day or month, zeros included. */
      series: [...series].map(([key, point]) => ({ key, orders: point.orders, successful: point.successful, failed: point.failed, refunded: point.refunded, spent: minor(point.spent) })),
      /** The newest orders (`rows` of them) and wallet movements, each list with its full count. */
      order_list: {
        total: checkouts.length,
        data: checkouts.slice(0, rows).map(c => ({
          id: c.id,
          product: c.quote.product.name,
          category: c.quote.product.category,
          recipient: recipientText(c.quote.recipient),
          amount: minor(c.amountMinor),
          currency: c.currency,
          status: c.status,
          outcome: outcomeOf(c.status),
          created_at: c.createdAt.toISOString(),
        })),
      },
      wallet_list: {
        total: postings.length,
        data: postings.slice(0, rows).map(p => ({
          id: p.id,
          type: p.entry.type,
          label: walletLabel(p.entry.type),
          description: p.entry.description,
          amount: minor(-p.amountMinor),
          currency: p.account.currency,
          created_at: p.entry.createdAt.toISOString(),
        })),
      },
    };
  }
}

export type CustomerReport = Awaited<ReturnType<CustomerReportService['report']>>;

function recipientText(recipient: unknown): string | null {
  if (!recipient || typeof recipient !== 'object') return null;
  const r = recipient as { phone?: string; email?: string; account_number?: string };
  return r.phone ?? r.account_number ?? r.email ?? null;
}

// -- Links for the app ------------------------------------------------------------------------------------------------

const linkLifetimeMs = 5 * 60_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sign = (key: string, body: string) => createHmac('sha256', key).update(`customer-report-link:${body}`).digest('base64url');

/** `bcrp_<period>.<session>.<expires>.<signature>`: the app opens the PDF in the phone's browser, which cannot send the session. */
export function reportLinkToken(key: string, period: ReportPeriod, sessionId: string, now = Date.now()) {
  const expires = now + linkLifetimeMs;
  const body = `${period}.${sessionId}.${expires}`;
  return { token: `bcrp_${body}.${sign(key, body)}`, expires_at: new Date(expires).toISOString() };
}

export function readReportLinkToken(key: string, token: string, now = Date.now()) {
  if (!token.startsWith('bcrp_')) return null;
  const parts = token.slice(5).split('.');
  if (parts.length !== 4) return null;
  const [period, sessionId, expiresText, signature] = parts as [string, string, string, string];
  const expires = Number(expiresText);
  if (!(reportPeriods as readonly string[]).includes(period) || !uuid.test(sessionId) || !/^\d{13}$/.test(expiresText) || expires < now) return null;
  const expected = sign(key, `${period}.${sessionId}.${expiresText}`);
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  return { period: period as ReportPeriod, sessionId };
}

class ReportQueryDto {
  @IsOptional() @IsIn(reportPeriods)
  period?: ReportPeriod;
}

async function sendReport(res: Response, report: CustomerReport) {
  const pdf = await customerReportPdf(report);
  res.set({
    'content-type': 'application/pdf',
    'content-length': String(pdf.length),
    'cache-control': 'no-store, private',
    'content-disposition': `attachment; filename="bitocard-report-${report.period.key}-${report.generated_at.slice(0, 10)}.pdf"`,
    'x-content-type-options': 'nosniff',
  });
  res.end(pdf);
}

/** The customer's own report (`/v1/store/account/report`), its PDF, and a five-minute link for the app to open the PDF. */
@ApiExcludeController()
@ProductOnly('bitocard')
@Public()
@Controller('store/account/report')
export class CustomerReportController {
  constructor(
    private readonly reports: CustomerReportService,
    private readonly customers: CustomersService,
    private readonly integrations: IntegrationsService,
  ) {}

  private key() {
    const key = this.integrations.env.ENCRYPTION_KEY;
    if (!key) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'encryption_not_configured', 'The report cannot be downloaded from the app yet. Try again later.');
    return key;
  }

  @UseGuards(CustomerGuard)
  @Get()
  report(@CurrentCustomer() caller: CustomerCaller, @Query() query: ReportQueryDto) {
    return this.reports.report(caller.customer, query.period ?? 'all');
  }

  /** Every order and wallet movement of the period (at most 2,000 of each), as a PDF. */
  @UseGuards(CustomerGuard)
  @Get('pdf')
  async pdf(@CurrentCustomer() caller: CustomerCaller, @Query() query: ReportQueryDto, @Res() res: Response) {
    await sendReport(res, await this.reports.report(caller.customer, query.period ?? 'all', { rows: 2000 }));
  }

  @UseGuards(CustomerGuard)
  @Post('links')
  @HttpCode(HttpStatus.OK)
  link(@CurrentCustomer() caller: CustomerCaller, @Body() body: ReportQueryDto) {
    const { token, expires_at } = reportLinkToken(this.key(), body.period ?? 'all', caller.sessionId);
    return { object: 'report_link' as const, path: `/v1/store/account/report/files/${token}`, expires_at };
  }

  @Get('files/:token')
  async open(@Param('token') token: string, @Res() res: Response) {
    const claim = readReportLinkToken(this.key(), token);
    const customer = claim ? await this.customers.bySession(claim.sessionId) : null;
    if (!claim || !customer) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'This report link has expired. Download the report again from the app.');
    await sendReport(res, await this.reports.report(customer, claim.period, { rows: 2000 }));
  }
}
