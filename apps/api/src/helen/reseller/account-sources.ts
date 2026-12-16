import type { PrismaService } from '../../database/prisma.service.js';
import { explainRequest } from '../../developers/request-hints.js';
import { redact } from '../../support/redact.js';
import { ticketReference } from '../../support/tickets.service.js';
import { chunkLines, cleanRefs } from '../chunk.js';

/**
 * What Helen reads about one reseller account in SHQ. Every source writes only what the reseller already sees in SHQ
 * or through the API: never the supplier an order went to, its cost or reference, BitoCard's margins, admin notes, a
 * reseller's own ticket's BitoCard-only notes, other accounts, or a delivered code. Text then passes through the
 * supplier guard (`scrub.ts`) before it is stored.
 */
export type AccountDoc = { sourceId: string; mode: string | null; title: string; link: string | null; parts: string[]; refs: string[]; updatedAt: Date | null };

export type AccountSource = {
  kind: string;
  label: string;
  /** Wallet money (payouts, top-ups, chargebacks, invoices): only for the roles that read the wallet. */
  money?: boolean;
  /**
   * `cursor`: rows changed since the last sync (by `updatedAt`, else `createdAt`), oldest first. `latest`: the newest
   * rows read again on every sync (records that change without an `updatedAt`, or that are few).
   */
  sync: 'cursor' | 'latest';
  load(prisma: PrismaService, resellerId: string, since: Date | null, limit: number): Promise<AccountDoc[]>;
};

const zeroDecimal = new Set(['JPY', 'KRW', 'UGX', 'RWF', 'XOF', 'XAF', 'VND', 'CLP', 'ISK']);
export const money = (minor: bigint | number | null | undefined, currency: string) => {
  if (minor === null || minor === undefined) return '—';
  const digits = zeroDecimal.has(currency) ? 0 : 2;
  const value = Number(minor) / 10 ** digits;
  return `${currency} ${value.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const at = (date: Date | null | undefined) => (date ? `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '—');
/** How payers know each gateway (never pawaPay's own name, which is also a supplier's). */
const methodLabels: Record<string, string> = { stripe: 'card (Stripe)', flutterwave: 'Flutterwave (card, bank or mobile money)', monnify: 'Monnify (bank transfer or card)', paystack: 'Paystack (card, bank or USSD)', paypal: 'PayPal', pawapay: 'mobile money', sandbox: 'the sandbox' };
const modeLabel = (mode: string) => (mode === 'test' ? 'sandbox' : 'live');
const doc = (input: { id: string; mode: string | null; title: string; link: string | null; header: string[]; body: string[]; refs: Array<string | number | null | undefined>; updatedAt: Date | null }): AccountDoc => ({
  sourceId: input.id,
  mode: input.mode,
  title: input.title,
  link: input.link,
  parts: chunkLines([input.title, ...input.header], input.body.map(line => redact(line))),
  refs: cleanRefs([input.id, ...input.refs]),
  updatedAt: input.updatedAt,
});

const changedSince = (since: Date | null, field: 'updatedAt' | 'createdAt' = 'updatedAt') => (since ? { [field]: { gt: since } } : {});

