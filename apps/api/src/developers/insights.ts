import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional } from 'class-validator';
import { type Caller, CurrentCaller, resellerOf, SessionOnly } from '../auth/caller.js';
import { PrismaService } from '../database/prisma.service.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { Mode } from '../ledger/mode.js';
import { ProductOnly } from '../products/product.js';
import { DevelopersModule } from './developers.js';
import { RequestLogsService } from './request-logs.js';

const dayMs = 86_400_000;
const dateKey = (date: Date) => new Date(date).toISOString().slice(0, 10);

class InsightsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([7, 30, 90])
  days?: 7 | 30 | 90;
}

type Tone = 'red' | 'amber' | 'blue';
/** Something waiting on the reseller's team, with where in Seller HQ to deal with it. */
export type ResellerAttention = { key: string; label: string; count: number; href: string; tone: Tone };

const money = () => new Map<string, { revenue: bigint; profit: bigint; orders: number }>();

/**
 * Seller HQ's home dashboard: what waits on the team, sales against the period before, the daily trend, categories,
 * best sellers, store against API orders, customers, where they are, store traffic, money in and out, and the sandbox
 * tests. Only the reseller's own figures, in the dashboard's mode; never BitoCard's costs or suppliers.
 */
@Injectable()
export class ResellerInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: RequestLogsService,
  ) {}

  /** `seesWallet`: the roles that read the wallet (owners, admins, finance, developers) also see money in and out. */
  async insights(resellerId: string, mode: LedgerMode, days: number, seesWallet = true, now = new Date()) {
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const from = new Date(today - (days - 1) * dayMs);
    const previousFrom = new Date(from.getTime() - days * dayMs);
    const p = this.prisma;
    const stores = await p.store.findMany({ where: { resellerId }, select: { id: true, name: true, status: true } });
    const storeIds = stores.map(store => store.id);

    const [attention, orders, previousOrders, customers, traffic, wallet, checkouts, sandbox] = await Promise.all([
      this.attention(resellerId, mode),
      p.order.findMany({
        where: { resellerId, mode, createdAt: { gte: from } },
        select: { status: true, createdAt: true, currency: true, priceMinor: true, resellerProfitMinor: true, customerId: true, productId: true, storeId: true, quantity: true },
      }),
      p.order.findMany({ where: { resellerId, mode, createdAt: { gte: previousFrom, lt: from } }, select: { status: true, currency: true, priceMinor: true, resellerProfitMinor: true } }),
      this.customers(storeIds, from, previousFrom, days),
      this.traffic(storeIds, from, days),
      seesWallet ? this.wallet(resellerId, mode, from) : Promise.resolve(null),
      p.checkout.groupBy({ by: ['status'], where: { resellerId, mode, createdAt: { gte: from } }, _count: { _all: true } }),
      this.requests.stats(resellerId, from, days),
    ]);

    // Sales: completed orders' prices and the reseller's profit, per currency (most orders first).
    const totals = (rows: Array<{ status: string; currency: string; priceMinor: bigint; resellerProfitMinor: bigint }>) => {
      const byCurrency = money();
      for (const row of rows) {
        const entry = byCurrency.get(row.currency) ?? { revenue: 0n, profit: 0n, orders: 0 };
        entry.orders += 1;
        if (row.status === 'completed') {
          entry.revenue += row.priceMinor;
          entry.profit += row.resellerProfitMinor;
        }
        byCurrency.set(row.currency, entry);
      }
      return byCurrency;
    };
    const current = totals(orders);
    const previous = totals(previousOrders);
    const currencies = [...current.keys(), ...previous.keys()].filter((value, index, all) => all.indexOf(value) === index);
    currencies.sort((a, b) => (current.get(b)?.orders ?? 0) - (current.get(a)?.orders ?? 0));
    const currency = currencies[0] ?? null;
    const status = (name: string, rows: Array<{ status: string }>) => rows.filter(row => row.status === name).length;

    // Products, categories and where the products are for.
    const products = await p.product.findMany({ where: { id: { in: [...new Set(orders.map(order => order.productId))] } }, select: { id: true, key: true, name: true, category: true, country: true } });
    const productById = new Map(products.map(product => [product.id, product]));
    const categories = new Map<string, { orders: number; revenue: bigint }>();
    const byProduct = new Map<string, { orders: number; revenue: bigint; units: number }>();
    const byCountry = new Map<string, { orders: number; revenue: bigint }>();
    for (const order of orders) {
      const product = productById.get(order.productId);
      const revenue = order.status === 'completed' && order.currency === currency ? order.priceMinor : 0n;
      const category = categories.get(product?.category ?? 'other') ?? { orders: 0, revenue: 0n };
      category.orders += 1;
      category.revenue += revenue;
      categories.set(product?.category ?? 'other', category);
      const item = byProduct.get(order.productId) ?? { orders: 0, revenue: 0n, units: 0 };
      item.orders += 1;
      item.units += order.quantity;
      item.revenue += revenue;
      byProduct.set(order.productId, item);
      const country = product?.country ?? 'WW';
      const place = byCountry.get(country) ?? { orders: 0, revenue: 0n };
      place.orders += 1;
      place.revenue += revenue;
      byCountry.set(country, place);
    }

    const series = Array.from({ length: days }, (_, index) => {
      const day = dateKey(new Date(from.getTime() + index * dayMs));
      const rows = orders.filter(order => dateKey(order.createdAt) === day);
      const completed = rows.filter(row => row.status === 'completed' && row.currency === currency);
      return {
        day,
        orders: rows.length,
        completed: rows.filter(row => row.status === 'completed').length,
        failed: rows.filter(row => row.status === 'failed').length,
        revenue: Number(completed.reduce((sum, row) => sum + row.priceMinor, 0n)),
        profit: Number(completed.reduce((sum, row) => sum + row.resellerProfitMinor, 0n)),
      };
    });

    const storeName = new Map(stores.map(store => [store.id, store.name]));
    const byStore = new Map<string, number>();
    for (const order of orders) if (order.storeId) byStore.set(order.storeId, (byStore.get(order.storeId) ?? 0) + 1);
    const sum = (map: Map<string, { revenue: bigint; profit: bigint; orders: number }>, key: 'revenue' | 'profit') => Number(currency ? (map.get(currency)?.[key] ?? 0n) : 0n);

    return {
      object: 'reseller_insights' as const,
      mode,
      days,
      from: dateKey(from),
      currency,
      attention,
      sales: {
        orders: orders.length,
        previous_orders: previousOrders.length,
        completed: status('completed', orders),
        processing: status('processing', orders),
        failed: status('failed', orders),
        refunded: status('refunded', orders),
        success_rate: orders.length ? Math.round((status('completed', orders) / orders.length) * 1000) / 10 : null,
        revenue: sum(current, 'revenue'),
        previous_revenue: sum(previous, 'revenue'),
        profit: sum(current, 'profit'),
        previous_profit: sum(previous, 'profit'),
        average_order: status('completed', orders) && currency ? Math.round(sum(current, 'revenue') / Math.max(1, orders.filter(row => row.status === 'completed' && row.currency === currency).length)) : null,
        other_currencies: currencies.slice(1).map(code => ({ currency: code, orders: current.get(code)?.orders ?? 0, revenue: Number(current.get(code)?.revenue ?? 0n), profit: Number(current.get(code)?.profit ?? 0n) })),
      },
      channels: {
        store: orders.filter(order => order.customerId).length,
        api: orders.filter(order => !order.customerId).length,
        by_store: [...byStore.entries()].map(([id, count]) => ({ id, name: storeName.get(id) ?? 'Store', orders: count })).sort((a, b) => b.orders - a.orders),
      },
      series,
      categories: [...categories.entries()].map(([category, item]) => ({ category, orders: item.orders, revenue: Number(item.revenue) })).sort((a, b) => b.orders - a.orders),
      top_products: [...byProduct.entries()]
        .sort((a, b) => b[1].orders - a[1].orders)
        .slice(0, 6)
        .map(([id, item]) => ({ id, key: productById.get(id)?.key ?? null, name: productById.get(id)?.name ?? 'Product', category: productById.get(id)?.category ?? null, orders: item.orders, units: item.units, revenue: Number(item.revenue) })),
      countries: [...byCountry.entries()].map(([country, item]) => ({ country, orders: item.orders, revenue: Number(item.revenue) })).sort((a, b) => b.orders - a.orders),
      checkouts: Object.fromEntries(['awaiting_payment', 'paid', 'completed', 'failed', 'refund_pending', 'refunded'].map(name => [name, checkouts.find(row => row.status === name)?._count._all ?? 0])),
      customers,
      traffic,
      wallet,
      stores: { total: stores.length, published: stores.filter(store => store.status === 'published').length, draft: stores.filter(store => store.status === 'draft').length },
      sandbox_requests: sandbox,
    };
  }

  /** Everything waiting on the team, most urgent first; the home page shows those above zero. */
  async attention(resellerId: string, mode: LedgerMode): Promise<ResellerAttention[]> {
    const p = this.prisma;
    const [disputes, chargebacks, tickets, chats, processing, failingEndpoints, invoices, reseller] = await Promise.all([
      p.dispute.count({ where: { resellerId, mode, status: 'open', kind: { in: ['customer', 'chargeback'] } } }),
      p.chargeback.count({ where: { resellerId, mode, status: 'open' } }),
      p.supportTicket.count({ where: { resellerId, mode, queue: 'reseller', status: 'open' } }),
      p.supportConversation.count({ where: { resellerId, mode, queue: 'reseller', status: 'waiting' } }),
      p.order.count({ where: { resellerId, mode, status: 'processing' } }),
      p.webhookEndpoint.count({ where: { resellerId, mode, status: 'enabled', failingSince: { not: null } } }),
      mode === 'live' ? p.invoice.count({ where: { resellerId, status: { in: ['closed', 'overdue'] } } }) : Promise.resolve(0),
      p.reseller.findUnique({ where: { id: resellerId }, select: { status: true, verifiedAt: true } }),
    ]);
    const items: ResellerAttention[] = [
      { key: 'identity', label: 'identity check to finish before selling live', count: reseller && !reseller.verifiedAt ? 1 : 0, href: '/settings/verification', tone: 'amber' },
      { key: 'chargebacks', label: 'chargebacks open', count: chargebacks, href: '/wallet', tone: 'red' },
      { key: 'disputes', label: 'disputes to answer', count: disputes, href: '/disputes', tone: 'red' },
      { key: 'invoices', label: 'invoices to pay', count: invoices, href: '/wallet/invoices', tone: 'red' },
      { key: 'tickets', label: 'tickets waiting for your answer', count: tickets, href: '/support', tone: 'blue' },
      { key: 'chats', label: 'chats waiting for a person', count: chats, href: '/support/chats', tone: 'blue' },
      { key: 'webhooks', label: 'webhook endpoints failing', count: failingEndpoints, href: '/developers/webhooks', tone: 'amber' },
      { key: 'processing', label: 'orders on their way', count: processing, href: '/orders', tone: 'blue' },
    ];
    return items;
  }

  /** The customers of the reseller's stores: totals, sign-ups by day and where they are. */
  private async customers(storeIds: string[], from: Date, previousFrom: Date, days: number) {
    if (!storeIds.length) return { total: 0, new: 0, previous_new: 0, signups: [], countries: [] };
    const p = this.prisma;
    const where = { storeId: { in: storeIds }, deletedAt: null };
    const [total, fresh, previous, recent, countries] = await Promise.all([
      p.customer.count({ where }),
      p.customer.count({ where: { ...where, createdAt: { gte: from } } }),
      p.customer.count({ where: { ...where, createdAt: { gte: previousFrom, lt: from } } }),
      p.customer.findMany({ where: { ...where, createdAt: { gte: from } }, select: { createdAt: true } }),
      p.customer.groupBy({ by: ['country'], where, _count: { _all: true } }),
    ]);
    const counts = new Map<string, number>();
    for (const row of recent) counts.set(dateKey(row.createdAt), (counts.get(dateKey(row.createdAt)) ?? 0) + 1);
    return {
      total,
      new: fresh,
      previous_new: previous,
      signups: Array.from({ length: days }, (_, index) => {
        const day = dateKey(new Date(from.getTime() + index * dayMs));
        return { day, customers: counts.get(day) ?? 0 };
      }),
      countries: countries.filter(row => row.country).map(row => ({ country: row.country as string, customers: row._count._all })).sort((a, b) => b.customers - a.customers),
    };
  }

  /** Store visits (counted without cookies, see Store traffic): totals and by day. */
  private async traffic(storeIds: string[], from: Date, days: number) {
    const rows = storeIds.length ? await this.prisma.storeVisitDay.findMany({ where: { storeId: { in: storeIds }, day: { gte: from } }, select: { day: true, views: true, visitors: true } }) : [];
    return {
      views: rows.reduce((sum, row) => sum + row.views, 0),
      visitors: rows.reduce((sum, row) => sum + row.visitors, 0),
      daily: Array.from({ length: days }, (_, index) => {
        const day = dateKey(new Date(from.getTime() + index * dayMs));
        const today = rows.filter(row => dateKey(row.day) === day);
        return { day, views: today.reduce((sum, row) => sum + row.views, 0), visitors: today.reduce((sum, row) => sum + row.visitors, 0) };
      }),
    };
  }

  /** Money in (wallet top-ups and transfers into account numbers) and out (payouts), per currency. */
  private async wallet(resellerId: string, mode: LedgerMode, from: Date) {
    const p = this.prisma;
    const [topUps, payouts] = await Promise.all([
      p.payment.groupBy({ by: ['currency'], where: { resellerId, mode, purpose: { in: ['wallet_top_up', 'reserved_account_deposit'] }, status: 'succeeded', createdAt: { gte: from } }, _sum: { amountMinor: true }, _count: { _all: true } }),
      p.payout.groupBy({ by: ['currency', 'status'], where: { resellerId, mode, createdAt: { gte: from } }, _sum: { amountMinor: true }, _count: { _all: true } }),
    ]);
    return {
      top_ups: topUps.map(row => ({ currency: row.currency, count: row._count._all, amount: Number(row._sum.amountMinor ?? 0n) })),
      payouts: payouts
        .filter(row => row.status === 'paid')
        .map(row => ({ currency: row.currency, count: row._count._all, amount: Number(row._sum.amountMinor ?? 0n) })),
      payouts_in_progress: payouts.filter(row => row.status === 'pending' || row.status === 'processing').reduce((sum, row) => sum + row._count._all, 0),
    };
  }
}

/** Dashboard sessions only: Seller HQ's home. Every member of the team sees it; the mode comes from `BitoCard-Mode`. */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@Controller('dashboard')
export class ResellerInsightsController {
  constructor(private readonly insights: ResellerInsightsService) {}

  @Get('insights')
  get(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() query: InsightsQuery) {
    const seesWallet = caller.kind === 'session' && (caller.role === 'owner' || caller.role === 'admin' || caller.role === 'finance' || caller.role === 'developer');
    return this.insights.insights(resellerOf(caller), mode, query.days ?? 30, seesWallet);
  }
}

@Module({ imports: [DevelopersModule], controllers: [ResellerInsightsController], providers: [ResellerInsightsService], exports: [ResellerInsightsService] })
export class ResellerInsightsModule {}
