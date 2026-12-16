import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdminRole } from '../auth/admin-auth.service.js';
import type { PrismaService } from '../database/prisma.service.js';
import { formatMoney } from '../notifications/templates.js';
import { redact } from '../support/redact.js';
import { chunkLines, cleanRefs, fingerprint } from './chunk.js';

/**
 * What Helen reads: every source turns a table of BitoCard's database (or its guides) into text she can search, with
 * exact identifiers (`refs`, matched as typed and never sent to an AI provider), a link into the admin app and the
 * admin roles that may read it. Never put a code, PIN, key, token, password, secret, card or bank account number, BVN
 * or document number in a source: the index is sent to AI providers. A new table worth asking about is a new entry in
 * `recordSources` (its test checks it builds).
 */

export type HelenDoc = { sourceId: string; title: string; link: string | null; parts: string[]; refs: string[]; updatedAt: Date | null };
export type Cursor = { at: Date | null; id: string | null };

export type HelenSource = {
  kind: string;
  label: string;
  /** The Prisma model it reads (records only; the guides have none). */
  model?: string;
  roles: readonly AdminRole[];
  /** Records changed after the cursor, oldest change first. */
  changed(prisma: PrismaService, after: Cursor, limit: number): Promise<{ docs: HelenDoc[]; last: Cursor | null }>;
  /** Records created in the last days whose state can change without an `updatedAt` (payments, payouts): built again. */
  recent?(prisma: PrismaService, since: Date, limit: number): Promise<HelenDoc[]>;
  /** The records as they are now. */
  load(prisma: PrismaService, ids: string[]): Promise<HelenDoc[]>;
  /** Which of these ids still exist. */
  exists(prisma: PrismaService, ids: string[]): Promise<Set<string>>;
  /** For counts and lists: the table's status column and date column, when it has them. */
  table?: { status?: string; date: string };
  list?(prisma: PrismaService, filter: { status?: string; from?: Date; to?: Date }, limit: number): Promise<HelenDoc[]>;
  count?(prisma: PrismaService, filter: { from?: Date; to?: Date }): Promise<Array<{ status: string; count: number }>>;
};

const everyone: readonly AdminRole[] = ['super_admin', 'operations', 'finance', 'support'];
const money: readonly AdminRole[] = ['super_admin', 'operations', 'finance'];
const checks: readonly AdminRole[] = ['super_admin', 'operations', 'support'];

type Delegate = {
  findMany(args: object): Promise<Array<Record<string, unknown>>>;
  groupBy(args: object): Promise<Array<Record<string, unknown>>>;
};
const delegate = (prisma: PrismaService, model: string) => (prisma as unknown as Record<string, Delegate>)[model];

const day = (value: Date | null | undefined) => (value ? `${value.toISOString().slice(0, 16).replace('T', ' ')} UTC` : null);
const amount = (minor: bigint | number | null | undefined, currency: string | null | undefined) => (minor === null || minor === undefined || !currency ? null : formatMoney(minor, currency));
/** "Label: value" lines, leaving out empty values. */
const lines = (pairs: Array<[string, unknown]>) =>
  pairs
    .filter(([, value]) => value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && !value.length))
    .map(([label, value]) => `${label}: ${Array.isArray(value) ? value.join(', ') : typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)}`);
/** A mobile number in words: its last four digits only (the whole number is a ref, matched as typed, never sent to an AI). */
const masked = (phone: string | null | undefined) => (phone ? `ending ${phone.slice(-4)}` : null);
const bps = (value: number | null | undefined) => (value === null || value === undefined ? null : `${(value / 100).toFixed(2).replace(/\.?0+$/, '')}%`);
const ref = (prefix: string, number: number | null | undefined) => (number === null || number === undefined ? null : `${prefix}-${String(number).padStart(6, '0')}`);
const phoneRef = (phone: string | null | undefined) => (phone ? phone.replace(/^\+/, '') : null);
/** Words people wrote, with secrets masked, cut to a length worth reading. */
const said = (text: string | null | undefined, max = 1500) => redact((text ?? '').replace(/\s+/g, ' ').trim()).slice(0, max);

type Built = { title: string; link: string | null; header: string[]; body?: string[]; refs: Array<string | number | null | undefined>; updatedAt: Date | null };

type RecordSpec = {
  kind: string;
  label: string;
  roles: readonly AdminRole[];
  model: string;
  /** The primary key (most tables: id). */
  idField?: string;
  /** The column that moves when the record changes (a date: updatedAt, createdAt, or the table's own such as lastAt). */
  changed: string;
  /** Rows without `updatedAt` whose state still changes: built again while younger than this. */
  recheckDays?: number;
  where?: Record<string, unknown>;
  include?: Record<string, unknown>;
  table?: { status?: string; date: string };
  build(row: Record<string, unknown>): Built;
};

function toDoc(spec: RecordSpec, row: Record<string, unknown>): HelenDoc {
  const built = spec.build(row);
  return { sourceId: String(row[spec.idField ?? 'id']), title: built.title, link: built.link, parts: chunkLines([built.title, ...built.header], built.body ?? []), refs: cleanRefs([String(row[spec.idField ?? 'id']), ...built.refs]), updatedAt: built.updatedAt };
}

function recordSource(spec: RecordSpec): HelenSource {
  const id = spec.idField ?? 'id';
  // Both filters apply (AND): spreading them would let the cursor's OR replace a source's own OR.
  const find = (prisma: PrismaService, args: Record<string, unknown>) => delegate(prisma, spec.model).findMany({ ...args, where: { AND: [spec.where ?? {}, (args.where as object) ?? {}] }, ...(spec.include ? { include: spec.include } : {}) });
  return {
    kind: spec.kind,
    label: spec.label,
    model: spec.model,
    roles: spec.roles,
    table: spec.table,
    async changed(prisma, after, limit) {
      const field = spec.changed;
      const where = after.at ? { OR: [{ [field]: { gt: after.at } }, { [field]: after.at, [id]: { gt: after.id ?? '' } }] } : {};
      const rows = await find(prisma, { where, orderBy: [{ [field]: 'asc' }, { [id]: 'asc' }], take: limit });
      const last = rows.at(-1);
      return { docs: rows.map(row => toDoc(spec, row)), last: last ? { at: last[field] as Date, id: String(last[id]) } : null };
    },
    ...(spec.recheckDays
      ? {
          async recent(prisma: PrismaService, since: Date, limit: number) {
            const rows = await find(prisma, { where: { createdAt: { gte: since } }, orderBy: [{ createdAt: 'desc' }], take: limit });
            return rows.map(row => toDoc(spec, row));
          },
        }
      : {}),
    async load(prisma, ids) {
      if (!ids.length) return [];
      const rows = await find(prisma, { where: { [id]: { in: ids } } });
      return rows.map(row => toDoc(spec, row));
    },
    async exists(prisma, ids) {
      if (!ids.length) return new Set();
      const rows = await delegate(prisma, spec.model).findMany({ where: { ...(spec.where ?? {}), [id]: { in: ids } }, select: { [id]: true } });
      return new Set(rows.map(row => String(row[id])));
    },
    ...(spec.table
      ? {
          async list(prisma: PrismaService, filter: { status?: string; from?: Date; to?: Date }, limit: number) {
            const table = spec.table!;
            const where = { ...(filter.status && table.status ? { [table.status]: filter.status } : {}), ...(filter.from || filter.to ? { [table.date]: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lt: filter.to } : {}) } } : {}) };
            const rows = await find(prisma, { where, orderBy: [{ [table.date]: 'desc' }], take: limit });
            return rows.map(row => toDoc(spec, row));
          },
          async count(prisma: PrismaService, filter: { from?: Date; to?: Date }) {
            const table = spec.table!;
            const where = { ...(spec.where ?? {}), ...(filter.from || filter.to ? { [table.date]: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lt: filter.to } : {}) } } : {}) };
            if (!table.status) {
              const rows = await delegate(prisma, spec.model).findMany({ where, select: { [id]: true } });
              return [{ status: 'all', count: rows.length }];
            }
            const groups = await delegate(prisma, spec.model).groupBy({ by: [table.status], where, _count: { _all: true } });
            return groups.map(group => ({ status: String(group[table.status!]), count: Number((group._count as { _all: number })._all) }));
          },
        }
      : {}),
  };
}

// -- The tables ------------------------------------------------------------------------------------------------------

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- rows of many tables, read by name

const customerLink = (customer: Row | null | undefined) => {
  if (!customer) return null;
  return customer.store?.reseller?.house ? `/storefront/customers/${customer.id}` : customer.store?.resellerId ? `/resellers/${customer.store.resellerId}` : null;
};
const customerInclude = { select: { id: true, name: true, email: true, store: { select: { name: true, subdomain: true, resellerId: true, reseller: { select: { house: true } } } } } };
const customerText = (customer: Row | null | undefined) => (customer ? `${customer.name} <${customer.email}>${customer.store ? ` at ${customer.store.reseller?.house ? 'bitocard.com' : `${customer.store.name} (${customer.store.subdomain})`}` : ''}` : null);

