import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { LedgerMode, Prisma } from '../generated/prisma/client.js';

/** Each list in the report holds at most this many rows (the newest); `total` says how many there were. */
export const reportRowLimit = 500;

/** The reseller's own wallet accounts whose balance they can spend or withdraw (a ledger entry's "wallet change"). */
const walletKinds = ['reseller_funding', 'reseller_earnings', 'reseller_earnings_held'] as const;

type Money = { currency: string; amount: number };
type ListOf<T> = { total: number; truncated: boolean; data: T[] };

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;
const num = (value: bigint | number | null | undefined) => (value === null || value === undefined ? null : Number(value));
const listOf = <T>(rows: T[], total: number): ListOf<T> => ({ total, truncated: total > rows.length, data: rows });

/** Adds `amount` to the running total for `currency`, keeping one line per currency. */
function addTo(totals: Map<string, number>, currency: string, amount: number) {
  totals.set(currency, (totals.get(currency) ?? 0) + amount);
}
const moneyList = (totals: Map<string, number>): Money[] => [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount }));

/**
 * Everything BitoCard knows about one reseller, for operations, support and finance: the account and its team, identity
 * checks, stores and domains, wallets, every funding, order and payout, chargebacks, disputes, support tickets, API keys
 * and webhooks, the ledger, and the activity log. One mode (live by default), over a period or all time. Never secrets:
 * bank account numbers and API keys show only their last characters, and suppliers are not named.
 */
@Injectable()
export class ResellerReportService {
  constructor(private readonly prisma: PrismaService) {}