export const accountSources: AccountSource[] = [
  {
    kind: 'order',
    label: 'Orders (API and store), with their steps and why one failed',
    sync: 'cursor',
    async load(prisma, resellerId, since, limit) {
      const rows = await prisma.order.findMany({
        where: { resellerId, ...changedSince(since) },
        orderBy: { updatedAt: 'asc' },
        take: limit,
        include: { product: { select: { name: true, key: true, category: true } }, store: { select: { name: true } }, attempts: { select: { action: true, outcome: true, createdAt: true }, orderBy: { createdAt: 'asc' } } },
      });
      return rows.map(order =>
        doc({
          id: order.id,
          mode: order.mode,
          title: `Order ${order.id} (${modeLabel(order.mode)}): ${order.product.name}, ${order.status}`,
          link: `/orders/${order.id}`,
          header: [`Product ${order.product.name} (${order.product.key}, ${order.product.category}), quantity ${order.quantity}. Placed ${at(order.createdAt)}${order.completedAt ? `, ended ${at(order.completedAt)}` : ''}.`],
          body: [
            `Status: ${order.status}${order.status === 'processing' ? ' (on its way: unclear is not failed, BitoCard keeps checking; it is never charged twice)' : ''}.`,
            order.failureReason ? `Why it failed: ${order.failureReason}.` : '',
            `Face value ${money(order.faceValueMinor, order.faceCurrency)} each. The reseller paid BitoCard ${money(order.wholesaleMinor, order.currency)} plus tax ${money(order.taxMinor, order.currency)}; customer price ${money(order.priceMinor, order.currency)}; the reseller's profit ${money(order.resellerProfitMinor, order.currency)}.`,
            order.source === 'own' ? 'Fulfilled through the reseller’s own connected supplier account.' : '',
            order.customerReference ? `Customer reference: ${order.customerReference}.` : '',
            order.store ? `Sold through the store ${order.store.name}.` : 'Placed through the API.',
            order.simulate ? `Sandbox simulation asked: ${order.simulate}.` : '',
            order.attempts.length ? `Steps: ${order.attempts.map(step => `${step.action} ${step.outcome} at ${at(step.createdAt)}`).join('; ')}.` : '',
          ],
          refs: [order.customerReference, order.quoteId, order.receiptNumber],
          updatedAt: order.updatedAt,
        }),
      );
    },
  },
  {
    kind: 'api_request',
    label: 'Sandbox API calls (Developers › API logs; live calls are never recorded)',
    sync: 'cursor',
    async load(prisma, resellerId, since, limit) {
      const rows = await prisma.apiRequestLog.findMany({ where: { resellerId, ...changedSince(since, 'createdAt') }, orderBy: { createdAt: 'asc' }, take: limit });
      return rows.map(log => {
        const hint = explainRequest(log);
        return doc({
          id: log.id,
          mode: log.mode,
          title: `API call ${log.method} ${log.path}: ${log.status}${log.errorCode ? ` ${log.errorCode}` : ''} (${modeLabel(log.mode)}, ${at(log.createdAt)})`,
          link: `/developers/logs/${log.id}`,
          header: [`Request id ${log.requestId}; ${log.durationMs} ms; ${log.via === 'docs_token' ? 'from the docs’ Try it' : 'with an API key'}${log.replayed ? '; answered again from its Idempotency-Key' : ''}.`],
          body: [
            log.errorCode ? `Error: ${log.errorType ?? 'error'} ${log.errorCode}${log.errorParam ? ` (param ${log.errorParam})` : ''}: ${log.errorMessage ?? ''}` : 'It succeeded.',
            log.status >= 400 ? `Why: ${hint.cause} Fix: ${hint.fix} Retry: ${hint.retry}.` : '',
            log.objectId ? `About ${log.objectType ?? 'object'} ${log.objectId}.` : '',
            log.idempotencyKey ? `Idempotency-Key ${log.idempotencyKey}.` : '',
          ],
          refs: [log.requestId, log.idempotencyKey, log.objectId],
          updatedAt: log.createdAt,
        });
      });
    },
  },
  {
    kind: 'webhook_endpoint',
    label: 'Webhook endpoints and their failing deliveries',
    sync: 'latest',
    async load(prisma, resellerId, _since, limit) {
      const rows = await prisma.webhookEndpoint.findMany({
        where: { resellerId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { store: { select: { name: true } }, deliveries: { where: { status: { not: 'succeeded' } }, orderBy: { createdAt: 'desc' }, take: 8, include: { event: { select: { type: true, id: true } } } } },
      });
      return rows.map(endpoint =>
        doc({
          id: endpoint.id,
          mode: endpoint.mode,
          title: `Webhook endpoint ${endpoint.url} (${modeLabel(endpoint.mode)}, ${endpoint.status})`,
          link: `/developers/webhooks/${endpoint.id}`,
          header: [`Store ${endpoint.store.name}; events ${endpoint.events.length ? endpoint.events.join(', ') : 'all'}.`],
          body: [
            endpoint.disabledReason ? `Disabled (${endpoint.disabledReason}) at ${at(endpoint.disabledAt)}.` : '',
            endpoint.failingSince ? `Failing since ${at(endpoint.failingSince)}: after 3 days of failures it is switched off. Any 2xx within 10 seconds is success; signatures are HMAC-SHA256 of "t.body".` : 'Not failing.',
            ...endpoint.deliveries.map(delivery => `Delivery of ${delivery.event.type} (event ${delivery.event.id}): ${delivery.status}, ${delivery.attempts} attempts, last answer ${delivery.lastResponseStatus ?? 'none'}${delivery.lastError ? ` (${delivery.lastError.slice(0, 200)})` : ''} at ${at(delivery.lastAttemptAt)}.`),
          ],
          refs: [endpoint.url],
          updatedAt: endpoint.disabledAt ?? endpoint.failingSince ?? endpoint.createdAt,
        }),
      );
    },
  },
  {
    kind: 'api_key',
    label: 'API keys (names and prefixes, never the secret)',
    sync: 'latest',
    async load(prisma, resellerId, _since, limit) {
      const rows = await prisma.apiKey.findMany({ where: { resellerId }, orderBy: { createdAt: 'desc' }, take: limit, include: { store: { select: { name: true } } } });
      return rows.map(key =>
        doc({
          id: key.id,
          mode: key.mode,
          title: `API key ${key.name} (${key.prefix}…, ${modeLabel(key.mode)})`,
          link: '/developers/keys',
          header: [`Store ${key.store.name}.`],
          body: [`Scopes: ${key.scopes.join(', ') || 'none'}.`, `Created ${at(key.createdAt)}; last used ${at(key.lastUsedAt)}${key.revokedAt ? `; revoked ${at(key.revokedAt)}` : ''}${key.expiresAt ? `; expires ${at(key.expiresAt)}` : ''}.`],
          refs: [key.prefix],
          updatedAt: key.revokedAt ?? key.lastUsedAt ?? key.createdAt,
        }),
      );
    },
  },
  {
    kind: 'store',
    label: 'Stores and their domains',
    sync: 'latest',
    async load(prisma, resellerId, _since, limit) {
      const rows = await prisma.store.findMany({ where: { resellerId }, orderBy: { createdAt: 'asc' }, take: limit, include: { domains: { select: { name: true, status: true, primary: true, verified: true, misconfigured: true, lastError: true, expiresAt: true, autoRenew: true } } } });
      return rows.map(store =>
        doc({
          id: store.id,
          mode: null,
          title: `Store ${store.name} (${store.subdomain}.bitocard.com, ${store.status})`,
          link: `/store/${store.id}`,
          header: [`Template ${store.template}, design ${store.variant}, colours ${store.theme}.`],
          body: [
            `Customer checkout: ${store.checkoutMode === 'live' ? 'live' : 'sandbox (test payments only)'}. Home page ${store.homePublishedAt ? `published ${at(store.homePublishedAt)}` : 'not published (shoppers see the design’s starting page)'}.`,
            `Address set up: ${store.hostStatus}${store.hostError ? ` (${store.hostError})` : ''}.`,
            ...store.domains.map(domain => `Domain ${domain.name}: ${domain.status}${domain.primary ? ', main address' : ''}${domain.verified ? '' : ', not verified'}${domain.misconfigured ? ', DNS records not set right' : ''}${domain.lastError ? ` (${domain.lastError})` : ''}${domain.expiresAt ? `, expires ${at(domain.expiresAt)}${domain.autoRenew ? ' (renews from the wallet)' : ''}` : ''}.`),
          ],
          refs: [store.subdomain, ...store.domains.map(domain => domain.name)],
          updatedAt: store.updatedAt,
        }),
      );
    },
  },
  {
    kind: 'dispute',
    label: 'Disputes and chargeback disputes (D-000123)',
    sync: 'cursor',
    async load(prisma, resellerId, since, limit) {
      const rows = await prisma.dispute.findMany({ where: { resellerId, ...changedSince(since) }, orderBy: { updatedAt: 'asc' }, take: limit, include: { messages: { orderBy: { createdAt: 'asc' }, take: 40 } } });
      return rows.map(dispute => {
        const reference = `D-${String(dispute.number).padStart(6, '0')}`;
        return doc({
          id: dispute.id,
          mode: dispute.mode,
          title: `Dispute ${reference} (${modeLabel(dispute.mode)}): ${dispute.subject}, ${dispute.status}`,
          link: `/disputes/${dispute.id}`,
          header: [`Kind ${dispute.kind}, topic ${dispute.topic}; opened ${at(dispute.createdAt)}${dispute.orderId ? `; order ${dispute.orderId}` : ''}.`],
          body: [
            dispute.status === 'escalated' ? 'With BitoCard to decide.' : dispute.status === 'open' ? 'Waiting for the reseller: answer the customer, resolve it, or escalate it to BitoCard with a recommendation.' : '',
            dispute.outcome ? `Outcome: ${dispute.outcome}${dispute.outcomeAmountMinor !== null ? ` ${money(dispute.outcomeAmountMinor, dispute.currency)}` : ''}${dispute.outcomeNote ? ` (${dispute.outcomeNote})` : ''}.` : '',
            ...dispute.messages.map(message => `${message.authorName ?? message.author} (${message.author}${message.visibility === 'all' ? '' : ', notes for the store and BitoCard'}, ${at(message.createdAt)}): ${message.body.slice(0, 1500)}`),
          ],
          refs: [reference, dispute.orderId, dispute.customerReference],
          updatedAt: dispute.updatedAt,
        });
      });
    },
  },
  {
    kind: 'ticket',
    label: 'Support tickets (T-000123): customers’ and the reseller’s own to BitoCard',
    sync: 'cursor',
    async load(prisma, resellerId, since, limit) {
      const rows = await prisma.supportTicket.findMany({ where: { resellerId, ...changedSince(since) }, orderBy: { updatedAt: 'asc' }, take: limit, include: { messages: { where: { draft: false, visibility: { not: 'bitocard' } }, orderBy: { createdAt: 'asc' }, take: 40 } } });
      return rows.map(ticket => {
        const reference = ticketReference(ticket.number);
        // Staff notes on the reseller's own question to BitoCard are BitoCard's alone.
        const messages = ticket.messages.filter(message => message.visibility === 'all' || ticket.requester === 'customer');
        return doc({
          id: ticket.id,
          mode: ticket.mode,
          title: `Ticket ${reference} (${modeLabel(ticket.mode)}): ${ticket.subject}, ${ticket.status}`,
          link: `/support/${ticket.id}`,
          header: [`From ${ticket.requester === 'customer' ? 'a customer' : 'the reseller to BitoCard'}; answered by ${ticket.queue === 'bitocard' ? 'BitoCard' : 'the store'}; category ${ticket.category}, priority ${ticket.priority}${ticket.orderId ? `; order ${ticket.orderId}` : ''}.`],
          body: messages.map(message => `${message.authorName ?? message.author} (${message.author}${message.visibility === 'all' ? '' : ', staff note'}, ${at(message.createdAt)}): ${message.body.slice(0, 1500)}`),
          refs: [reference, ticket.orderId, ticket.customerReference],
          updatedAt: ticket.updatedAt,
        });
      });
    },
  },
  {
    kind: 'payout',
    label: 'Withdrawals to the reseller’s bank or mobile money',
    money: true,
    sync: 'latest',
    async load(prisma, resellerId, _since, limit) {
      const rows = await prisma.payout.findMany({ where: { resellerId }, orderBy: { createdAt: 'desc' }, take: limit, include: { bankAccount: { select: { bankName: true, accountNumberLast4: true, kind: true } } } });
      return rows.map(payout =>
        doc({
          id: payout.id,
          mode: payout.mode,
          title: `Payout ${payout.reference} (${modeLabel(payout.mode)}): ${money(payout.amountMinor, payout.currency)}, ${payout.status}`,
          link: '/wallet/payouts',
          header: [`Requested ${at(payout.createdAt)}${payout.completedAt ? `, ended ${at(payout.completedAt)}` : ''}; to ${payout.bankAccount.kind === 'tremendous' ? `a Tremendous reward at ${payout.bankAccount.accountNumberLast4}` : `${payout.bankAccount.kind === 'mobile_money' ? 'mobile money' : payout.bankAccount.bankName} ending ${payout.bankAccount.accountNumberLast4 ?? '????'}`}.`],
          body: [payout.feeMinor ? `Fee taken out: ${money(payout.feeMinor, payout.currency)}.` : '', payout.failureReason ? `Why it failed: ${payout.failureReason}. The money went back to the wallet.` : ''],
          refs: [payout.reference],
          updatedAt: payout.completedAt ?? payout.createdAt,
        }),
      );
    },
  },
  {
    kind: 'top_up',
    label: 'Wallet top-ups (payments into the reseller’s wallet)',
    money: true,
    sync: 'latest',
    async load(prisma, resellerId, _since, limit) {
      const rows = await prisma.payment.findMany({ where: { resellerId, purpose: 'wallet_top_up' }, orderBy: { createdAt: 'desc' }, take: limit });
      return rows.map(payment =>
        doc({
          id: payment.id,
          mode: payment.mode,
          title: `Top-up ${payment.reference} (${modeLabel(payment.mode)}): ${money(payment.amountMinor, payment.currency)}, ${payment.status}`,
          link: '/wallet/top-ups',
          header: [`Started ${at(payment.createdAt)}${payment.completedAt ? `, ended ${at(payment.completedAt)}` : ''}; through ${methodLabels[payment.provider] ?? 'a payment method'}.`],
          body: [
            payment.heldUntil && !payment.releasedAt ? `On hold until ${at(payment.heldUntil)} (US dollar top-ups are held before they can be spent).` : '',
            payment.failureReason ? `Why it failed: ${payment.failureReason}.` : '',
            payment.unmatchedReason ? `Money that could not be credited (${payment.unmatchedReason}); it is refunded through the same gateway.` : '',
          ],
          refs: [payment.reference],
          updatedAt: payment.completedAt ?? payment.createdAt,
        }),
      );
    },
  },
  {
    kind: 'chargeback',
    label: 'Chargebacks on payments into BitoCard',
    money: true,
    sync: 'cursor',
    async load(prisma, resellerId, since, limit) {
      const rows = await prisma.chargeback.findMany({ where: { resellerId, ...changedSince(since) }, orderBy: { updatedAt: 'asc' }, take: limit });
      return rows.map(chargeback =>
        doc({
          id: chargeback.id,
          mode: chargeback.mode,
          title: `Chargeback (${modeLabel(chargeback.mode)}): ${money(chargeback.amountMinor, chargeback.currency)}, ${chargeback.status}`,
          link: '/wallet',
          header: [`Opened ${at(chargeback.openedAt)}${chargeback.resolvedAt ? `, decided ${at(chargeback.resolvedAt)}` : ''}.`],
          body: [`Held from the wallet: ${money(chargeback.heldMinor, chargeback.currency)}${chargeback.shortfallMinor ? `; shortfall ${money(chargeback.shortfallMinor, chargeback.currency)} (withdrawals wait until it is cleared)` : ''}.`, chargeback.reason ? `Reason: ${chargeback.reason}.` : ''],
          refs: [chargeback.paymentId],
          updatedAt: chargeback.updatedAt,
        }),
      );
    },
  },
  {
    kind: 'invoice',
    label: 'Invoices for usage (INV-000123)',
    money: true,
    sync: 'cursor',
    async load(prisma, resellerId, since, limit) {
      const rows = await prisma.invoice.findMany({ where: { resellerId, ...changedSince(since) }, orderBy: { updatedAt: 'asc' }, take: limit });
      return rows.map(invoice => {
        const reference = `INV-${String(invoice.number).padStart(6, '0')}`;
        return doc({
          id: invoice.id,
          mode: 'live',
          title: `Invoice ${reference}: ${money(invoice.totalMinor, invoice.currency)}, ${invoice.status}`,
          link: `/wallet/invoices/${invoice.id}`,
          header: [`Period ${invoice.periodStart.toISOString().slice(0, 10)} to ${invoice.periodEnd.toISOString().slice(0, 10)}.`],
          body: [`Paid ${money(invoice.paidMinor, invoice.currency)}${invoice.dueAt ? `; due ${at(invoice.dueAt)}` : ''}${invoice.overdueAt ? '; overdue (the credit limit dropped a step)' : ''}.`],
          refs: [reference],
          updatedAt: invoice.updatedAt,
        });
      });
    },
  },
];

export const accountSourceFor = (kind: string) => accountSources.find(source => source.kind === kind);