export const recordSources: HelenSource[] = [
  recordSource({
    kind: 'reseller',
    label: 'Resellers',
    roles: everyone,
    model: 'reseller',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { members: { include: { user: { select: { name: true, email: true, lastSignInAt: true } } } }, stores: { select: { name: true, subdomain: true, status: true } } },
    build: (r: Row) => ({
      title: `Reseller ${r.name}${r.house ? ' (BitoCard house account)' : ''}`,
      link: `/resellers/${r.id}`,
      header: lines([
        ['Reseller id', r.id],
        ['Status', r.status],
        ['Account type', r.accountType],
        ['Country', r.country],
        ['Identity checked', r.verifiedAt ? `yes, as ${r.verifiedName ?? 'the owner'} on ${day(r.verifiedAt)}` : 'no'],
        ['Business checked (KYB)', r.kybVerifiedAt ? `yes, ${r.registeredName ?? ''}` : null],
        ['Test account', r.testAccountAt ? `yes: ${r.testAccountReason ?? ''}` : null],
        ['Legal name', r.legalName],
        ['City', r.city],
        ['What the business does', said(r.businessDescription, 300)],
        ['Payments collected by', r.paymentCollector],
        ['Credit limit', amount(r.creditLimitCents, 'USD')],
        ['Signed up', day(r.createdAt)],
      ]),
      body: [
        ...(r.members ?? []).map((m: Row) => `Team member: ${m.user?.name} <${m.user?.email}>, ${m.role}${m.user?.lastSignInAt ? `, last signed in ${day(m.user.lastSignInAt)}` : ''}`),
        ...(r.stores ?? []).map((s: Row) => `Store: ${s.name} (${s.subdomain}.bitocard.com), ${s.status}`),
      ],
      refs: [r.name, phoneRef(r.signupPhone), phoneRef(r.businessPhone), r.registrationNumber, ...(r.members ?? []).map((m: Row) => m.user?.email), ...(r.stores ?? []).map((s: Row) => s.subdomain)],
      updatedAt: r.updatedAt,
    }),
  }),
  recordSource({
    kind: 'store',
    label: 'Stores',
    roles: everyone,
    model: 'store',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { reseller: { select: { name: true, house: true } } },
    build: (s: Row) => ({
      title: `Store ${s.name} (${s.subdomain}.bitocard.com)`,
      link: `/resellers/${s.resellerId}`,
      header: lines([
        ['Store id', s.id],
        ['Reseller', s.reseller?.name],
        ['Status', s.status],
        ['Checkout', s.checkoutMode],
        ['Template', `${s.template} / ${s.variant} / ${s.theme}`],
        ['Published', day(s.publishedAt)],
        ['Address set up', s.hostStatus],
        ['Address problem', s.hostError],
        ['Customer identity checks', s.customerVerification],
        ['AI replies past the allowance', s.aiOverage],
        ['Created', day(s.createdAt)],
      ]),
      refs: [s.subdomain, s.name, s.resellerId],
      updatedAt: s.updatedAt,
    }),
  }),
  recordSource({
    kind: 'customer',
    label: 'Customers',
    roles: everyone,
    model: 'customer',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { store: { select: { name: true, subdomain: true, resellerId: true, reseller: { select: { house: true, name: true } } } }, phones: { select: { phone: true } } },
    build: (c: Row) => ({
      title: `Customer ${c.name} <${c.email}>`,
      link: customerLink(c),
      header: lines([
        ['Customer id', c.id],
        ['Store', c.store?.reseller?.house ? 'bitocard.com (BitoCard’s own store)' : `${c.store?.name} (${c.store?.subdomain}), reseller ${c.store?.reseller?.name}`],
        ['Status', c.status],
        ['Country', c.country],
        ['Email confirmed', Boolean(c.emailVerifiedAt)],
        ['Mobile confirmed', Boolean(c.phoneVerifiedAt)],
        ['Identity check asked', c.identityCheck],
        ['Signed up on', c.signupChannel],
        ['Last signed in', day(c.lastSignInAt)],
        ['Locked until', day(c.lockedUntil)],
        ['Withdrawals held until', day(c.withdrawalsHeldUntil)],
        ['Closed', day(c.deletedAt)],
        ['Signed up', day(c.createdAt)],
      ]),
      refs: [c.email, phoneRef(c.phone), c.referralCode, ...(c.phones ?? []).map((p: Row) => phoneRef(p.phone))],
      updatedAt: c.updatedAt,
    }),
  }),
  recordSource({
    kind: 'order',
    label: 'Orders',
    roles: everyone,
    model: 'order',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { product: { select: { name: true, key: true, category: true } }, reseller: { select: { name: true, house: true } }, store: { select: { name: true, subdomain: true } }, attempts: { orderBy: { createdAt: 'desc' }, take: 6 } },
    build: (o: Row) => {
      const recipient = (o.recipient ?? {}) as Row;
      return {
        title: `Order ${o.id}: ${o.product?.name ?? 'a product'} (${o.status})`,
        link: `/orders/${o.id}`,
        header: lines([
          ['Mode', o.mode],
          ['Status', o.status],
          ['Product', `${o.product?.name} (${o.product?.key}), ${o.product?.category}`],
          ['Quantity', o.quantity],
          ['Face value', amount(o.faceValueMinor, o.faceCurrency)],
          ['Customer paid', amount(o.priceMinor, o.currency)],
          ['Wholesale (BitoCard’s price to the reseller)', amount(o.wholesaleMinor, o.currency)],
          ['Tax', amount(o.taxMinor, o.currency)],
          ['Reseller profit', amount(o.resellerProfitMinor, o.currency)],
          ['Sold by', o.reseller?.house ? 'BitoCard’s own store' : o.reseller?.name],
          ['Store', o.store ? `${o.store.name} (${o.store.subdomain})` : null],
          ['Source', o.source],
          ['Supplier', o.supplierCode],
          ['Supplier cost', amount(o.supplierCostMinor, o.supplierCurrency)],
          ['Supplier reported cost', amount(o.supplierReportedCostMinor, o.supplierCurrency)],
          ['Cost differs from the supplier’s report', o.costMismatch || null],
          ['Supplier reference', o.supplierReference],
          ['Needs review (exception queue)', o.needsReview || null],
          ['Why it failed', o.failureReason],
          ['Customer reference', o.customerReference],
          ['Receipt', ref('BC', o.receiptNumber)],
          ['Checked with the supplier', o.checks ? `${o.checks} times${o.nextCheckAt ? `, next ${day(o.nextCheckAt)}` : ''}` : null],
          ['Created', day(o.createdAt)],
          ['Completed', day(o.completedAt)],
        ]),
        body: (o.attempts ?? []).map((a: Row) => `Supplier attempt ${day(a.createdAt)}: ${a.supplierCode} ${a.action} → ${a.outcome}${a.detail ? ` (${said(a.detail, 200)})` : ''}`),
        refs: [o.supplierReference, o.supplierTransactionId, o.customerReference, ref('BC', o.receiptNumber), o.quoteId, o.customerId, typeof recipient.email === 'string' ? recipient.email : null, typeof recipient.phone === 'string' ? phoneRef(recipient.phone) : null],
        updatedAt: o.updatedAt,
      };
    },
  }),
  recordSource({
    kind: 'checkout',
    label: 'Store checkouts',
    roles: everyone,
    model: 'checkout',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { customer: customerInclude, store: { select: { name: true, subdomain: true } } },
    build: (c: Row) => ({
      title: `Checkout ${c.id} by ${c.customer?.name ?? 'a customer'} (${c.status})`,
      link: c.orderId ? `/orders/${c.orderId}` : customerLink(c.customer),
      header: lines([
        ['Mode', c.mode],
        ['Status', c.status],
        ['Customer', customerText(c.customer)],
        ['Amount', amount(c.amountMinor, c.currency)],
        ['Paid from', c.walletCurrency ? `the ${c.walletCurrency} wallet (${amount(c.walletAmountMinor, c.walletCurrency)})` : c.gateway],
        ['Order', c.orderId],
        ['Refunded', day(c.refundedAt)],
        ['Refund attempts', c.refundAttempts || null],
        ['Why it failed', c.failureReason],
        ['Created', day(c.createdAt)],
      ]),
      refs: [c.orderId, c.paymentId, c.customer?.email],
      updatedAt: c.updatedAt,
    }),
  }),
  recordSource({
    kind: 'payment',
    label: 'Payments (top-ups and checkout payments)',
    roles: everyone,
    model: 'payment',
    changed: 'createdAt',
    recheckDays: 3,
    table: { status: 'status', date: 'createdAt' },
    include: { reseller: { select: { name: true, house: true } }, customer: customerInclude },
    build: (p: Row) => ({
      title: `Payment ${p.reference}: ${p.purpose} through ${p.provider} (${p.status})`,
      link: p.customer ? customerLink(p.customer) : `/resellers/${p.resellerId}`,
      header: lines([
        ['Payment id', p.id],
        ['Mode', p.mode],
        ['Purpose', p.purpose],
        ['Status', p.status],
        ['Gateway', p.provider],
        ['Amount', amount(p.amountMinor, p.currency)],
        ['Charged', p.chargeCurrency ? amount(p.chargeAmountMinor, p.chargeCurrency) : null],
        ['Gateway fee', amount(p.feeMinor, p.currency)],
        ['Reseller', p.reseller?.house ? 'BitoCard house account' : p.reseller?.name],
        ['Customer', customerText(p.customer)],
        ['Why it failed', p.failureReason],
        ['Money that could not be credited', p.unmatchedAt ? `${p.unmatchedReason}: ${amount(p.unmatchedAmountMinor, p.unmatchedCurrency)}${p.unmatchedRefundedAt ? `, refunded ${day(p.unmatchedRefundedAt)}` : ''}` : null],
        ['On hold until', day(p.heldUntil)],
        ['Created', day(p.createdAt)],
        ['Completed', day(p.completedAt)],
      ]),
      refs: [p.reference, p.providerTransactionId, p.unmatchedTransactionId, p.customer?.email],
      updatedAt: p.completedAt ?? p.createdAt,
    }),
  }),
  recordSource({
    kind: 'payout',
    label: 'Reseller payouts',
    roles: money,
    model: 'payout',
    changed: 'createdAt',
    recheckDays: 3,
    table: { status: 'status', date: 'createdAt' },
    include: { reseller: { select: { name: true } } },
    build: (p: Row) => ({
      title: `Payout ${p.reference} to ${p.reseller?.name} (${p.status})`,
      link: `/resellers/${p.resellerId}`,
      header: lines([
        ['Payout id', p.id],
        ['Mode', p.mode],
        ['Status', p.status],
        ['Amount', amount(p.amountMinor, p.currency)],
        ['Fee', amount(p.feeMinor, p.currency)],
        ['Through', p.provider],
        ['Why it failed', p.failureReason],
        ['Requested', day(p.createdAt)],
        ['Completed', day(p.completedAt)],
      ]),
      refs: [p.reference, p.providerTransferId],
      updatedAt: p.completedAt ?? p.createdAt,
    }),
  }),
  recordSource({
    kind: 'customer_payout',
    label: 'Customer bank payouts',
    roles: money,
    model: 'customerPayout',
    changed: 'createdAt',
    recheckDays: 3,
    table: { status: 'status', date: 'createdAt' },
    include: { customer: customerInclude },
    build: (p: Row) => ({
      title: `Customer payout ${p.reference} to ${p.customer?.name} (${p.status})`,
      link: customerLink(p.customer),
      header: lines([
        ['Mode', p.mode],
        ['Status', p.status],
        ['Amount', amount(p.amountMinor, p.currency)],
        ['Customer', customerText(p.customer)],
        ['Why it failed', p.failureReason],
        ['Needs review since', day(p.needsReviewAt)],
        ['Requested', day(p.createdAt)],
        ['Completed', day(p.completedAt)],
      ]),
      refs: [p.reference, p.providerTransferId, p.customer?.email],
      updatedAt: p.completedAt ?? p.createdAt,
    }),
  }),
  recordSource({
    kind: 'chargeback',
    label: 'Chargebacks',
    roles: money,
    model: 'chargeback',
    changed: 'updatedAt',
    table: { status: 'status', date: 'openedAt' },
    include: { payment: { select: { reference: true, purpose: true, reseller: { select: { name: true } } } } },
    build: (c: Row) => ({
      title: `Chargeback on ${c.payment?.reference} (${c.status})`,
      link: '/orders/chargebacks',
      header: lines([
        ['Chargeback id', c.id],
        ['Mode', c.mode],
        ['Status', c.status],
        ['Gateway', c.provider],
        ['Amount', amount(c.amountMinor, c.currency)],
        ['Held from the wallet', amount(c.heldMinor, c.currency)],
        ['Shortfall', amount(c.shortfallMinor, c.currency)],
        ['Reseller', c.payment?.reseller?.name],
        ['Reason', said(c.reason, 300)],
        ['Opened', day(c.openedAt)],
        ['Resolved', day(c.resolvedAt)],
      ]),
      refs: [c.providerDisputeId, c.payment?.reference, c.paymentId],
      updatedAt: c.updatedAt,
    }),
  }),
  recordSource({
    kind: 'dispute',
    label: 'Disputes',
    roles: everyone,
    model: 'dispute',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
    build: (d: Row) => ({
      title: `Dispute ${ref('D', d.number)}: ${said(d.subject, 160)} (${d.status})`,
      link: `/orders/disputes/${d.id}`,
      header: lines([
        ['Mode', d.mode],
        ['Kind', d.kind],
        ['Topic', d.topic],
        ['Status', d.status],
        ['Order', d.orderId],
        ['Recommendation', d.recommendation ? `${d.recommendation}${d.recommendedAmountMinor ? ` ${amount(d.recommendedAmountMinor, d.currency)}` : ''}` : null],
        ['Outcome', d.outcome ? `${d.outcome}${d.outcomeAmountMinor ? ` ${amount(d.outcomeAmountMinor, d.currency)}` : ''}${d.outcomeNote ? `: ${said(d.outcomeNote, 300)}` : ''}` : null],
        ['Opened', day(d.createdAt)],
        ['Resolved', day(d.resolvedAt)],
      ]),
      body: [...(d.report ? [`Reseller’s report: ${said(d.report)}`] : []), ...(d.messages ?? []).map((m: Row) => `${m.authorName ?? m.author} (${m.author}${m.visibility === 'all' ? '' : ', staff only'}, ${day(m.createdAt)}): ${said(m.body)}`)],
      refs: [ref('D', d.number), d.orderId, d.checkoutId, d.customerReference, d.chargebackId],
      updatedAt: d.updatedAt,
    }),
  }),
  recordSource({
    kind: 'ticket',
    label: 'Support tickets',
    roles: everyone,
    model: 'supportTicket',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { messages: { where: { draft: false }, orderBy: { createdAt: 'asc' } } },
    build: (t: Row) => ({
      title: `Ticket ${ref('T', t.number)}: ${said(t.subject, 160)} (${t.status})`,
      link: `/support/${t.id}`,
      header: lines([
        ['Mode', t.mode],
        ['From', t.requester === 'reseller' ? 'a reseller' : 'a customer'],
        ['Answered by', t.queue === 'bitocard' ? 'BitoCard' : 'the store'],
        ['Status', t.status],
        ['Priority', t.priority],
        ['Category', t.category],
        ['Teams', t.teams],
        ['GitHub issue', t.githubIssueUrl],
        ['Opened', day(t.createdAt)],
        ['Resolved', day(t.resolvedAt)],
      ]),
      body: (t.messages ?? []).map((m: Row) => `${m.authorName ?? m.author} (${m.author}${m.visibility === 'all' ? '' : ', staff only'}, ${day(m.createdAt)}): ${said(m.body)}`),
      refs: [ref('T', t.number), t.orderId, t.checkoutId, t.customerReference, t.customerId],
      updatedAt: t.updatedAt,
    }),
  }),
  recordSource({
    kind: 'chat',
    label: 'Live chats',
    roles: everyone,
    model: 'supportConversation',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { messages: { where: { draft: false }, orderBy: { createdAt: 'asc' }, take: 200 }, visitor: { select: { name: true, email: true } } },
    build: (c: Row) => ({
      title: `Chat with ${c.visitor ? `visitor ${c.visitor.name}` : c.requester === 'reseller' ? 'a reseller' : 'a customer'} on ${day(c.createdAt)} (${c.status})`,
      link: `/support/chats/${c.id}`,
      header: lines([
        ['Chat id', c.id],
        ['Mode', c.mode],
        ['Answered by', c.queue === 'bitocard' ? 'BitoCard' : 'the store'],
        ['Status', c.status],
        ['Visitor', c.visitor ? `${c.visitor.name} <${c.visitor.email}>` : null],
        ['Ticket', c.ticketId],
      ]),
      body: (c.messages ?? []).map((m: Row) => `${m.authorName ?? m.author} (${m.author}${m.visibility === 'all' ? '' : ', staff only'}, ${day(m.createdAt)}): ${said(m.body || '(sent a file)')}`),
      refs: [c.visitor?.email, c.customerId, c.ticketId],
      updatedAt: c.updatedAt,
    }),
  }),
  recordSource({
    kind: 'bank_deposit',
    label: 'Bank deposits',
    roles: everyone,
    model: 'bankDeposit',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { customer: customerInclude },
    build: (b: Row) => ({
      title: `Bank deposit ${ref('BD', b.number)} (${b.reference}) by ${b.customer?.name} (${b.status})`,
      link: '/orders/bank-deposits',
      header: lines([
        ['Mode', b.mode],
        ['Status', b.status],
        ['Amount', amount(b.amountMinor, b.currency)],
        ['Credited', amount(b.creditedAmountMinor, b.currency)],
        ['Customer', customerText(b.customer)],
        ['Into', `${b.bankName}, ${b.accountName}`],
        ['Sent as', b.method],
        ['Sender name', b.senderName],
        ['Customer’s note', said(b.senderNote, 300)],
        ['Said sent', day(b.sentAt)],
        ['Expires', day(b.expiresAt)],
        ['Decision', b.decidedAt ? `${day(b.decidedAt)}${b.decisionNote ? `: ${said(b.decisionNote, 300)}` : ''}` : null],
        ['Created', day(b.createdAt)],
      ]),
      refs: [ref('BD', b.number), b.reference, b.externalReference, b.customer?.email],
      updatedAt: b.updatedAt,
    }),
  }),
  recordSource({
    kind: 'manual_top_up',
    label: 'Manual top-ups',
    roles: money,
    model: 'manualTopUp',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (m: Row) => ({
      title: `Manual top-up ${ref('MT', m.number)} (${m.status})`,
      link: m.resellerId ? `/resellers/${m.resellerId}` : m.customerId ? `/storefront/customers/${m.customerId}` : null,
      header: lines([
        ['Mode', m.mode],
        ['Status', m.status],
        ['Amount', amount(m.amountMinor, m.currency)],
        ['Source', m.source],
        ['External reference', m.externalReference],
        ['Reason', said(m.reason, 300)],
        ['Reseller id', m.resellerId],
        ['Customer id', m.customerId],
        ['Requested', day(m.createdAt)],
        ['Completed', day(m.completedAt)],
      ]),
      refs: [ref('MT', m.number), m.externalReference],
      updatedAt: m.updatedAt,
    }),
  }),
  recordSource({
    kind: 'invoice',
    label: 'Invoices',
    roles: money,
    model: 'invoice',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (i: Row) => ({
      title: `Invoice ${ref('INV', i.number)} (${i.status})`,
      link: `/resellers/${i.resellerId}`,
      header: lines([
        ['Status', i.status],
        ['Period', `${day(i.periodStart)} to ${day(i.periodEnd)}`],
        ['Total', amount(i.totalMinor, i.currency)],
        ['Paid', amount(i.paidMinor, i.currency)],
        ['Due', day(i.dueAt)],
        ['Overdue since', day(i.overdueAt)],
      ]),
      refs: [ref('INV', i.number)],
      updatedAt: i.updatedAt,
    }),
  }),
  recordSource({
    kind: 'gift_card_sale',
    label: 'Gift cards sold by customers',
    roles: everyone,
    model: 'giftCardSale',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { customer: customerInclude },
    build: (g: Row) => ({
      title: `Gift card sale ${ref('GS', g.number)} by ${g.customer?.name} (${g.status})`,
      link: customerLink(g.customer),
      header: lines([
        ['Mode', g.mode],
        ['Status', g.status],
        ['Card value', `${g.amount} ${g.currency}`],
        ['Quoted payout', amount(g.quotedMinor, 'NGN')],
        ['Paid out', amount(g.payoutMinor, 'NGN')],
        ['Customer', customerText(g.customer)],
        ['Why it was rejected', said(g.rejectionReason, 300)],
        ['Buyer’s reference', g.providerReference],
        ['Created', day(g.createdAt)],
        ['Decided', day(g.decidedAt)],
      ]),
      refs: [ref('GS', g.number), g.providerReference, g.customer?.email],
      updatedAt: g.updatedAt,
    }),
  }),
  recordSource({
    kind: 'airtime_sale',
    label: 'Airtime sold to BitoCard',
    roles: everyone,
    model: 'airtimeSale',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (a: Row) => ({
      title: `Airtime sale ${ref('AS', a.number)}: ${a.network} ${amount(a.amountMinor, a.currency)} (${a.status})`,
      link: '/orders/airtime',
      header: lines([
        ['Mode', a.mode],
        ['Status', a.status],
        ['Network', `${a.network} (${a.country})`],
        ['Payout', amount(a.payoutMinor, a.currency)],
        ['Customer id', a.customerId],
        ['Sent', day(a.sentAt)],
        ['Received', day(a.receivedAt)],
        ['Credited', day(a.creditedAt)],
        ['Note', said(a.note, 300)],
        ['Created', day(a.createdAt)],
      ]),
      refs: [ref('AS', a.number), phoneRef(a.fromPhone)],
      updatedAt: a.updatedAt,
    }),
  }),
  recordSource({
    kind: 'airtime_purchase',
    label: 'Airtime bought from the pool',
    roles: everyone,
    model: 'airtimePurchase',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (a: Row) => ({
      title: `Airtime purchase ${ref('AP', a.number)}: ${a.network} ${amount(a.amountMinor, a.currency)} (${a.status})`,
      link: '/orders/airtime',
      header: lines([
        ['Mode', a.mode],
        ['Status', a.status],
        ['Network', `${a.network} (${a.country})`],
        ['Price', amount(a.priceMinor, a.currency)],
        ['Customer id', a.customerId],
        ['Claimed', day(a.claimedAt)],
        ['Delivered', day(a.deliveredAt)],
        ['Refunded', day(a.refundedAt)],
        ['Note', said(a.note, 300)],
        ['Created', day(a.createdAt)],
      ]),
      refs: [ref('AP', a.number), phoneRef(a.phone)],
      updatedAt: a.updatedAt,
    }),
  }),
  recordSource({
    kind: 'gift',
    label: 'Gifts',
    roles: everyone,
    model: 'gift',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (g: Row) => ({
      title: `Gift ${ref('G', g.number)}: ${g.kind} from ${g.senderName} (${g.status})`,
      link: null,
      header: lines([
        ['Mode', g.mode],
        ['Status', g.status],
        ['Kind', `${g.kind}${g.network ? `, ${g.network}` : ''}`],
        ['Public or private', g.visibility],
        ['Value', amount(g.faceValueMinor, g.faceCurrency)],
        ['Locked from the sender', amount(g.lockedMinor, g.currency)],
        ['Claims', `${g.claimsUsed} of ${g.claimLimit}`],
        ['Claimed', day(g.claimedAt)],
        ['Why it failed', g.failureReason],
        ['Expires', day(g.expiresAt)],
        ['Created', day(g.createdAt)],
      ]),
      refs: [ref('G', g.number), g.recipientEmail, g.claimerEmail, phoneRef(g.claimerPhone), g.orderId],
      updatedAt: g.updatedAt,
    }),
  }),
  recordSource({
    kind: 'kyc_case',
    label: 'Identity checks (BitoCard Verify)',
    roles: checks,
    model: 'kycCase',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: { reseller: { select: { name: true } } },
    build: (k: Row) => ({
      title: `Identity check ${k.id} (${k.kind}, ${k.status})`,
      link: `/verifications/verify/${k.id}`,
      header: lines([
        ['Mode', k.mode],
        ['Kind', k.kind],
        ['Status', k.status],
        ['Country', k.country],
        ['For', k.customerReference ? `a customer of ${k.reseller?.name}` : `reseller ${k.reseller?.name}`],
        ['Name given', k.fullName],
        ['Business', k.registeredName],
        ['Reviewed by', k.reviewer],
        ['Items to redo', k.resubmitItems],
        ['Reason', k.reason],
        ['Note', said(k.note, 300)],
        ['Verified name', k.verifiedName],
        ['Sent', day(k.submittedAt)],
        ['Decided', day(k.decidedAt)],
      ]),
      refs: [k.verificationId, k.customerReference, k.resellerId],
      updatedAt: k.updatedAt,
    }),
  }),
  recordSource({
    kind: 'domain',
    label: 'Store domains',
    roles: everyone,
    model: 'storeDomain',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (d: Row) => ({
      title: `Domain ${d.name} (${d.status})`,
      link: '/resellers/domains',
      header: lines([
        ['Status', d.status],
        ['DNS', d.dnsMode],
        ['Verified', d.verified],
        ['Misconfigured', d.misconfigured || null],
        ['Main address', d.primary || null],
        ['Bought through BitoCard', d.orderId ? 'yes' : 'no'],
        ['Price', amount(d.priceCents, 'USD')],
        ['Expires', day(d.expiresAt)],
        ['Renews by itself', d.autoRenew],
        ['Renewal problem', d.renewalError],
        ['Last problem', d.lastError],
        ['Email sending', d.emailStatus],
        ['Last checked', day(d.lastCheckedAt)],
      ]),
      refs: [d.name, d.storeId],
      updatedAt: d.updatedAt,
    }),
  }),
  recordSource({
    kind: 'product',
    label: 'Products',
    roles: everyone,
    model: 'product',
    changed: 'updatedAt',
    table: { date: 'createdAt' },
    build: (p: Row) => ({
      title: `Product ${p.name} (${p.key})`,
      link: `/catalog?q=${encodeURIComponent(p.key)}`,
      header: lines([
        ['Category', p.category],
        ['Country', p.country],
        ['Brand', p.brand],
        ['Face values', p.fixedValues?.length ? p.fixedValues.slice(0, 12).map((v: bigint) => amount(v, p.faceCurrency)) : p.minValueMinor !== null ? `${amount(p.minValueMinor, p.faceCurrency)} to ${amount(p.maxValueMinor, p.faceCurrency)}` : null],
        ['Recipient', p.recipientType],
        ['Active', p.active],
        ['Listed on bitocard.com', p.listed],
        ['Description', said(p.description, 600)],
        ['How to redeem', said(p.redeemInstructions, 600)],
      ]),
      refs: [p.key, p.brand],
      updatedAt: p.updatedAt,
    }),
  }),
  recordSource({
    kind: 'supplier',
    label: 'Suppliers',
    roles: everyone,
    model: 'supplier',
    idField: 'code',
    changed: 'updatedAt',
    build: (s: Row) => ({
      title: `Supplier ${s.name} (${s.code})`,
      link: '/catalog/suppliers',
      header: lines([
        ['Status', s.status],
        ['Switched on', s.enabled],
        ['Coverage', s.coverage],
        ['Billing', s.billingModel],
        ['Funded in', s.fundingCurrency],
        ['Minimum first deposit', amount(s.minFirstDepositMinor, s.fundingCurrency)],
        ['Fees', said(s.fees, 400)],
        ['Refunds', said(s.refunds, 400)],
        ['Resale approved in writing', s.resaleApproved],
        ['Needs an IP allowlist', s.requiresIpAllowlist],
        ['Customers checked for its products', s.customerVerification],
        ['Last synced', day(s.lastSyncedAt)],
        ['Last sync problem', s.lastSyncError],
        ['Notes', said(s.notes, 800)],
      ]),
      refs: [s.code, s.name],
      updatedAt: s.updatedAt,
    }),
  }),
  recordSource({
    kind: 'market',
    label: 'Markets (countries)',
    roles: everyone,
    model: 'country',
    idField: 'code',
    changed: 'updatedAt',
    build: (c: Row) => ({
      title: `Market ${c.name} (${c.code})`,
      link: `/settings/markets?country=${c.code}`,
      header: lines([
        ['Currency', c.currency],
        ['Reseller sign-up open', c.resellerSignup],
        ['Reserved bank accounts', c.reservedAccounts],
        ['Account number providers in order', c.dvaGatewayPriority],
        ['Markup cap', `${c.markupCapPercent}%`],
        ['Payout hold', `${c.payoutHoldDays} days`],
        ['Minimum withdrawal', amount(c.minWithdrawalMinor, c.currency)],
        ['Identity checks by', c.identityProvider],
        ['Phone codes by', c.smsProvider],
        ['Spin and win', c.spinTotalMinor ? `${c.spinDailyLimit} spins a day, ${amount(c.spinTotalMinor, c.currency)} in all` : 'not set up'],
        ['Reseller WhatsApp group', c.whatsappGroupUrl ? 'set' : 'none'],
      ]),
      refs: [c.code, c.name, c.currency],
      updatedAt: c.updatedAt,
    }),
  }),
  recordSource({
    kind: 'switch',
    label: 'Feature switches',
    roles: everyone,
    model: 'featureSwitch',
    changed: 'updatedAt',
    build: (f: Row) => ({
      title: `Feature switch ${f.key} ${f.enabled ? 'on' : 'off'} ${f.resellerId ? `for reseller ${f.resellerId}` : f.countryCode ? `in ${f.countryCode}` : 'everywhere'}`,
      link: f.resellerId ? `/resellers/${f.resellerId}` : '/settings',
      header: lines([
        ['Switch', f.key],
        ['On', f.enabled],
        ['Scope', f.resellerId ? 'one reseller' : f.countryCode ? `market ${f.countryCode}` : 'global'],
        ['Changed', day(f.updatedAt)],
      ]),
      refs: [f.key],
      updatedAt: f.updatedAt,
    }),
  }),
  recordSource({
    kind: 'admin',
    label: 'BitoCard’s admin team',
    roles: everyone,
    model: 'user',
    changed: 'updatedAt',
    where: { realm: 'admin' },
    build: (u: Row) => ({
      title: `Admin ${u.name} <${u.email}>`,
      link: '/settings/team',
      header: lines([
        ['Roles', u.adminRoles],
        ['Status', u.status],
        ['2-step on', Boolean(u.mfaEnabledAt)],
        ['Last signed in', day(u.lastSignInAt)],
      ]),
      refs: [u.email],
      updatedAt: u.updatedAt,
    }),
  }),
  recordSource({
    kind: 'audit',
    label: 'Activity log',
    roles: money,
    model: 'auditLog',
    changed: 'createdAt',
    table: { date: 'createdAt' },
    build: (a: Row) => ({
      title: `Activity: ${a.action} on ${a.targetType} ${a.targetId}`,
      link: `/activity?q=${encodeURIComponent(a.targetId)}`,
      header: lines([
        ['When', day(a.createdAt)],
        ['By', a.actorId ?? 'the system'],
        ['Before', a.before ? said(JSON.stringify(a.before), 500) : null],
        ['After', a.after ? said(JSON.stringify(a.after), 500) : null],
      ]),
      refs: [a.targetId, a.actorId, a.action],
      updatedAt: a.createdAt,
    }),
  }),
  // -- Added 15 December 2026: tables from after Helen was built, and older ones worth asking about. -----------------
  // Every table is classified in `coverage.ts`: indexed here, or left out with why (its test checks the schema).
  recordSource({
    kind: 'vpn_subscription',
    label: 'VPN access',
    roles: everyone,
    model: 'vpnSubscription',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (v: Row) => ({
      title: `VPN access for order ${v.orderId} (${v.status})`,
      link: `/orders/${v.orderId}`,
      header: lines([
        ['Mode', v.mode],
        ['Status', v.status],
        ['Status at the supplier', v.supplierStatus],
        ['Starts', day(v.startsAt)],
        ['Expires', day(v.expiresAt)],
        ['Disabled', day(v.disabledAt)],
        ['Last checked with the supplier', day(v.lastSyncedAt)],
        ['Checks that failed in a row', v.syncFailures || null],
        ['Last problem', said(v.lastError, 300)],
        ['Password changed', day(v.passwordChangedAt)],
        ['Created', day(v.createdAt)],
      ]),
      refs: [v.orderId, v.username, v.resellerId],
      updatedAt: v.updatedAt,
    }),
  }),
  recordSource({
    kind: 'gift_claim',
    label: 'Gift and giveaway claims',
    roles: everyone,
    model: 'giftClaim',
    changed: 'createdAt',
    recheckDays: 3,
    table: { status: 'outcome', date: 'createdAt' },
    build: (c: Row) => ({
      title: `Claim of gift ${c.giftId} (${c.outcome})`,
      link: null,
      header: lines([
        ['Gift', c.giftId],
        ['Outcome', c.outcome],
        ['Claimed by a signed-in customer', c.customerId],
        ['Claimed with a number (kept only as a fingerprint)', Boolean(c.numberHash || c.phoneHash) || null],
        ['Checkout', c.checkoutId],
        ['When', day(c.createdAt)],
      ]),
      refs: [c.giftId, c.customerId, c.checkoutId],
      updatedAt: c.createdAt,
    }),
  }),
  recordSource({
    kind: 'reserved_account_request',
    label: 'Bank account number requests',
    roles: everyone,
    model: 'reservedAccountRequest',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (r: Row) => ({
      title: `Account number request ${r.reference} with ${r.provider} (${r.status})`,
      link: '/orders/reserved-accounts',
      header: lines([
        ['Mode', r.mode],
        ['Status', r.status],
        ['Provider', r.provider],
        ['Currency', r.currency],
        ['For', r.customerId ? `customer ${r.customerId}` : `reseller ${r.resellerId}`],
        ['Attempts', r.attempts],
        ['Provider’s last error', said(r.lastError, 400)],
        ['Asked', day(r.createdAt)],
        ['Changed', day(r.updatedAt)],
      ]),
      refs: [r.reference, r.customerId, r.resellerId, r.providerCustomerId],
      updatedAt: r.updatedAt,
    }),
  }),
  recordSource({
    kind: 'static_account_nudge',
    label: 'Emails asking to retry an account number',
    roles: everyone,
    model: 'staticAccountNudge',
    changed: 'createdAt',
    table: { date: 'createdAt' },
    build: (n: Row) => ({
      title: `Retry email for account number request ${n.requestId}`,
      link: '/orders/reserved-accounts',
      header: lines([
        ['Mode', n.mode],
        ['Sent by', n.sentBy === 'helen' ? 'Helen' : `admin ${n.actorId ?? ''}`.trim()],
        ['To', n.customerId ? `customer ${n.customerId}` : `reseller ${n.resellerId}`],
        ['Sent', day(n.createdAt)],
      ]),
      refs: [n.requestId, n.email, n.customerId, n.resellerId],
      updatedAt: n.createdAt,
    }),
  }),
  recordSource({
    kind: 'vtpass_sandbox_test',
    label: 'VTpass sandbox tests',
    roles: money,
    model: 'vtpassSandboxTest',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (t: Row) => ({
      title: `VTpass sandbox test: ${t.service} (${t.scenario}) ${t.status}`,
      link: '/orders/vtpass-sandbox',
      header: lines([
        ['Service', `${t.service} (${t.serviceId})`],
        ['Scenario', t.scenario],
        ['Status', t.status],
        ['VTpass code', t.responseCode ? `${t.responseCode}${t.responseDescription ? ` ${t.responseDescription}` : ''}` : null],
        ['VTpass transaction', t.transactionId],
        ['Problem', said(t.lastError, 300)],
        ['Sent', day(t.createdAt)],
        ['Checked again', day(t.checkedAt)],
      ]),
      refs: [t.requestId, t.transactionId],
      updatedAt: t.updatedAt,
    }),
  }),
  recordSource({
    kind: 'prestmit_sandbox_test',
    label: 'Prestmit sandbox tests',
    roles: money,
    model: 'prestmitSandboxTest',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (t: Row) => ({
      title: `Prestmit sandbox test: ${t.kind} ${t.status}`,
      link: '/orders/prestmit-sandbox',
      header: lines([
        ['Flow', t.kind],
        ['Status', t.status],
        ['Prestmit’s reference', t.providerReference],
        ['Webhooks received', Array.isArray(t.webhooks) ? t.webhooks.length : null],
        ['Problem', said(t.lastError, 300)],
        ['Sent', day(t.createdAt)],
        ['Checked again', day(t.checkedAt)],
      ]),
      refs: [t.uniqueIdentifier, t.providerReference],
      updatedAt: t.updatedAt,
    }),
  }),
  recordSource({
    kind: 'suspect',
    label: 'Suspicious accounts (Helen’s watch)',
    roles: checks,
    model: 'helenSuspect',
    changed: 'updatedAt',
    table: { status: 'status', date: 'firstSeenAt' },
    build: (h: Row) => ({
      title: `Suspicious ${h.kind} ${h.subjectId} (${h.status}, score ${h.score})`,
      link: '/helen/suspects',
      header: lines([
        ['Account', `${h.kind} ${h.subjectId}`],
        ['Status', h.status],
        ['Score from the rules', h.score],
        ['Helen’s verdict', h.aiVerdict ? `${h.aiVerdict}${h.aiScore !== null && h.aiScore !== undefined ? ` (${h.aiScore})` : ''}` : null],
        ['Helen’s reasons', said(h.aiReason, 600)],
        ['Signals', Array.isArray(h.signals) ? (h.signals as Row[]).map(sig => sig.label ?? sig.key ?? sig.kind).filter(Boolean) : null],
        ['What was done', h.action],
        ['Note', said(h.note, 300)],
        ['Decided', day(h.decidedAt)],
        ['First seen', day(h.firstSeenAt)],
        ['Last seen', day(h.lastSeenAt)],
      ]),
      refs: [h.subjectId],
      updatedAt: h.updatedAt,
    }),
  }),
  recordSource({
    kind: 'fraud_reserve',
    label: 'Fraud reserve (money withheld)',
    roles: money,
    model: 'fraudReserveCredit',
    changed: 'createdAt',
    recheckDays: 60,
    table: { date: 'createdAt' },
    build: (f: Row) => ({
      title: `Fraud reserve: ${amount(f.amountMinor, f.currency)} withheld from ${f.kind} ${f.accountName}`,
      link: '/helen/reserve',
      header: lines([
        ['Mode', f.mode],
        ['Account', `${f.kind} ${f.subjectId} (${f.accountName})`],
        ['Withheld', amount(f.amountMinor, f.currency)],
        ['Why', said(f.reason, 300)],
        ['Taken', day(f.createdAt)],
        ['Given back', f.returnedAt ? `${day(f.returnedAt)}${f.returnReason ? `: ${said(f.returnReason, 200)}` : ''}` : null],
      ]),
      refs: [f.reference, f.subjectId, f.email, f.suspectId],
      updatedAt: f.returnedAt ?? f.createdAt,
    }),
  }),
  recordSource({
    kind: 'recipient_flag',
    label: 'Numbers sent to from many accounts',
    roles: checks,
    model: 'recipientFlag',
    changed: 'lastAt',
    table: { status: 'reason', date: 'lastAt' },
    build: (r: Row) => ({
      title: `Number ${masked(r.phone)} refused for customer ${r.customerId} (${r.reason})`,
      link: '/settings/fraud',
      header: lines([
        ['Number', masked(r.phone)],
        ['Why', r.reason],
        ['Accounts already sending to it', r.accounts],
        ['Times refused', r.attempts],
        ['First', day(r.firstAt)],
        ['Last', day(r.lastAt)],
      ]),
      refs: [phoneRef(r.phone), r.customerId],
      updatedAt: r.lastAt,
    }),
  }),
  recordSource({
    kind: 'blocked_number',
    label: 'Blocked numbers',
    roles: checks,
    model: 'blockedRecipient',
    idField: 'phone',
    changed: 'createdAt',
    table: { date: 'createdAt' },
    build: (b: Row) => ({
      title: `Blocked number ${masked(b.phone)}`,
      link: '/settings/fraud',
      header: lines([
        ['Number', masked(b.phone)],
        ['Why', said(b.reason, 300)],
        ['Blocked by', b.blockedById ?? 'Helen or the system'],
        ['Blocked', day(b.createdAt)],
      ]),
      refs: [phoneRef(b.phone)],
      updatedAt: b.createdAt,
    }),
  }),
  recordSource({
    kind: 'email_domain',
    label: 'Email domains blocked or added by BitoCard',
    roles: everyone,
    model: 'emailDomain',
    idField: 'domain',
    changed: 'updatedAt',
    // Only the domains someone decided about (blocked, popular or added by an admin), not the 10,000 allowed by default.
    where: { OR: [{ blocked: true }, { popular: true }, { source: 'admin' }] },
    table: { date: 'updatedAt' },
    build: (d: Row) => ({
      title: `Email domain ${d.domain} (${d.blocked ? 'blocked' : 'allowed'})`,
      link: `/settings/email-domains?q=${encodeURIComponent(d.domain)}`,
      header: lines([
        ['Blocked', d.blocked],
        ['Popular throwaway domain', d.popular || null],
        ['Added by', d.source === 'admin' ? 'an admin' : 'the public list'],
        ['Blocked since', day(d.blockedAt)],
        ['Note', said(d.note, 300)],
      ]),
      refs: [d.domain],
      updatedAt: d.updatedAt,
    }),
  }),
  recordSource({
    kind: 'account_closure',
    label: 'Accounts being closed (blocked domains and fraud)',
    roles: checks,
    model: 'emailDomainClosure',
    changed: 'updatedAt',
    table: { date: 'createdAt' },
    build: (c: Row) => {
      const state = c.closedAt ? 'deleted' : c.sparedAt ? 'spared' : c.clearedAt ? 'cleared' : c.keptReason ? 'kept' : 'waiting';
      return {
        title: `Closing ${c.kind} ${c.subjectId} (${state})`,
        link: c.source === 'admin' ? '/helen/suspects' : '/settings/email-domains',
        header: lines([
          ['Account', `${c.kind} ${c.subjectId}`],
          ['State', state],
          ['Why', c.source === 'admin' ? `marked for deletion${c.reason ? `: ${said(c.reason, 200)}` : ''}` : `email on the blocked domain ${c.domain}`],
          ['Closes after', day(c.closeAfter)],
          ['Kept because', c.keptReason],
          ['Cleared', c.clearedAt ? `${day(c.clearedAt)}${c.clearedReason ? ` (${c.clearedReason})` : ''}` : null],
          ['Spared', day(c.sparedAt)],
          ['Deleted', day(c.closedAt)],
          ['Found', day(c.foundAt)],
        ]),
        refs: [c.subjectId, c.domain],
        updatedAt: c.updatedAt,
      };
    },
  }),
  recordSource({
    kind: 'supplier_funding',
    label: 'Supplier funding',
    roles: money,
    model: 'supplierFundingMovement',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    build: (f: Row) => ({
      title: `Supplier funding ${ref('SF', f.number)}: ${amount(f.amount, f.currency)} to ${f.supplierCode} (${f.status})`,
      link: '/reports/suppliers',
      header: lines([
        ['Mode', f.mode],
        ['Supplier', f.supplierCode],
        ['Amount', amount(f.amount, f.currency)],
        ['Status', f.status],
        ['Why', said(f.reason, 300)],
        ['Asked by', f.requestedBy],
        ['Cancelled by', f.cancelledBy],
        ['Asked', day(f.createdAt)],
        ['Completed', day(f.completedAt)],
      ]),
      refs: [ref('SF', f.number), f.entryId],
      updatedAt: f.updatedAt,
    }),
  }),
  recordSource({
    kind: 'supplier_sync',
    label: 'Supplier catalogue syncs',
    roles: everyone,
    model: 'supplierSyncRun',
    changed: 'updatedAt',
    table: { status: 'status', date: 'startedAt' },
    build: (r: Row) => ({
      title: `Catalogue sync of ${r.supplierCode} (${r.status})`,
      link: '/catalog/suppliers',
      header: lines([
        ['Supplier', r.supplierCode],
        ['Status', r.status],
        ['Pages', `${r.pagesDone}${r.pagesTotal ? ` of ${r.pagesTotal}` : ''}`],
        ['Offers saved', r.offersSaved],
        ['Products created', r.productsCreated || null],
        ['Offers withdrawn', r.offersWithdrawn || null],
        ['Chunks failed in a row', r.failures || null],
        ['Last problem', said(r.lastError, 300)],
        ['Started', day(r.startedAt)],
        ['Finished', day(r.finishedAt)],
      ]),
      refs: [r.supplierCode],
      updatedAt: r.updatedAt,
    }),
  }),
  recordSource({
    kind: 'spin_allowance',
    label: 'Spin and win progress',
    roles: everyone,
    model: 'spinAllowance',
    changed: 'updatedAt',
    table: { date: 'createdAt' },
    include: { customer: customerInclude },
    build: (a: Row) => ({
      title: `Spin and win: ${a.customer?.name ?? 'a customer'} won ${amount(a.wonCents, a.currency)} of ${amount(a.totalCents, a.currency)}`,
      link: customerLink(a.customer),
      header: lines([
        ['Mode', a.mode],
        ['Customer', customerText(a.customer)],
        ['Won so far', amount(a.wonCents, a.currency)],
        ['Most they can win', amount(a.totalCents, a.currency)],
        ['Spins used', a.spinsUsed],
        ['Market', a.country],
        ['First spun with a number', masked(a.phone)],
        ['Started', day(a.createdAt)],
        ['Last spin', day(a.updatedAt)],
      ]),
      refs: [a.customerId, a.customer?.email, phoneRef(a.phone)],
      updatedAt: a.updatedAt,
    }),
  }),
  recordSource({
    kind: 'promotion_grant',
    label: 'Bonuses paid (welcome, top-up, referral)',
    roles: everyone,
    model: 'promotionGrant',
    changed: 'createdAt',
    table: { status: 'kind', date: 'createdAt' },
    include: { customer: customerInclude },
    build: (g: Row) => ({
      title: `${String(g.kind).replace(/_/g, ' ')} of ${amount(g.amountMinor, g.currency)} to ${g.customer?.name ?? 'a customer'}`,
      link: customerLink(g.customer),
      header: lines([
        ['Mode', g.mode],
        ['Kind', g.kind],
        ['Amount', amount(g.amountMinor, g.currency)],
        ['Customer', customerText(g.customer)],
        ['Signed up on', g.channel],
        ['For', g.sourceId],
        ['Paid', day(g.createdAt)],
      ]),
      refs: [g.customerId, g.customer?.email, g.sourceId],
      updatedAt: g.createdAt,
    }),
  }),
  recordSource({
    kind: 'airtime_line',
    label: 'Airtime exchange collector lines and networks',
    roles: money,
    model: 'airtimeCollectorLine',
    changed: 'updatedAt',
    table: { date: 'createdAt' },
    include: { networkRef: true },
    build: (l: Row) => {
      const n = (l.networkRef ?? {}) as Row;
      return {
        title: `Collector line ${l.label ?? masked(l.number)} on ${n.name ?? l.network} ${l.country} (${l.active ? 'active' : 'off'})`,
        link: '/orders/airtime',
        header: lines([
          ['Network', `${n.name ?? l.network} (${l.country})`],
          ['Active', l.active],
          ['Airtime believed on it', amount(l.balanceMinor, n.currency)],
          ['Received today', `${amount(l.receivedTodayMinor, n.currency)} of ${amount(l.dailyReceiveMinor, n.currency)}`],
          ['Sent today', `${amount(l.sentTodayMinor, n.currency)} of ${amount(l.dailySendMinor, n.currency)}`],
          ['Network rates', n.sellRateBps !== undefined ? `sellers get ${bps(n.sellRateBps)}, buyers pay ${bps(n.buyRateBps)}, resellers’ cut capped at ${bps(n.resellerCapBps)}` : null],
          ['Network limits', n.minAmountMinor !== undefined ? `${amount(n.minAmountMinor, n.currency)} to ${amount(n.maxAmountMinor, n.currency)} a trade, ${amount(n.sellerDailyMinor, n.currency)} a seller a day, sellers paid after ${n.creditHoldHours} hours` : null],
          ['Network on', n.enabled],
        ]),
        refs: [phoneRef(l.number), l.network],
        updatedAt: l.updatedAt,
      };
    },
  }),
  recordSource({
    kind: 'gift_card_sell_offer',
    label: 'Gift cards Prestmit buys (sell rates)',
    roles: everyone,
    model: 'giftCardSellOffer',
    changed: 'updatedAt',
    table: { date: 'updatedAt' },
    build: (o: Row) => ({
      title: `Sell offer: ${o.name} (${o.countryLabel}, ${o.form})${o.enabled && o.available ? '' : ', off'}`,
      link: null,
      header: lines([
        ['Mode', o.mode],
        ['Card', `${o.name}, ${o.categoryName}`],
        ['Brand', o.brand],
        ['Country', o.countryLabel],
        ['Form', o.form],
        ['Prestmit’s rate', String(o.rate)],
        ['Least value', o.minimum],
        ['BitoCard’s own margin on it', bps(o.marginBps)],
        ['On', o.enabled && o.available],
        ['Last seen at Prestmit', day(o.seenAt)],
      ]),
      refs: [o.providerCardId, o.brand],
      updatedAt: o.updatedAt,
    }),
  }),
  recordSource({
    kind: 'api_key',
    label: 'Resellers’ API keys',
    roles: everyone,
    model: 'apiKey',
    changed: 'createdAt',
    recheckDays: 30,
    table: { date: 'createdAt' },
    include: { reseller: { select: { name: true } }, store: { select: { name: true, subdomain: true } } },
    build: (k: Row) => ({
      title: `API key ${k.name} (${k.prefix}…) of ${k.reseller?.name ?? 'a reseller'}${k.revokedAt ? ', revoked' : ''}`,
      link: `/resellers/${k.resellerId}`,
      header: lines([
        ['Reseller', k.reseller?.name],
        ['Store', k.store ? `${k.store.name} (${k.store.subdomain})` : null],
        ['Mode', k.mode],
        ['Starts with', `${k.prefix}…`],
        ['Scopes', k.scopes],
        ['Last used', day(k.lastUsedAt)],
        ['Expires', day(k.expiresAt)],
        ['Revoked', day(k.revokedAt)],
        ['Created', day(k.createdAt)],
      ]),
      refs: [k.prefix, k.resellerId],
      updatedAt: k.revokedAt ?? k.createdAt,
    }),
  }),
  recordSource({
    kind: 'webhook_endpoint',
    label: 'Resellers’ webhook endpoints',
    roles: everyone,
    model: 'webhookEndpoint',
    changed: 'createdAt',
    recheckDays: 30,
    table: { status: 'status', date: 'createdAt' },
    include: { reseller: { select: { name: true } }, store: { select: { name: true, subdomain: true } } },
    build: (w: Row) => ({
      title: `Webhook endpoint ${w.url} of ${w.reseller?.name ?? 'a reseller'} (${w.status})`,
      link: `/resellers/${w.resellerId}`,
      header: lines([
        ['Reseller', w.reseller?.name],
        ['Store', w.store ? `${w.store.name} (${w.store.subdomain})` : null],
        ['Mode', w.mode],
        ['Status', w.status],
        ['Events', w.events],
        ['Failing since', day(w.failingSince)],
        ['Switched off', w.disabledAt ? `${day(w.disabledAt)}${w.disabledReason ? ` (${w.disabledReason})` : ''}` : null],
        ['Description', said(w.description, 200)],
        ['Created', day(w.createdAt)],
      ]),
      refs: [w.url, w.resellerId],
      updatedAt: w.disabledAt ?? w.createdAt,
    }),
  }),
  recordSource({
    kind: 'pricing_rule',
    label: 'Pricing rules',
    roles: money,
    model: 'pricingRule',
    changed: 'updatedAt',
    table: { status: 'kind', date: 'updatedAt' },
    build: (r: Row) => {
      const scope = [r.countryCode ?? 'every market', r.category ?? 'every category', r.supplierCode ? `supplier ${r.supplierCode}` : null, r.productId ? `product ${r.productId}` : null].filter(Boolean).join(', ');
      return {
        title: `Pricing rule: ${scope} (${r.kind})`,
        link: '/catalog/pricing',
        header: lines([
          ['Applies to', scope],
          ['Scheme', r.kind],
          ['BitoCard’s markup', bps(r.marginBps)],
          ['Resellers’ share of the supplier’s discount', bps(r.resellerShareBps)],
          ['Fixed discount to resellers (older rules)', r.resellerDiscountBps ? bps(r.resellerDiscountBps) : null],
          ['Fixed price', amount(r.fixedMinor, r.fixedCurrency)],
          ['Changed', day(r.updatedAt)],
        ]),
        refs: [r.supplierCode, r.productId],
        updatedAt: r.updatedAt,
      };
    },
  }),
  recordSource({
    kind: 'fee_rule',
    label: 'Platform fee rules',
    roles: money,
    model: 'feeRule',
    changed: 'updatedAt',
    table: { status: 'kind', date: 'updatedAt' },
    build: (r: Row) => ({
      title: `Fee rule: ${r.kind} for ${r.countryCode ?? 'every market'}${r.category ? `, ${r.category}` : ''}`,
      link: '/settings/fees',
      header: lines([
        ['Fee', r.kind],
        ['Market', r.countryCode ?? 'every market'],
        ['Category', r.category ?? 'every category'],
        ['Rate', `${(Number(r.ratePpb) / 10_000_000).toFixed(7).replace(/\.?0+$/, '')}%`],
        ['Least fee (minor units)', r.minFeeMinor !== null && r.minFeeMinor !== undefined ? String(r.minFeeMinor) : null],
        ['Changed', day(r.updatedAt)],
      ]),
      refs: [r.scopeKey],
      updatedAt: r.updatedAt,
    }),
  }),
  recordSource({
    kind: 'tax_rate',
    label: 'Tax rates',
    roles: money,
    model: 'taxRate',
    idField: 'countryCode',
    changed: 'updatedAt',
    table: { date: 'updatedAt' },
    build: (t: Row) => ({
      title: `Tax in ${t.countryCode}: ${t.name} ${bps(t.rateBps)}${t.confirmed ? '' : ' (not confirmed)'}`,
      link: `/settings/markets?country=${t.countryCode}`,
      header: lines([
        ['Tax', t.name],
        ['Rate', bps(t.rateBps)],
        ['Prices include it', t.pricesIncludeTax],
        ['Confirmed by finance', t.confirmed],
        ['Changed', day(t.updatedAt)],
      ]),
      refs: [t.countryCode],
      updatedAt: t.updatedAt,
    }),
  }),
  recordSource({
    kind: 'brand',
    label: 'Brands',
    roles: everyone,
    model: 'brand',
    idField: 'slug',
    changed: 'updatedAt',
    table: { date: 'updatedAt' },
    build: (b: Row) => ({
      title: `Brand ${b.name} (${b.slug})${b.visible ? '' : ', hidden'}`,
      link: '/catalog/brands',
      header: lines([
        ['Company', b.company],
        ['Shown on the stores', b.visible],
        ['Featured', b.featured || null],
        ['Tags', b.tags],
        ['Also searched as', b.aliases],
        ['Has a logo', Boolean(b.logoUrl)],
        ['Has card art', Boolean(b.imageUrl)],
        ['Description', said(b.description, 400)],
      ]),
      refs: [b.slug],
      updatedAt: b.updatedAt,
    }),
  }),
  recordSource({
    kind: 'card',
    label: 'Virtual cards',
    roles: everyone,
    model: 'card',
    changed: 'updatedAt',
    table: { status: 'status', date: 'createdAt' },
    include: {
      cardholder: { select: { status: true, statusReason: true, ownerKind: true, customerReference: true, reference: true, customer: customerInclude } },
      reseller: { select: { name: true, house: true } },
      movements: { orderBy: { createdAt: 'desc' }, take: 5, select: { kind: true, status: true, amountMinor: true, feeMinor: true, reference: true, lastError: true, createdAt: true } },
      transactions: { orderBy: { createdAt: 'desc' }, take: 10, select: { kind: true, status: true, amountMinor: true, merchantName: true, declineReason: true, createdAt: true } },
      disputes: { orderBy: { createdAt: 'desc' }, take: 5, select: { reason: true, status: true, amountMinor: true, reference: true, issuerDisputeId: true, note: true, createdAt: true } },
    },
    // Only the last four digits: a card number, CVV or expiry date never reaches the index (none is ever stored).
    build: (c: Row) => ({
      title: `Virtual card •••• ${c.last4 ?? '????'} of ${c.cardholder?.customer?.name ?? c.cardholder?.customerReference ?? 'a cardholder'} (${c.status})`,
      link: `/orders/cards/${c.id}`,
      header: lines([
        ['Mode', c.mode],
        ['Status', c.statusReason ? `${c.status}: ${said(c.statusReason, 200)}` : c.status],
        ['Card', `${c.brand ?? 'card'} •••• ${c.last4 ?? '????'}${c.expMonth ? `, expires ${String(c.expMonth).padStart(2, '0')}/${c.expYear}` : ''}`],
        ['Balance (mirror)', amount(c.balanceMinor, c.currency)],
        ['Holder', customerText(c.cardholder?.customer) ?? (c.cardholder?.customerReference ? `API customer ${c.cardholder.customerReference}` : null)],
        ['Holder check', c.cardholder ? `${c.cardholder.status}${c.cardholder.statusReason ? `: ${said(c.cardholder.statusReason, 200)}` : ''}` : null],
        ['Through', c.reseller?.house ? 'bitocard.com' : c.reseller?.name],
        ['Frozen by', c.frozenBy],
        ['Declines', c.declineCount],
        ['Made', day(c.createdAt)],
        ['Terminated', day(c.terminatedAt)],
      ]),
      body: [
        ...(c.movements ?? []).map((m: Row) => `${day(m.createdAt)} ${m.kind} ${amount(m.amountMinor, 'USD')} (${m.status})${m.lastError ? `: ${said(m.lastError, 120)}` : ''}`),
        ...(c.transactions ?? []).map((t: Row) => `${day(t.createdAt)} ${t.kind} ${amount(t.amountMinor, 'USD')} at ${t.merchantName ?? 'a merchant'} (${t.status})${t.declineReason ? `: ${said(t.declineReason, 120)}` : ''}`),
        ...(c.disputes ?? []).map((d: Row) => `${day(d.createdAt)} dispute (${d.reason}) of ${amount(d.amountMinor, 'USD')}: ${d.status}${d.note ? `, ${said(d.note, 120)}` : ''}`),
      ],
      refs: [c.reference, c.issuerCardId, c.cardholder?.reference, c.cardholder?.customer?.email, c.cardholder?.customerReference, ...(c.movements ?? []).map((m: Row) => m.reference), ...(c.disputes ?? []).flatMap((d: Row) => [d.reference, d.issuerDisputeId])],
      updatedAt: c.updatedAt,
    }),
  }),
  recordSource({
    kind: 'implementation_guide',
    label: 'Implementation guides (published in SHQ)',
    roles: everyone,
    model: 'implementationGuide',
    idField: 'key',
    changed: 'publishedAt',
    // Only what resellers see; BitoCard's default text (before anything is published) Helen reads with read_guide.
    where: { publishedAt: { not: null } },
    build: (g: Row) => {
      const content = (g.published ?? {}) as Row;
      const steps = Array.isArray(content.steps) ? (content.steps as Row[]) : [];
      return {
        title: `Implementation guide: ${content.title ?? g.key} (version ${g.version})`,
        link: `/helen/guides/${g.key}`,
        header: lines([
          ['Guide', g.key],
          ['Version', g.version],
          ['Published', day(g.publishedAt)],
          ['Draft waiting', g.draftUpdatedAt ? `${day(g.draftUpdatedAt)} by ${g.draftBy ?? 'an admin'}` : null],
        ]),
        body: [said(content.intro, 600), ...steps.map((step, n) => `Step ${n + 1}, ${step.title}: ${said(step.summary, 200)} ${said(step.body, 1500)}${Array.isArray(step.shows) && step.shows.length ? ` On screen: ${said(step.shows.join(' '), 800)}` : ''}`)],
        refs: [g.key],
        updatedAt: g.publishedAt,
      };
    },
  }),
];