  async build(id: string, options: { mode: LedgerMode; from?: Date; to?: Date }) {
    const reseller = await this.prisma.reseller.findFirst({
      where: { id, house: false, platform: 'bitocard' },
      include: { members: { include: { user: true }, orderBy: { createdAt: 'asc' } }, stores: { include: { domains: true }, orderBy: { createdAt: 'asc' } } },
    });
    if (!reseller) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such reseller.');

    const { mode } = options;
    const period: Prisma.DateTimeFilter | undefined = options.from || options.to ? { gte: options.from, lt: options.to } : undefined;
    const base = { resellerId: id, mode };
    const take = reportRowLimit;
    const newest = { createdAt: 'desc' } as const;

    const fundingWhere: Prisma.PaymentWhereInput = { ...base, purpose: { in: ['wallet_top_up', 'reserved_account_deposit'] }, createdAt: period };
    const manualWhere: Prisma.ManualTopUpWhereInput = { ...base, createdAt: period };
    const orderWhere: Prisma.OrderWhereInput = { ...base, createdAt: period };
    const payoutWhere: Prisma.PayoutWhereInput = { ...base, createdAt: period };
    const chargebackWhere: Prisma.ChargebackWhereInput = { ...base, openedAt: period };
    const disputeWhere: Prisma.DisputeWhereInput = { ...base, createdAt: period };
    const ticketWhere: Prisma.SupportTicketWhereInput = { ...base, createdAt: period };
    const entryWhere: Prisma.JournalEntryWhereInput = { ...base, createdAt: period };

    const memberIds = reseller.members.map(m => m.userId);
    const activityTargets = [id, ...reseller.stores.map(s => s.id), ...memberIds];
    const activityWhere: Prisma.AuditLogWhereInput = { OR: [{ targetId: { in: activityTargets } }, { actorId: { in: memberIds } }], createdAt: period };

    const [
      verifications,
      accounts,
      fundings,
      fundingCount,
      manualTopUps,
      manualCount,
      orders,
      orderCount,
      orderStatus,
      orderTotals,
      payouts,
      payoutCount,
      bankAccounts,
      chargebacks,
      chargebackCount,
      disputes,
      disputeCount,
      tickets,
      ticketCount,
      apiKeys,
      webhooks,
      entries,
      entryCount,
      activity,
      activityCount,
      fundingSums,
      manualSums,
      payoutSums,
    ] = await Promise.all([
      this.prisma.identityVerification.findMany({ where: { resellerId: id, subject: 'reseller' }, orderBy: newest, take: 50 }),
      this.prisma.ledgerAccount.findMany({ where: { resellerId: id, mode }, orderBy: [{ currency: 'asc' }, { kind: 'asc' }] }),
      this.prisma.payment.findMany({ where: fundingWhere, orderBy: newest, take, include: { reservedAccount: { select: { bankName: true, accountNumber: true } } } }),
      this.prisma.payment.count({ where: fundingWhere }),
      this.prisma.manualTopUp.findMany({ where: manualWhere, orderBy: newest, take }),
      this.prisma.manualTopUp.count({ where: manualWhere }),
      this.prisma.order.findMany({ where: orderWhere, orderBy: newest, take, include: { product: { select: { name: true, category: true, country: true } }, store: { select: { name: true } } } }),
      this.prisma.order.count({ where: orderWhere }),
      this.prisma.order.groupBy({ by: ['status'], where: orderWhere, _count: { _all: true } }),
      this.prisma.order.groupBy({ by: ['currency'], where: { ...orderWhere, status: 'completed' }, _sum: { priceMinor: true, wholesaleMinor: true, resellerProfitMinor: true }, _count: { _all: true } }),
      this.prisma.payout.findMany({ where: payoutWhere, orderBy: newest, take, include: { bankAccount: { select: { bankName: true, accountNumberLast4: true, kind: true } } } }),
      this.prisma.payout.count({ where: payoutWhere }),
      this.prisma.bankAccount.findMany({ where: base, orderBy: newest }),
      this.prisma.chargeback.findMany({ where: chargebackWhere, orderBy: { openedAt: 'desc' }, take }),
      this.prisma.chargeback.count({ where: chargebackWhere }),
      this.prisma.dispute.findMany({ where: disputeWhere, orderBy: newest, take }),
      this.prisma.dispute.count({ where: disputeWhere }),
      this.prisma.supportTicket.findMany({ where: ticketWhere, orderBy: newest, take }),
      this.prisma.supportTicket.count({ where: ticketWhere }),
      this.prisma.apiKey.findMany({ where: { resellerId: id, mode }, orderBy: newest, include: { store: { select: { name: true } } } }),
      this.prisma.webhookEndpoint.findMany({ where: base, orderBy: newest, include: { store: { select: { name: true } } } }),
      this.prisma.journalEntry.findMany({ where: entryWhere, orderBy: newest, take, include: { postings: { include: { account: { select: { kind: true, currency: true, resellerId: true } } } } } }),
      this.prisma.journalEntry.count({ where: entryWhere }),
      this.prisma.auditLog.findMany({ where: activityWhere, orderBy: newest, take }),
      this.prisma.auditLog.count({ where: activityWhere }),
      this.prisma.payment.groupBy({ by: ['currency'], where: { ...fundingWhere, status: 'succeeded' }, _sum: { amountMinor: true, feeMinor: true }, _count: { _all: true } }),
      this.prisma.manualTopUp.groupBy({ by: ['currency'], where: { ...manualWhere, status: 'completed' }, _sum: { amountMinor: true }, _count: { _all: true } }),
      this.prisma.payout.groupBy({ by: ['currency'], where: { ...payoutWhere, status: 'paid' }, _sum: { amountMinor: true }, _count: { _all: true } }),
    ]);

    // Who did what in the activity log: admins and the reseller's own people by name.
    const actorIds = [...new Set(activity.map(a => a.actorId).filter((a): a is string => Boolean(a)))];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true, realm: true } }) : [];
    const actorOf = new Map(actors.map(a => [a.id, a]));

    const owner = reseller.members.find(m => m.role === 'owner')?.user ?? null;

    const funded = new Map<string, number>();
    for (const row of fundingSums) addTo(funded, row.currency, num(row._sum.amountMinor) ?? 0);
    for (const row of manualSums) addTo(funded, row.currency, num(row._sum.amountMinor) ?? 0);
    const sales = new Map<string, number>();
    const profit = new Map<string, number>();
    for (const row of orderTotals) {
      addTo(sales, row.currency, num(row._sum.priceMinor) ?? 0);
      addTo(profit, row.currency, num(row._sum.resellerProfitMinor) ?? 0);
    }
    const paidOut = new Map<string, number>();
    for (const row of payoutSums) addTo(paidOut, row.currency, num(row._sum.amountMinor) ?? 0);

    const fundingRows = [
      ...fundings.map(p => ({
        id: p.id,
        date: p.createdAt.toISOString(),
        kind: p.purpose === 'reserved_account_deposit' ? 'bank_transfer' : 'top_up',
        method: p.reservedAccount ? `${p.reservedAccount.bankName} ••${p.reservedAccount.accountNumber.slice(-4)}` : p.provider,
        reference: p.reference,
        amount: num(p.amountMinor)!,
        fee: num(p.feeMinor)!,
        currency: p.currency,
        status: p.status,
        note: p.failureReason ?? p.unmatchedReason ?? null,
      })),
      ...manualTopUps.map(t => ({
        id: t.id,
        date: t.createdAt.toISOString(),
        kind: 'manual_top_up',
        method: t.source === 'received' ? 'Received outside the gateways' : 'Goodwill',
        reference: `MT-${String(t.number).padStart(6, '0')}${t.externalReference ? ` · ${t.externalReference}` : ''}`,
        amount: num(t.amountMinor)!,
        fee: 0,
        currency: t.currency,
        status: t.status,
        note: t.reason,
      })),
    ].sort((a, b) => b.date.localeCompare(a.date));

    return {
      object: 'reseller_report' as const,
      generated_at: new Date().toISOString(),
      mode,
      period: { from: iso(options.from), to: iso(options.to) },
      account: {
        id: reseller.id,
        name: reseller.name,
        status: reseller.status,
        country: reseller.country,
        account_type: reseller.accountType,
        test_account: Boolean(reseller.testAccountAt),
        created_at: reseller.createdAt.toISOString(),
        verified_at: iso(reseller.verifiedAt),
        verified_name: reseller.verifiedName,
        kyb_verified_at: iso(reseller.kybVerifiedAt),
        registered_name: reseller.registeredName,
        registration_number: reseller.registrationNumber,
        business_address: [reseller.addressLine, reseller.city, reseller.state, reseller.postalCode].filter(Boolean).join(', ') || reseller.businessAddress || null,
        business_phone: reseller.businessPhone,
        signup_phone: reseller.signupPhone,
        credit_limit_cents: reseller.creditLimitCents,
        owner: owner ? { name: owner.name, email: owner.email, phone: owner.phone, phone_verified: Boolean(owner.phoneVerifiedAt) } : null,
      },
      team: reseller.members.map(m => ({
        name: m.user.name,
        email: m.user.email,
        phone: m.user.phone,
        phone_verified: Boolean(m.user.phoneVerifiedAt),
        role: m.role,
        status: m.user.status,
        two_step: m.user.mfaMethod,
        joined_at: m.createdAt.toISOString(),
        last_sign_in_at: iso(m.user.lastSignInAt),
      })),
      identity_checks: verifications.map(v => ({ id: v.id, method: v.method, provider: v.provider, status: v.status, verified_name: v.verifiedName, reason: v.reason, created_at: v.createdAt.toISOString(), decided_at: iso(v.decidedAt) })),
      stores: reseller.stores.map(s => ({
        id: s.id,
        name: s.name,
        subdomain: s.subdomain,
        status: s.status,
        template: s.template,
        checkout_mode: s.checkoutMode,
        published_at: iso(s.publishedAt),
        created_at: s.createdAt.toISOString(),
        domains: s.domains.map(d => ({ name: d.name, status: d.status, source: d.source, primary: d.primary, expires_at: iso(d.expiresAt) })),
      })),
      wallets: accounts.map(a => ({ kind: a.kind, currency: a.currency, balance: num(a.balanceMinor)! })),
      summary: {
        fundings: { count: fundingSums.reduce((n, r) => n + r._count._all, 0) + manualSums.reduce((n, r) => n + r._count._all, 0), amounts: moneyList(funded) },
        orders: {
          count: orderCount,
          by_status: Object.fromEntries(orderStatus.map(r => [r.status, r._count._all])) as Record<string, number>,
          sales: moneyList(sales),
          profit: moneyList(profit),
        },
        payouts: { count: payoutSums.reduce((n, r) => n + r._count._all, 0), amounts: moneyList(paidOut) },
        chargebacks: chargebackCount,
        disputes: disputeCount,
        tickets: ticketCount,
      },
      fundings: listOf(fundingRows, fundingCount + manualCount),
      orders: listOf(
        orders.map(o => ({
          id: o.id,
          date: o.createdAt.toISOString(),
          product: o.product.name,
          category: o.product.category,
          country: o.product.country,
          store: o.store?.name ?? null,
          quantity: o.quantity,
          face_value: num(o.faceValueMinor)!,
          face_currency: o.faceCurrency,
          price: num(o.priceMinor)!,
          wholesale: num(o.wholesaleMinor)!,
          profit: num(o.resellerProfitMinor)!,
          currency: o.currency,
          status: o.status,
          source: o.source,
          customer_reference: o.customerReference,
          needs_review: o.needsReview,
        })),
        orderCount,
      ),
      payouts: listOf(
        payouts.map(p => ({
          id: p.id,
          date: p.createdAt.toISOString(),
          amount: num(p.amountMinor)!,
          fee: num(p.feeMinor)!,
          currency: p.currency,
          status: p.status,
          to: p.bankAccount.kind === 'tremendous' ? `Tremendous ${p.bankAccount.accountNumberLast4}` : `${p.bankAccount.bankName} ••${p.bankAccount.accountNumberLast4}`,
          reference: p.reference,
          completed_at: iso(p.completedAt),
          note: p.failureReason,
        })),
        payoutCount,
      ),
      bank_accounts: bankAccounts.map(b => ({ kind: b.kind, bank: b.bankName, last4: b.accountNumberLast4, name: b.accountName, currency: b.currency, added_at: b.createdAt.toISOString(), removed_at: iso(b.removedAt) })),
      chargebacks: listOf(
        chargebacks.map(c => ({ id: c.id, date: c.openedAt.toISOString(), amount: num(c.amountMinor)!, currency: c.currency, status: c.status, held: num(c.heldMinor)!, shortfall: num(c.shortfallMinor)!, reason: c.reason, resolved_at: iso(c.resolvedAt) })),
        chargebackCount,
      ),
      disputes: listOf(
        disputes.map(d => ({ id: d.id, number: `D-${String(d.number).padStart(6, '0')}`, date: d.createdAt.toISOString(), kind: d.kind, subject: d.subject, status: d.status, outcome: d.outcome, resolved_at: iso(d.resolvedAt) })),
        disputeCount,
      ),
      tickets: listOf(
        tickets.map(t => ({ id: t.id, number: `T-${String(t.number).padStart(6, '0')}`, date: t.createdAt.toISOString(), subject: t.subject, category: t.category, requester: t.requester, queue: t.queue, status: t.status })),
        ticketCount,
      ),
      api_keys: apiKeys.map(k => ({ name: k.name, prefix: k.prefix, store: k.store.name, created_at: k.createdAt.toISOString(), last_used_at: iso(k.lastUsedAt), revoked_at: iso(k.revokedAt) })),
      webhooks: webhooks.map(w => ({ url: w.url, store: w.store.name, status: w.status, events: w.events.length, created_at: w.createdAt.toISOString(), disabled_reason: w.disabledReason })),
      ledger: listOf(
        entries.map(e => {
          const own = e.postings.filter(p => p.account.resellerId === id && (walletKinds as readonly string[]).includes(p.account.kind));
          // Wallet accounts are owed to the reseller (credit-normal): a credit (negative posting) adds to the wallet.
          const change = own.reduce((sum, p) => sum - Number(p.amountMinor), 0);
          return { date: e.createdAt.toISOString(), type: e.type, reference: e.reference, description: e.description, currency: own[0]?.account.currency ?? e.postings[0]?.account.currency ?? null, wallet_change: change };
        }),
        entryCount,
      ),
      activity: listOf(
        activity.map(a => {
          const actor = a.actorId ? actorOf.get(a.actorId) : undefined;
          return {
            date: a.createdAt.toISOString(),
            action: a.action,
            target: a.targetType,
            actor: actor ? `${actor.name} (${actor.realm === 'admin' ? 'BitoCard' : actor.email})` : a.actorId ? 'Unknown' : 'System',
          };
        }),
        activityCount,
      ),
    };
  }
}

export type ResellerReport = Awaited<ReturnType<ResellerReportService['build']>>;
