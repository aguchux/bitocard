import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { FxService } from '../fx/fx.service.js';
import { type LedgerMode, Prisma } from '../generated/prisma/client.js';
import { minor } from '../ledger/mode.js';

export type HolderType = 'customer' | 'reseller';

/**
 * What a wallet holds, by part. Every kind is the holder's own money (BitoCard owes it to them), never BitoCard's:
 * `available` is spendable now, `on_hold` waits for a hold (US dollar funding, the payout hold), `reserved` is set aside
 * for orders, resale orders or payouts on their way out, `rewards` are customers' spin rewards (spend only).
 */
const parts = {
  available: ['reseller_funding', 'reseller_earnings', 'customer_wallet', 'customer_withdrawable'],
  on_hold: ['reseller_funding_held', 'reseller_earnings_held', 'customer_wallet_held'],
  reserved: ['reseller_reserved', 'reseller_payouts_pending', 'customer_wallet_locked', 'customer_payouts_pending'],
  rewards: ['spin_rewards'],
} as const;
export type WalletPart = keyof typeof parts;
export const walletKinds: string[] = Object.values(parts).flat();

const list = (kinds: readonly string[]) => Prisma.join([...kinds]);

export interface LeaderboardQuery {
  mode: LedgerMode;
  holder?: HolderType;
  currency?: string;
  q?: string;
  limit: number;
  offset: number;
}

/**
 * The wallet leaderboard: every customer and reseller ranked by what their wallets hold, per currency (amounts in
 * different currencies are never ranked together). BitoCard's own house accounts are left out; only balances above
 * zero are listed. Admin only.
 */