// -- The guides ------------------------------------------------------------------------------------------------------

/** The repository's root: the guides are AGENTS.md, PLANS.md and docs/ (copied into the API's image). */
export const guidesRoot = () => process.env.HELEN_GUIDES_DIR || fileURLToPath(new URL('../../../../', import.meta.url));

/** The guide files: AGENTS.md, PLANS.md and the Markdown in docs/ (not its designs). */
export function guideFiles(root = guidesRoot()) {
  const files: string[] = [];
  for (const name of ['AGENTS.md', 'PLANS.md']) {
    try {
      if (statSync(join(root, name)).isFile()) files.push(join(root, name));
    } catch {
      // Not in this copy (a slimmer image): the rest is still read.
    }
  }
  try {
    for (const name of readdirSync(join(root, 'docs')).sort()) if (name.endsWith('.md')) files.push(join(root, 'docs', name));
  } catch {
    // No docs folder here.
  }
  // The public reseller documentation (docs.bitocard.com's guides), as resellers read it.
  try {
    for (const name of readdirSync(join(root, 'apps', 'docs', 'content')).sort()) if (name.endsWith('.md')) files.push(join(root, 'apps', 'docs', 'content', name));
  } catch {
    // Not in this copy.
  }
  return files;
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/**
 * A guide as sections: each heading's text (with the headings above it as its title), split into pieces of about
 * `chunkChars`. Long bullet lists stay whole lines where they fit.
 */
export function guideSections(path: string, text: string, root = guidesRoot()): HelenDoc[] {
  const file = relative(root, path).replace(/\\/g, '/');
  const docs: HelenDoc[] = [];
  const trail: string[] = [];
  let body: string[] = [];
  const seen = new Map<string, number>();
  const flush = () => {
    if (!body.some(line => line.trim())) return;
    const title = `${file} › ${trail.length ? trail.join(' › ') : 'Introduction'}`;
    const base = `${file}#${slug(trail.join(' ')) || 'intro'}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    docs.push({ sourceId: n ? `${base}-${n}` : base, title, link: null, parts: chunkLines([title], body.map(line => redact(line))), refs: [], updatedAt: null });
    body = [];
  };
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^(#{1,4})\s+(.*)$/.exec(line);
    if (match) {
      flush();
      const level = match[1].length;
      trail.splice(level - 1);
      trail[level - 1] = match[2].trim();
      continue;
    }
    body.push(line);
  }
  flush();
  return docs;
}

/** Every guide section, and a fingerprint of all of them (the guides change only with a deploy). */
export function readGuides(root = guidesRoot()) {
  const files = guideFiles(root);
  const texts = files.map(file => readFileSync(file, 'utf8'));
  return { hash: fingerprint(...files.map((file, n) => `${relative(root, file)}\n${texts[n]}`)), docs: files.flatMap((file, n) => guideSections(file, texts[n], root)) };
}

export const guideSource = { kind: 'guide', label: 'Guides (AGENTS.md, PLANS.md, docs, the reseller docs)', roles: everyone } as const;

export const allSourceKinds = [guideSource.kind, ...recordSources.map(source => source.kind)];
export const sourceFor = (kind: string) => recordSources.find(source => source.kind === kind);
