import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { LedgerMode } from '../generated/prisma/client.js';

const day = 24 * 3600 * 1000;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);

type Tone = 'red' | 'amber' | 'blue';
/** Something waiting on BitoCard's team, with where to deal with it. */
export type AttentionItem = { key: string; label: string; count: number; href: string; tone: Tone };

/**
 * The admin home's at-a-glance view: a count of everything waiting on the team, and the state of every area (people
 * and where they are, stores, orders, money in and out, risk, support, identity checks, the catalogue, trades, promotions,
 * developers, and every block and blacklist), each with the admin page to see more. Counts only: never personal details,
 * suppliers' costs or money totals across currencies (the overview has those).
 */
@Injectable()
export class AdminGlanceService {
  constructor(private readonly prisma: PrismaService) {}

  async glance(input: { days: number; mode: LedgerMode }, now = new Date()) {
    const { days, mode } = input;
    const from = new Date(now.getTime() - days * day);
    const previousFrom = new Date(from.getTime() - days * day);
    const inPeriod = { gte: from, lte: now };
    const p = this.prisma;
    const resellerWhere = { platform: 'bitocard' as const, house: false };

    const [attention, people, stores, orders, money, risk, support, identity, catalogue, trades, engagement, developers, blocks] = await Promise.all([
      this.attention(mode),
      this.people(from, previousFrom, now, days),
      Promise.all([
        p.store.count({ where: { platform: 'bitocard', status: 'published', reseller: resellerWhere } }),
        p.store.count({ where: { platform: 'bitocard', status: 'draft', reseller: resellerWhere } }),
        p.store.count({ where: { platform: 'bitocard', status: 'suspended' } }),
        p.store.count({ where: { platform: 'bitocard', createdAt: inPeriod, reseller: resellerWhere } }),
        p.storeDomain.count({ where: { status: 'active' } }),
        p.storeDomain.count({ where: { status: { in: ['pending', 'purchasing'] } } }),
        p.storeDomain.count({ where: { status: { in: ['failed', 'expired'] } } }),
        p.store.count({ where: { platform: 'bitocard', hostStatus: 'failed' } }),
      ]).then(([published, draft, suspended, created, domainsActive, domainsPending, domainsFailed, addressesFailed]) => ({
        published,
        draft,
        suspended,
        created,
        domains: { active: domainsActive, pending: domainsPending, failed: domainsFailed },
        addresses_failed: addressesFailed,
      })),
      this.orders(mode, from, now),
      Promise.all([
        p.payment.groupBy({ by: ['purpose', 'status'], where: { mode, createdAt: inPeriod }, _count: { _all: true } }),
        p.payout.groupBy({ by: ['status'], where: { mode, OR: [{ status: { in: ['pending', 'processing'] } }, { createdAt: inPeriod }] }, _count: { _all: true } }),
        p.customerPayout.groupBy({ by: ['status'], where: { mode, OR: [{ status: { in: ['pending', 'processing'] } }, { createdAt: inPeriod }] }, _count: { _all: true } }),
        p.manualTopUp.count({ where: { mode, status: 'completed', createdAt: inPeriod } }),
        p.reservedAccountRequest.count({ where: { mode, status: 'active' } }),
        p.invoice.groupBy({ by: ['status'], where: { status: { in: ['closed', 'overdue'] } }, _count: { _all: true } }),
      ]).then(([payments, payouts, customerPayouts, manualTopUps, accountNumbers, invoices]) => {
        const payment = (purpose: string) => {
          const rows = payments.filter(row => row.purpose === purpose);
          const of = (status: string) => rows.find(row => row.status === status)?._count._all ?? 0;
          return { succeeded: of('succeeded'), pending: of('pending'), failed: of('failed') };
        };
        const statuses = (rows: Array<{ status: string; _count: { _all: number } }>) => Object.fromEntries(['pending', 'processing', 'paid', 'failed'].map(status => [status, rows.find(row => row.status === status)?._count._all ?? 0]));
        return {
          reseller_top_ups: payment('wallet_top_up'),
          customer_top_ups: payment('customer_top_up'),
          checkouts_paid: payment('checkout'),
          bank_transfers: payment('reserved_account_deposit'),
          manual_top_ups: manualTopUps,
          account_numbers: accountNumbers,
          payouts: statuses(payouts),
          customer_payouts: statuses(customerPayouts),
          invoices_unpaid: invoices.find(row => row.status === 'closed')?._count._all ?? 0,
          invoices_overdue: invoices.find(row => row.status === 'overdue')?._count._all ?? 0,
        };
      }),
      Promise.all([
        p.chargeback.count({ where: { mode, status: 'open' } }),
        p.chargeback.count({ where: { mode, status: 'lost', resolvedAt: inPeriod } }),
        p.chargeback.count({ where: { mode, openedAt: inPeriod } }),
        p.dispute.groupBy({ by: ['status'], where: { mode, status: { not: 'resolved' } }, _count: { _all: true } }),
        p.dispute.count({ where: { mode, createdAt: inPeriod } }),
      ]).then(([chargebacksOpen, chargebacksLost, chargebacksNew, disputes, disputesNew]) => ({
        chargebacks: { open: chargebacksOpen, lost: chargebacksLost, new: chargebacksNew },
        disputes: {
          with_resellers: disputes.find(row => row.status === 'open')?._count._all ?? 0,
          with_bitocard: disputes.filter(row => row.status === 'escalated' || row.status === 'contested').reduce((sum, row) => sum + row._count._all, 0),
          new: disputesNew,
        },
      })),
      Promise.all([
        p.supportTicket.groupBy({ by: ['queue', 'status'], where: { mode, status: { not: 'resolved' } }, _count: { _all: true } }),
        p.supportTicket.count({ where: { mode, createdAt: inPeriod } }),
        p.supportTicket.count({ where: { mode, status: 'resolved', resolvedAt: inPeriod } }),
        p.supportConversation.groupBy({ by: ['queue', 'status'], where: { mode, status: { not: 'closed' } }, _count: { _all: true } }),
        p.supportConversation.count({ where: { mode, createdAt: inPeriod } }),
        p.supportBot.count({ where: { status: 'active' } }),
      ]).then(([tickets, ticketsNew, ticketsResolved, chats, chatsNew, bots]) => {
        const sum = (rows: Array<{ queue: string; status: string; _count: { _all: number } }>, where: (row: { queue: string; status: string }) => boolean) =>
          rows.filter(where).reduce((total, row) => total + row._count._all, 0);
        return {
          tickets: {
            bitocard_open: sum(tickets, row => row.queue === 'bitocard' && row.status === 'open'),
            bitocard_pending: sum(tickets, row => row.queue === 'bitocard' && row.status === 'pending'),
            resellers_open: sum(tickets, row => row.queue === 'reseller'),
            new: ticketsNew,
            resolved: ticketsResolved,
          },
          chats: {
            waiting: sum(chats, row => row.queue === 'bitocard' && row.status === 'waiting'),
            with_staff: sum(chats, row => row.queue === 'bitocard' && row.status === 'with_staff'),
            with_assistant: sum(chats, row => row.status === 'bot'),
            stores_open: sum(chats, row => row.queue !== 'bitocard'),
            new: chatsNew,
          },
          assistants_active: bots,
        };
      }),
      Promise.all([
        p.identityVerification.groupBy({ by: ['status'], where: { mode, OR: [{ status: { in: ['in_progress', 'in_review'] } }, { decidedAt: inPeriod }] }, _count: { _all: true } }),
        p.kycCase.groupBy({ by: ['status'], where: { mode, OR: [{ status: 'submitted' }, { decidedAt: inPeriod }] }, _count: { _all: true } }),
      ]).then(([checks, cases]) => {
        const of = (rows: Array<{ status: string; _count: { _all: number } }>, status: string) => rows.find(row => row.status === status)?._count._all ?? 0;
        return {
          in_progress: of(checks, 'in_progress'),
          in_review: of(checks, 'in_review'),
          approved: of(checks, 'approved'),
          declined: of(checks, 'declined'),
          verify_to_review: of(cases, 'submitted'),
        };
      }),
      Promise.all([
        p.product.count({ where: { active: true } }),
        p.product.count({ where: { active: true, listed: true } }),
        p.supplier.count({ where: { enabled: true } }),
        p.supplier.count(),
        p.stockCode.count({ where: { status: 'available' } }),
        p.stockCode.count({ where: { status: 'sold', soldAt: inPeriod } }),
        p.supplierWebhook.count({ where: { status: { in: ['unmatched', 'failed'] } } }),
      ]).then(([products, listed, suppliersOn, suppliers, stockLeft, stockSold, notices]) => ({
        products,
        listed,
        suppliers_enabled: suppliersOn,
        suppliers,
        stock_available: stockLeft,
        stock_sold: stockSold,
        supplier_notices_failed: notices,
      })),
      Promise.all([
        p.airtimeSale.count({ where: { mode, status: 'sent' } }),
        p.airtimePurchase.count({ where: { mode, status: { in: ['paid', 'delivering'] } } }),
        p.airtimeSale.count({ where: { mode, createdAt: inPeriod } }),
        p.giftCardSale.count({ where: { mode, status: { in: ['submitting', 'pending'] } } }),
        p.giftCardSale.count({ where: { mode, createdAt: inPeriod } }),
        p.bankDeposit.count({ where: { mode, status: 'sent' } }),
        p.bankDeposit.count({ where: { mode, createdAt: inPeriod } }),
        p.vpnSubscription.count({ where: { mode, status: 'active' } }),
      ]).then(([airtimeToCheck, airtimeToSend, airtimeNew, cardsPending, cardsNew, depositsToCheck, depositsNew, vpnActive]) => ({
        airtime: { sales_to_check: airtimeToCheck, purchases_to_send: airtimeToSend, new: airtimeNew },
        gift_card_sales: { pending: cardsPending, new: cardsNew },
        bank_deposits: { to_check: depositsToCheck, new: depositsNew },
        vpn_active: vpnActive,
      })),
      Promise.all([
        p.gift.count({ where: { mode, createdAt: inPeriod } }),
        p.gift.count({ where: { mode, status: 'open' } }),
        p.spin.count({ where: { mode, createdAt: inPeriod } }),
        p.promotionGrant.groupBy({ by: ['kind'], where: { mode, createdAt: inPeriod }, _count: { _all: true } }),
      ]).then(([gifts, giftsOpen, spins, grants]) => ({
        gifts_sent: gifts,
        gifts_open: giftsOpen,
        spins,
        promotions: Object.fromEntries(grants.map(row => [row.kind, row._count._all])),
      })),
      Promise.all([
        p.apiKey.count({ where: { revokedAt: null, mode: mode === 'live' ? 'live' : 'test' } }),
        p.webhookEndpoint.count({ where: { mode, status: 'enabled' } }),
        p.webhookEndpoint.count({ where: { mode, status: 'disabled' } }),
        p.resellerConnection.groupBy({ by: ['status'], where: { mode }, _count: { _all: true } }),
      ]).then(([keys, endpoints, endpointsDisabled, connections]) => ({
        api_keys: keys,
        webhook_endpoints: endpoints,
        webhook_endpoints_disabled: endpointsDisabled,
        connections: Object.fromEntries(['active', 'pending_review', 'suspended', 'rejected'].map(status => [status, connections.find(row => row.status === status)?._count._all ?? 0])),
      })),
      this.blocks(),
    ]);

    return {
      object: 'admin_glance' as const,
      mode,
      days,
      generated_at: now.toISOString(),
      attention,
      ...people,
      stores,
      orders,
      money,
      risk,
      support,
      identity,
      catalogue,
      trades,
      engagement,
      developers,
      blocks,
    };
  }