@Injectable()
export class WalletLeaderboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fx: FxService,
  ) {}

  /** The accounts counted: wallet kinds in BitoCard's books, never a house account's. */
  private holdings(mode: LedgerMode, holder?: HolderType) {
    const who =
      holder === 'customer' ? Prisma.sql`AND a.customer_id IS NOT NULL` : holder === 'reseller' ? Prisma.sql`AND a.customer_id IS NULL` : Prisma.empty;
    return Prisma.sql`
      SELECT CASE WHEN a.customer_id IS NOT NULL THEN 'customer' ELSE 'reseller' END AS holder_type,
        COALESCE(a.customer_id, a.reseller_id) AS holder_id, a.currency,
        SUM(a.balance_minor)::bigint AS total,
        SUM(CASE WHEN a.kind::text IN (${list(parts.available)}) THEN a.balance_minor ELSE 0 END)::bigint AS available,
        SUM(CASE WHEN a.kind::text IN (${list(parts.on_hold)}) THEN a.balance_minor ELSE 0 END)::bigint AS on_hold,
        SUM(CASE WHEN a.kind::text IN (${list(parts.reserved)}) THEN a.balance_minor ELSE 0 END)::bigint AS reserved,
        SUM(CASE WHEN a.kind::text IN (${list(parts.rewards)}) THEN a.balance_minor ELSE 0 END)::bigint AS rewards
      FROM ledger_accounts a
      LEFT JOIN resellers r ON r.id = a.reseller_id
      WHERE a.mode = ${mode}::"LedgerMode" AND a.platform = 'bitocard'
        AND a.kind::text IN (${list(walletKinds)})
        AND (a.customer_id IS NOT NULL OR (a.reseller_id IS NOT NULL AND r.house = false))
        ${who}
      GROUP BY 1, 2, 3
      HAVING SUM(a.balance_minor) > 0`;
  }

  async leaderboard(query: LeaderboardQuery) {
    const totals = await this.prisma.$queryRaw<Array<{ currency: string; holder_type: HolderType; holders: bigint; total: bigint }>>`
      SELECT h.currency, h.holder_type, COUNT(*) AS holders, SUM(h.total)::bigint AS total
      FROM (${this.holdings(query.mode, query.holder)}) h
      GROUP BY 1, 2`;
    const { toUsdCents, unconverted, ratesAsOf } = await this.fx.reportingRates(totals.map(row => row.currency));
    const byCurrency = new Map<string, { currency: string; holders: number; customers: number; resellers: number; total: bigint }>();
    for (const row of totals) {
      const entry = byCurrency.get(row.currency) ?? { currency: row.currency, holders: 0, customers: 0, resellers: 0, total: 0n };
      entry.holders += Number(row.holders);
      entry[row.holder_type === 'customer' ? 'customers' : 'resellers'] += Number(row.holders);
      entry.total += row.total;
      byCurrency.set(row.currency, entry);
    }
    const currencies = [...byCurrency.values()]
      .map(entry => ({ ...entry, total: minor(entry.total), usd_cents: toUsdCents(entry.total, entry.currency) }))
      .sort((a, b) => b.usd_cents - a.usd_cents || b.holders - a.holders || a.currency.localeCompare(b.currency));
    // The currency shown: the one asked for, else the largest in US dollars.
    const currency = query.currency ?? currencies[0]?.currency ?? null;

    let rows: Array<{
      rank: bigint;
      holder_type: HolderType;
      holder_id: string;
      total: bigint;
      available: bigint;
      on_hold: bigint;
      reserved: bigint;
      rewards: bigint;
      matched: bigint;
    }> = [];
    if (currency) {
      const words = query.q?.trim();
      const search = words
        ? Prisma.sql`WHERE (c.email ILIKE ${`%${words}%`} OR c.name ILIKE ${`%${words}%`} OR r.name ILIKE ${`%${words}%`}
            OR ranked.holder_id::text = ${words})`
        : Prisma.empty;
      rows = await this.prisma.$queryRaw`
        WITH ranked AS (
          SELECT h.*, ROW_NUMBER() OVER (ORDER BY h.total DESC, h.holder_id) AS rank
          FROM (${this.holdings(query.mode, query.holder)}) h
          WHERE h.currency = ${currency}
        )
        SELECT ranked.rank, ranked.holder_type, ranked.holder_id, ranked.total, ranked.available, ranked.on_hold,
          ranked.reserved, ranked.rewards, COUNT(*) OVER () AS matched
        FROM ranked
        LEFT JOIN customers c ON ranked.holder_type = 'customer' AND c.id = ranked.holder_id
        LEFT JOIN resellers r ON ranked.holder_type = 'reseller' AND r.id = ranked.holder_id
        ${search}
        ORDER BY ranked.rank
        LIMIT ${query.limit} OFFSET ${query.offset}`;
    }

    const holders = await this.holders(rows);
    const shown = currency ? byCurrency.get(currency) : undefined;
    return {
      object: 'wallet_leaderboard' as const,
      mode: query.mode,
      holder: query.holder ?? 'all',
      currency,
      currencies,
      unconverted,
      rates_as_of: ratesAsOf?.toISOString() ?? null,
      total: shown ? minor(shown.total) : 0,
      matched: rows.length ? Number(rows[0].matched) : 0,
      has_more: rows.length ? query.offset + rows.length < Number(rows[0].matched) : false,
      data: rows.map(row => ({
        rank: Number(row.rank),
        holder: holders.get(`${row.holder_type}:${row.holder_id}`) ?? { type: row.holder_type, id: row.holder_id, name: null, email: null, country: null, status: null },
        currency,
        total: minor(row.total),
        available: minor(row.available),
        on_hold: minor(row.on_hold),
        reserved: minor(row.reserved),
        rewards: minor(row.rewards),
        share_bps: shown && shown.total > 0n ? Number((row.total * 10_000n) / shown.total) : 0,
      })),
    };
  }

  /** Who each ranked holder is: a customer with their store, or a reseller with their owner. */
  private async holders(rows: Array<{ holder_type: HolderType; holder_id: string }>) {
    const customerIds = rows.filter(row => row.holder_type === 'customer').map(row => row.holder_id);
    const resellerIds = rows.filter(row => row.holder_type === 'reseller').map(row => row.holder_id);
    const [customers, resellers] = await Promise.all([
      customerIds.length
        ? this.prisma.customer.findMany({
            where: { id: { in: customerIds } },
            select: { id: true, name: true, email: true, country: true, status: true, deletedAt: true, store: { select: { name: true, subdomain: true, reseller: { select: { house: true } } } } },
          })
        : [],
      resellerIds.length
        ? this.prisma.reseller.findMany({
            where: { id: { in: resellerIds } },
            select: {
              id: true,
              name: true,
              country: true,
              status: true,
              testAccountAt: true,
              members: { where: { role: 'owner' }, take: 1, select: { user: { select: { email: true } } } },
            },
          })
        : [],
    ]);
    const map = new Map<string, Record<string, unknown>>();
    for (const customer of customers) {
      map.set(`customer:${customer.id}`, {
        type: 'customer',
        id: customer.id,
        name: customer.deletedAt ? 'Deleted account' : customer.name,
        email: customer.deletedAt ? null : customer.email,
        country: customer.country,
        status: customer.status,
        store: customer.store.reseller.house ? null : { name: customer.store.name, subdomain: customer.store.subdomain },
      });
    }
    for (const reseller of resellers) {
      map.set(`reseller:${reseller.id}`, {
        type: 'reseller',
        id: reseller.id,
        name: reseller.name,
        email: reseller.members[0]?.user.email ?? null,
        country: reseller.country,
        status: reseller.status,
        test_account: Boolean(reseller.testAccountAt),
      });
    }
    return map;
  }
}
