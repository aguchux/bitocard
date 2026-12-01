import PDFDocument from 'pdfkit';
import type { ResellerReport } from './reseller-report.service.js';

type Column = { label: string; width: number; align?: 'left' | 'right' };

const navy = '#070f4c';
const muted = '#5b6488';
const rule = '#dbe0f0';

/** Minor units as an amount with its currency code (two decimals; every report currency has them). */
export const money = (minor: number | null, currency: string | null) =>
  minor === null ? '' : `${(minor / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ''}`;
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '—');
const words = (value: string | null | undefined) => (value ? value.replace(/_/g, ' ') : '—');

/**
 * The reseller report as a PDF: BitoCard's header, who it is about and for which period, then each section as a
 * key-value block or a table (column headings repeated on a new page). Lists say when they were cut to the newest rows.
 */
export function resellerReportPdf(report: ResellerReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `Reseller report: ${report.account.name}`, Author: 'BitoCard' } });
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom - 24;
    const ensure = (space: number) => {
      if (doc.y + space > bottom()) doc.addPage();
    };

    const section = (title: string, note?: string) => {
      ensure(60);
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').fontSize(12).fillColor(navy).text(title, left, doc.y);
      if (note) doc.font('Helvetica').fontSize(8.5).fillColor(muted).text(note);
      doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).strokeColor(rule).stroke();
      doc.moveDown(0.5);
    };

    const pairs = (items: Array<[string, string | number | null | undefined]>) => {
      for (const [label, value] of items) {
        ensure(14);
        const y = doc.y;
        doc.font('Helvetica-Bold').fontSize(9).fillColor('#333').text(label, left, y, { width: 150 });
        doc.font('Helvetica').fontSize(9).fillColor('#111').text(value === null || value === undefined || value === '' ? '—' : String(value), left + 155, y, { width: width - 155 });
        doc.moveDown(0.15);
      }
    };

    const table = (columns: Column[], rows: string[][], empty = 'Nothing in this period.') => {
      const scale = width / columns.reduce((sum, c) => sum + c.width, 0);
      const cols = columns.map(c => ({ ...c, width: c.width * scale }));
      const header = () => {
        let x = left;
        const y = doc.y;
        doc.font('Helvetica-Bold').fontSize(8).fillColor(navy);
        for (const c of cols) {
          doc.text(c.label, x + 2, y, { width: c.width - 4, align: c.align ?? 'left' });
          x += c.width;
        }
        doc.y = y + 12;
        doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor(rule).stroke();
        doc.y += 3;
      };
      if (!rows.length) {
        doc.font('Helvetica').fontSize(9).fillColor(muted).text(empty, left, doc.y);
        return;
      }
      ensure(30);
      header();
      for (const row of rows) {
        doc.font('Helvetica').fontSize(7.5);
        const height = Math.max(...row.map((cell, i) => doc.heightOfString(cell || ' ', { width: cols[i].width - 4 }))) + 3;
        if (doc.y + height > bottom()) {
          doc.addPage();
          header();
        }
        const y = doc.y;
        let x = left;
        doc.fillColor('#111');
        row.forEach((cell, i) => {
          doc.text(cell, x + 2, y, { width: cols[i].width - 4, align: cols[i].align ?? 'left' });
          x += cols[i].width;
        });
        doc.y = y + height;
      }
    };

    const cut = (list: { total: number; truncated: boolean; data: unknown[] }) =>
      list.truncated ? `The newest ${list.data.length} of ${list.total.toLocaleString('en-GB')}.` : `${list.total.toLocaleString('en-GB')} in all.`;
    const amounts = (list: Array<{ currency: string; amount: number }>) => (list.length ? list.map(m => money(m.amount, m.currency)).join(' · ') : '—');

    // Heading.
    doc.font('Helvetica-Bold').fontSize(16).fillColor(navy).text('BitoCard', left, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(muted).text('A Golojan Ltd venture · Confidential: for BitoCard staff');
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(navy).text(`Reseller report: ${report.account.name}`);
    const periodText = report.period.from || report.period.to ? `${day(report.period.from)} to ${report.period.to ? day(new Date(new Date(report.period.to).getTime() - 1).toISOString()) : 'today'}` : 'All time';
    doc.font('Helvetica').fontSize(9.5).fillColor('#333').text(`${periodText} · ${report.mode === 'live' ? 'Live' : 'Sandbox'} · generated ${report.generated_at.slice(0, 16).replace('T', ' ')} UTC`);

    const a = report.account;
    section('Account');
    pairs([
      ['Reseller ID', a.id],
      ['Status', words(a.status) + (a.test_account ? ' (test account)' : '')],
      ['Country', a.country],
      ['Account type', words(a.account_type)],
      ['Joined', day(a.created_at)],
      ['Owner', a.owner ? `${a.owner.name} · ${a.owner.email}` : null],
      ['Owner mobile', a.owner?.phone ? `${a.owner.phone}${a.owner.phone_verified ? '' : ' (not confirmed)'}` : null],
      ['Phone at sign-up', a.signup_phone],
      ['Identity verified', a.verified_at ? `${day(a.verified_at)} · ${a.verified_name ?? ''}` : 'No'],
      ['Business verified', a.kyb_verified_at ? `${day(a.kyb_verified_at)} · ${a.registered_name ?? ''} ${a.registration_number ?? ''}` : 'No'],
      ['Business address', a.business_address],
      ['Business phone', a.business_phone],
      ['Credit limit', money(a.credit_limit_cents, 'USD')],
    ]);

    const s = report.summary;
    section('Summary', 'Fundings, sales and payouts that succeeded in the period.');
    pairs([
      ['Fundings', `${s.fundings.count} · ${amounts(s.fundings.amounts)}`],
      ['Orders', `${s.orders.count} · ${Object.entries(s.orders.by_status).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}`],
      ['Sales (completed)', amounts(s.orders.sales)],
      ['Reseller profit', amounts(s.orders.profit)],
      ['Payouts', `${s.payouts.count} · ${amounts(s.payouts.amounts)}`],
      ['Chargebacks', s.chargebacks],
      ['Disputes', s.disputes],
      ['Support tickets', s.tickets],
    ]);

    section('Wallets', 'Balances now.');
    table([{ label: 'Account', width: 3 }, { label: 'Currency', width: 1 }, { label: 'Balance', width: 2, align: 'right' }], report.wallets.map(w => [words(w.kind.replace(/^reseller_/, '')), w.currency, money(w.balance, w.currency)]), 'No wallet yet.');

    section('Team');
    table(
      [{ label: 'Name', width: 2 }, { label: 'Email', width: 3 }, { label: 'Mobile', width: 2 }, { label: 'Role', width: 1 }, { label: '2-step', width: 1 }, { label: 'Last sign-in', width: 1.4 }],
      report.team.map(m => [m.name, m.email, m.phone ? `${m.phone}${m.phone_verified ? '' : ' (unconfirmed)'}` : '—', m.role, m.two_step ?? 'off', day(m.last_sign_in_at)]),
    );

    section('Identity checks');
    table(
      [{ label: 'Started', width: 1.2 }, { label: 'Method', width: 1 }, { label: 'Provider', width: 1 }, { label: 'Status', width: 1 }, { label: 'Verified name', width: 2 }, { label: 'Decided', width: 1.2 }],
      report.identity_checks.map(v => [day(v.created_at), words(v.method), v.provider, words(v.status), v.verified_name ?? v.reason ?? '—', day(v.decided_at)]),
      'No identity check yet.',
    );

    section('Stores and domains');
    table(
      [{ label: 'Store', width: 2 }, { label: 'Address', width: 2 }, { label: 'Status', width: 1 }, { label: 'Template', width: 1.2 }, { label: 'Checkout', width: 0.9 }, { label: 'Domains', width: 2.5 }],
      report.stores.map(st => [st.name, `${st.subdomain}.bitocard.com`, words(st.status), words(st.template), st.checkout_mode, st.domains.map(d => `${d.name} (${words(d.status)})`).join(', ') || '—']),
      'No store yet.',
    );

    section('Fundings', cut(report.fundings));
    table(
      [{ label: 'Date', width: 1.2 }, { label: 'Kind', width: 1.2 }, { label: 'Method', width: 1.6 }, { label: 'Reference', width: 2.2 }, { label: 'Amount', width: 1.6, align: 'right' }, { label: 'Status', width: 1 }],
      report.fundings.data.map(f => [day(f.date), words(f.kind), f.method, f.reference, money(f.amount, f.currency), words(f.status)]),
    );

    section('Orders', cut(report.orders));
    table(
      [{ label: 'Date', width: 1.1 }, { label: 'Product', width: 3 }, { label: 'Qty', width: 0.5, align: 'right' }, { label: 'Price', width: 1.6, align: 'right' }, { label: 'Profit', width: 1.4, align: 'right' }, { label: 'Status', width: 1 }, { label: 'Source', width: 1.2 }],
      report.orders.data.map(o => [day(o.date), `${o.product}${o.store ? ` · ${o.store}` : ''}`, String(o.quantity), money(o.price, o.currency), money(o.profit, o.currency), words(o.status) + (o.needs_review ? ' (review)' : ''), o.customer_reference ?? words(o.source)]),
    );

    section('Payouts', cut(report.payouts));
    table(
      [{ label: 'Date', width: 1.2 }, { label: 'To', width: 2.2 }, { label: 'Reference', width: 2.2 }, { label: 'Amount', width: 1.6, align: 'right' }, { label: 'Status', width: 1 }],
      report.payouts.data.map(p => [day(p.date), p.to, p.reference, money(p.amount, p.currency), words(p.status)]),
    );

    section('Payout accounts');
    table(
      [{ label: 'Kind', width: 1.2 }, { label: 'Bank or network', width: 2 }, { label: 'Account', width: 1 }, { label: 'Name', width: 2.4 }, { label: 'Added', width: 1.2 }, { label: 'Removed', width: 1.2 }],
      report.bank_accounts.map(b => [words(b.kind), b.bank, `••${b.last4}`, b.name, day(b.added_at), day(b.removed_at)]),
      'No payout account.',
    );

    section('Chargebacks', cut(report.chargebacks));
    table(
      [{ label: 'Opened', width: 1.2 }, { label: 'Amount', width: 1.6, align: 'right' }, { label: 'Status', width: 1.2 }, { label: 'Shortfall', width: 1.4, align: 'right' }, { label: 'Reason', width: 3 }],
      report.chargebacks.data.map(c => [day(c.date), money(c.amount, c.currency), words(c.status), money(c.shortfall, c.currency), c.reason ?? '—']),
    );

    section('Disputes', cut(report.disputes));
    table(
      [{ label: 'Opened', width: 1.2 }, { label: 'Number', width: 1.2 }, { label: 'Kind', width: 1.2 }, { label: 'Subject', width: 3.4 }, { label: 'Status', width: 1.2 }, { label: 'Outcome', width: 1.4 }],
      report.disputes.data.map(d => [day(d.date), d.number, words(d.kind), d.subject, words(d.status), words(d.outcome)]),
    );

    section('Support tickets', cut(report.tickets));
    table(
      [{ label: 'Opened', width: 1.2 }, { label: 'Number', width: 1.2 }, { label: 'Subject', width: 3.6 }, { label: 'From', width: 1.2 }, { label: 'Status', width: 1.2 }],
      report.tickets.data.map(t => [day(t.date), t.number, t.subject, words(t.requester), words(t.status)]),
    );

    section('API keys and webhooks');
    table(
      [{ label: 'Key', width: 2 }, { label: 'Prefix', width: 2 }, { label: 'Store', width: 2 }, { label: 'Last used', width: 1.2 }, { label: 'Revoked', width: 1.2 }],
      report.api_keys.map(k => [k.name, `${k.prefix}…`, k.store, day(k.last_used_at), day(k.revoked_at)]),
      'No API key.',
    );
    doc.moveDown(0.4);
    table(
      [{ label: 'Webhook endpoint', width: 4 }, { label: 'Store', width: 2 }, { label: 'Status', width: 1.2 }, { label: 'Events', width: 0.8, align: 'right' }],
      report.webhooks.map(w => [w.url, w.store, words(w.status), String(w.events)]),
      'No webhook endpoint.',
    );

    section('Ledger', `${cut(report.ledger)} Wallet change is what each entry added to or took from the reseller's spendable and withdrawable money.`);
    table(
      [{ label: 'Date', width: 1.1 }, { label: 'Type', width: 1.4 }, { label: 'Description', width: 3.4 }, { label: 'Wallet change', width: 1.6, align: 'right' }],
      report.ledger.data.map(e => [day(e.date), words(e.type), e.description, e.wallet_change ? money(e.wallet_change, e.currency) : '—']),
    );

    section('Activity', cut(report.activity));
    table(
      [{ label: 'When', width: 1.6 }, { label: 'Action', width: 2.6 }, { label: 'On', width: 1 }, { label: 'By', width: 3 }],
      report.activity.data.map(x => [x.date.slice(0, 16).replace('T', ' '), x.action, words(x.target), x.actor]),
    );

    // Page numbers on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      // Written inside the bottom margin, which would otherwise start a new page.
      const y = doc.page.height - doc.page.margins.bottom + 10;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(7.5).fillColor(muted).text(`${report.account.name} · page ${i + 1} of ${range.count}`, left, y, { width, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