  /** Everything waiting on the team, most urgent first; the admin app shows those above zero. */
  private async attention(mode: LedgerMode): Promise<AttentionItem[]> {
    const p = this.prisma;
    const [review, verifications, verify, disputes, chargebacks, tickets, chats, deposits, airtimeSales, airtimePurchases, connections, notices, accounts, kept, refunds, refusedNumbers] = await Promise.all([
      p.order.count({ where: { mode, needsReview: true } }),
      p.identityVerification.count({ where: { mode, status: 'in_review' } }),
      p.kycCase.count({ where: { mode, status: 'submitted', OR: [{ reviewer: 'bitocard' }, { reviewer: null }] } }),
      p.dispute.count({ where: { mode, status: { in: ['escalated', 'contested'] } } }),
      p.chargeback.count({ where: { mode, status: 'open' } }),
      p.supportTicket.count({ where: { mode, queue: 'bitocard', status: 'open' } }),
      p.supportConversation.count({ where: { mode, queue: 'bitocard', status: 'waiting' } }),
      p.bankDeposit.count({ where: { mode, status: 'sent' } }),
      p.airtimeSale.count({ where: { mode, status: 'sent' } }),
      p.airtimePurchase.count({ where: { mode, status: 'paid' } }),
      p.resellerConnection.count({ where: { mode, status: 'pending_review' } }),
      p.supplierWebhook.count({ where: { status: { in: ['unmatched', 'failed'] } } }),
      p.emailDomainClosure.count({ where: { closedAt: null, clearedAt: null, sparedAt: null, keptReason: null } }),
      p.emailDomainClosure.count({ where: { closedAt: null, clearedAt: null, sparedAt: null, keptReason: { not: null } } }),
      p.checkout.count({ where: { mode, status: 'refund_pending' } }),
      p.recipientFlag.groupBy({ by: ['phone'], where: { lastAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) } } }).then(rows => rows.length),
    ]);
    const items: AttentionItem[] = [
      { key: 'orders_review', label: 'orders need review', count: review, href: '/orders/review', tone: 'red' },
      { key: 'fraud_numbers', label: 'numbers refused today: one number, many accounts', count: refusedNumbers, href: '/settings/fraud', tone: 'red' },
      { key: 'chargebacks', label: 'chargebacks open', count: chargebacks, href: '/orders/chargebacks', tone: 'red' },
      { key: 'disputes', label: 'disputes for BitoCard to decide', count: disputes, href: '/orders/disputes', tone: 'red' },
      { key: 'refunds', label: 'refunds on their way', count: refunds, href: '/orders', tone: 'amber' },
      { key: 'bank_deposits', label: 'bank deposits to check', count: deposits, href: '/orders/bank-deposits', tone: 'amber' },
      { key: 'airtime_sales', label: 'airtime sales to check', count: airtimeSales, href: '/orders/airtime', tone: 'amber' },
      { key: 'airtime_purchases', label: 'airtime purchases to send', count: airtimePurchases, href: '/orders/airtime', tone: 'amber' },
      { key: 'verifications', label: 'identity checks to decide', count: verifications, href: '/verifications', tone: 'amber' },
      { key: 'verify_cases', label: 'BitoCard Verify cases to review', count: verify, href: '/verifications/verify', tone: 'amber' },
      { key: 'tickets', label: 'tickets waiting for BitoCard', count: tickets, href: '/support', tone: 'blue' },
      { key: 'chats', label: 'chats waiting for a person', count: chats, href: '/support/chats', tone: 'blue' },
      { key: 'connections', label: 'own integrations to review', count: connections, href: '/resellers/connections', tone: 'blue' },
      { key: 'supplier_notices', label: 'supplier notifications failed', count: notices, href: '/orders/notifications', tone: 'amber' },
      { key: 'blocked_accounts', label: 'accounts on blocked email domains to be deleted', count: accounts, href: '/settings/email-domains', tone: 'amber' },
      { key: 'blocked_accounts_kept', label: 'accounts on blocked domains kept (money or open orders)', count: kept, href: '/settings/email-domains', tone: 'blue' },
    ];
    return items;
  }

  /** Customers and resellers: totals, sign-ups (daily), and where they are. */
  private async people(from: Date, previousFrom: Date, now: Date, days: number) {
    const p = this.prisma;
    const resellerWhere = { platform: 'bitocard' as const, house: false };
    const [customers, customersNew, customersPrevious, customersSuspended, customersDeleted, customersByCountry, customerDays, resellerStatus, resellersNew, resellersPrevious, resellersTest, resellersByCountry, resellerDays] = await Promise.all([
      p.customer.count({ where: { deletedAt: null } }),
      p.customer.count({ where: { createdAt: { gte: from, lte: now } } }),
      p.customer.count({ where: { createdAt: { gte: previousFrom, lt: from } } }),
      p.customer.count({ where: { deletedAt: null, status: 'disabled' } }),
      p.customer.count({ where: { deletedAt: { not: null } } }),
      p.customer.groupBy({ by: ['country'], where: { deletedAt: null }, _count: { _all: true } }),
      p.customer.findMany({ where: { createdAt: { gte: from, lte: now } }, select: { createdAt: true } }),
      p.reseller.groupBy({ by: ['status'], where: resellerWhere, _count: { _all: true } }),
      p.reseller.count({ where: { ...resellerWhere, createdAt: { gte: from, lte: now } } }),
      p.reseller.count({ where: { ...resellerWhere, createdAt: { gte: previousFrom, lt: from } } }),
      p.reseller.count({ where: { ...resellerWhere, testAccountAt: { not: null } } }),
      p.reseller.groupBy({ by: ['country', 'status'], where: resellerWhere, _count: { _all: true } }),
      p.reseller.findMany({ where: { ...resellerWhere, createdAt: { gte: from, lte: now } }, select: { createdAt: true } }),
    ]);
    const dates = Array.from({ length: days }, (_, index) => dateKey(new Date(from.getTime() + (index + 1) * day)));
    const perDay = (rows: Array<{ createdAt: Date }>) => {
      const counts = new Map<string, number>();
      for (const row of rows) counts.set(dateKey(row.createdAt), (counts.get(dateKey(row.createdAt)) ?? 0) + 1);
      return counts;
    };
    const customerCounts = perDay(customerDays);
    const resellerCounts = perDay(resellerDays);
    const status = (name: string) => resellerStatus.find(row => row.status === name)?._count._all ?? 0;

    // Where people are: customers and resellers per country, most first.
    const countries = new Map<string, { country: string; customers: number; resellers: number; active_resellers: number }>();
    const at = (country: string) => countries.get(country) ?? { country, customers: 0, resellers: 0, active_resellers: 0 };
    for (const row of customersByCountry) {
      if (!row.country) continue;
      const entry = at(row.country);
      entry.customers += row._count._all;
      countries.set(row.country, entry);
    }
    for (const row of resellersByCountry) {
      if (!row.country) continue;
      const entry = at(row.country);
      entry.resellers += row._count._all;
      if (row.status === 'active') entry.active_resellers += row._count._all;
      countries.set(row.country, entry);
    }
    return {
      customers: {
        total: customers,
        new: customersNew,
        previous_new: customersPrevious,
        suspended: customersSuspended,
        deleted: customersDeleted,
        no_country: customersByCountry.find(row => !row.country)?._count._all ?? 0,
      },
      resellers: {
        total: status('active') + status('pending') + status('suspended'),
        active: status('active'),
        pending: status('pending'),
        suspended: status('suspended'),
        test_accounts: resellersTest,
        new: resellersNew,
        previous_new: resellersPrevious,
      },
      signups: dates.map(date => ({ date, customers: customerCounts.get(date) ?? 0, resellers: resellerCounts.get(date) ?? 0 })),
      countries: [...countries.values()].sort((a, b) => b.customers + b.resellers - (a.customers + a.resellers) || a.country.localeCompare(b.country)),
    };
  }

  /** Orders in the period by status and category, the most ordered products and the busiest resellers. */
  private async orders(mode: LedgerMode, from: Date, now: Date) {
    const p = this.prisma;
    const where = { mode, createdAt: { gte: from, lte: now } };
    const [byStatus, processing, needsReview, byProduct, byReseller, checkouts] = await Promise.all([
      p.order.groupBy({ by: ['status'], where, _count: { _all: true } }),
      p.order.count({ where: { mode, status: 'processing' } }),
      p.order.count({ where: { mode, needsReview: true } }),
      p.order.groupBy({ by: ['productId'], where, _count: { _all: true } }),
      p.order.groupBy({ by: ['resellerId'], where, _count: { _all: true }, orderBy: { _count: { resellerId: 'desc' } }, take: 5 }),
      p.checkout.groupBy({ by: ['status'], where, _count: { _all: true } }),
    ]);
    const products = await p.product.findMany({ where: { id: { in: byProduct.map(row => row.productId) } }, select: { id: true, key: true, name: true, category: true } });
    const productById = new Map(products.map(product => [product.id, product]));
    const categories = new Map<string, number>();
    for (const row of byProduct) {
      const category = productById.get(row.productId)?.category ?? 'other';
      categories.set(category, (categories.get(category) ?? 0) + row._count._all);
    }
    const resellers = await p.reseller.findMany({ where: { id: { in: byReseller.map(row => row.resellerId) } }, select: { id: true, name: true, house: true, country: true } });
    const status = (name: string) => byStatus.find(row => row.status === name)?._count._all ?? 0;
    return {
      total: byStatus.reduce((sum, row) => sum + row._count._all, 0),
      completed: status('completed'),
      failed: status('failed'),
      refunded: status('refunded'),
      processing_now: processing,
      needs_review: needsReview,
      by_category: [...categories.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
      top_products: [...byProduct]
        .sort((a, b) => b._count._all - a._count._all)
        .slice(0, 5)
        .map(row => ({ id: row.productId, key: productById.get(row.productId)?.key ?? null, name: productById.get(row.productId)?.name ?? 'Unknown product', count: row._count._all })),
      top_resellers: byReseller.map(row => {
        const reseller = resellers.find(item => item.id === row.resellerId);
        return { id: row.resellerId, name: reseller?.house ? `BitoCard (${reseller.country ?? 'house'})` : (reseller?.name ?? 'Unknown'), house: reseller?.house ?? false, count: row._count._all };
      }),
      checkouts: Object.fromEntries(['awaiting_payment', 'paid', 'completed', 'failed', 'refund_pending', 'refunded'].map(name => [name, checkouts.find(row => row.status === name)?._count._all ?? 0])),
    };
  }

  /** Every block and blacklist: throwaway email domains and the accounts on them, and what is suspended. */
  private async blocks() {
    const p = this.prisma;
    const [domains, blocked, popular, popularBlocked, added, recent, waiting, kept, closed, resellers, customers, storeDomains, connections, bots, numbers, bots24h] = await Promise.all([
      p.emailDomain.count(),
      p.emailDomain.count({ where: { blocked: true } }),
      p.emailDomain.count({ where: { popular: true } }),
      p.emailDomain.count({ where: { popular: true, blocked: true } }),
      p.emailDomain.count({ where: { source: 'admin' } }),
      p.emailDomain.findMany({ where: { blocked: true }, orderBy: [{ blockedAt: 'desc' }, { domain: 'asc' }], take: 6, select: { domain: true, blockedAt: true, popular: true, source: true } }),
      p.emailDomainClosure.count({ where: { closedAt: null, clearedAt: null, sparedAt: null, keptReason: null } }),
      p.emailDomainClosure.count({ where: { closedAt: null, clearedAt: null, sparedAt: null, keptReason: { not: null } } }),
      p.emailDomainClosure.count({ where: { closedAt: { not: null } } }),
      p.reseller.count({ where: { platform: 'bitocard', house: false, status: 'suspended' } }),
      p.customer.count({ where: { deletedAt: null, status: 'disabled' } }),
      p.storeDomain.count({ where: { status: 'suspended' } }),
      p.resellerConnection.count({ where: { status: 'suspended' } }),
      p.supportBot.count({ where: { status: 'suspended' } }),
      p.blockedRecipient.count(),
      p.humanCheckEvent.groupBy({ by: ['kind'], where: { createdAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) }, kind: { in: ['missing', 'invalid', 'locked'] } }, _count: { _all: true } }),
    ]);
    return {
      email_domains: {
        total: domains,
        blocked,
        allowed: domains - blocked,
        popular,
        popular_blocked: popularBlocked,
        added_by_admins: added,
        recently_blocked: recent.map(row => ({ domain: row.domain, blocked_at: row.blockedAt?.toISOString() ?? null, popular: row.popular, source: row.source })),
      },
      blocked_accounts: { waiting: waiting, kept, deleted: closed },
      suspended: { resellers, customers, store_domains: storeDomains, connections, assistants: bots },
      blocked_numbers: numbers,
      /** Sign-ins and sign-ups refused by the human check, and puzzles failed three times, in the last 24 hours. */
      bot_checks_failed_today: bots24h.reduce((sum, row) => sum + row._count._all, 0),
    };
  }
}
