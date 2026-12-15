import PDFDocument from 'pdfkit';
import type { CustomerReport } from './customer-report.js';

type Column = { label: string; width: number; align?: 'left' | 'right' };

const navy = '#070f4c';
const pink = '#e6007e';
const muted = '#5b6488';
const rule = '#dbe0f0';
const green = '#1a7f4b';
const red = '#c0262d';

/** Minor units as an amount with its currency code. */
const money = (minor: number, currency: string) => `${currency} ${(minor / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const amounts = (list: Array<{ currency: string; amount: number }>) => (list.length ? list.map(m => money(m.amount, m.currency)).join(' · ') : '—');
const day = (iso: string) => iso.slice(0, 10);
const statusWords: Record<string, string> = { completed: 'Delivered', paid: 'On its way', awaiting_payment: 'Waiting for payment', refund_pending: 'Refund on its way', refunded: 'Refunded', failed: 'Failed' };

/**
 * The customer's report as a PDF: who and which period, the figures, a bar chart of what they spent, categories and
 * products, money in and out of the wallets, then every order and wallet movement (headings repeated on new pages).
 */
export function customerReportPdf(report: CustomerReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `${report.store} report: ${report.customer.name}`, Author: report.store } });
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
      ensure(70);
      doc.moveDown(0.9);
      doc.font('Helvetica-Bold').fontSize(12).fillColor(navy).text(title, left, doc.y);
      if (note) doc.font('Helvetica').fontSize(8.5).fillColor(muted).text(note);
      doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).strokeColor(rule).stroke();
      doc.moveDown(0.5);
    };

    const table = (columns: Column[], rows: Array<{ cells: string[]; color?: string }>, empty: string) => {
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
        doc.font('Helvetica').fontSize(8);
        const height = Math.max(...row.cells.map((cell, i) => doc.heightOfString(cell || ' ', { width: cols[i].width - 4 }))) + 4;
        if (doc.y + height > bottom()) {
          doc.addPage();
          header();
        }
        const y = doc.y;
        let x = left;
        row.cells.forEach((cell, i) => {
          doc.fillColor(i === row.cells.length - 1 && row.color ? row.color : '#111').text(cell, x + 2, y, { width: cols[i].width - 4, align: cols[i].align ?? 'left' });
          x += cols[i].width;
        });
        doc.y = y + height;
      }
    };

    // Tiles: four figures in a row.
    const tiles = (items: Array<[string, string, string?]>) => {
      ensure(60);
      const gap = 8;
      const w = (width - gap * (items.length - 1)) / items.length;
      const y = doc.y;
      items.forEach(([label, value, color], i) => {
        const x = left + i * (w + gap);
        doc.roundedRect(x, y, w, 48, 6).fillColor('#f3f5fb').fill();
        doc.font('Helvetica').fontSize(8).fillColor(muted).text(label, x + 8, y + 8, { width: w - 16 });
        doc.font('Helvetica-Bold').fontSize(12).fillColor(color ?? navy).text(value, x + 8, y + 24, { width: w - 16 });
      });
      doc.y = y + 58;
      doc.x = left;
    };

    // Heading.
    doc.font('Helvetica-Bold').fontSize(18).fillColor(navy).text(report.store, left, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(muted).text('Your account report');
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(navy).text(report.customer.name);
    doc.font('Helvetica').fontSize(9.5).fillColor('#333').text(`${report.customer.email} · member since ${day(report.customer.member_since)}`);
    doc
      .fontSize(9.5)
      .text(`${report.period.label}: ${day(report.period.from)} to ${day(report.period.to)} · generated ${report.generated_at.slice(0, 16).replace('T', ' ')} UTC${report.mode === 'test' ? ' · SANDBOX' : ''}`);

    section('At a glance');
    const o = report.orders;
    tiles([
      ['Orders', String(o.total)],
      ['Delivered', String(o.successful), green],
      ['Refunded', String(o.refunded)],
      ['Failed', String(o.failed), o.failed ? red : undefined],
    ]);
    tiles([
      ['Spent on delivered orders', amounts(report.spent)],
      ['Refunded to you', amounts(report.refunded)],
      ['Average order', report.average_order ? money(report.average_order.amount, report.average_order.currency) : '—'],
      ['Success rate', report.success_rate_bps === null ? '—' : `${(report.success_rate_bps / 100).toFixed(0)}%`],
    ]);

    // The chart: delivered spend per day or month in the customer's currency.
    const points = report.series;
    const peak = Math.max(0, ...points.map(p => p.spent));
    section(`Spent per ${report.period.bucket}`, `Delivered orders in ${report.currency}.`);
    if (!peak) {
      doc.font('Helvetica').fontSize(9).fillColor(muted).text('Nothing delivered in this period.', left, doc.y);
    } else {
      ensure(140);
      const top = doc.y + 4;
      const height = 110;
      const step = width / points.length;
      const bar = Math.max(1, step * 0.7);
      doc.moveTo(left, top + height).lineTo(left + width, top + height).strokeColor(rule).stroke();
      points.forEach((p, i) => {
        const h = (p.spent / peak) * height;
        if (h > 0) doc.rect(left + i * step + (step - bar) / 2, top + height - h, bar, h).fillColor(pink).fill();
      });
      doc.font('Helvetica').fontSize(7).fillColor(muted);
      doc.text(points[0]!.key, left, top + height + 4);
      doc.text(points.at(-1)!.key, left, top + height + 4, { width, align: 'right' });
      doc.text(`Peak ${money(peak, report.currency)}`, left, top - 2, { width, align: 'right' });
      doc.y = top + height + 18;
      doc.x = left;
    }

    section('What you bought', `Delivered orders in ${report.currency}, by category.`);
    table(
      [{ label: 'Category', width: 3 }, { label: 'Orders', width: 1, align: 'right' }, { label: 'Spent', width: 2, align: 'right' }],
      report.categories.map(c => ({ cells: [c.label, String(c.count), money(c.amount, c.currency)] })),
      'Nothing delivered in this period.',
    );

    section('Most bought');
    table(
      [{ label: 'Product', width: 4 }, { label: 'Orders', width: 1, align: 'right' }, { label: 'Spent', width: 2, align: 'right' }],
      report.top_products.map(p => ({ cells: [p.name, String(p.count), money(p.amount, p.currency)] })),
      'Nothing delivered in this period.',
    );

    section('Your wallets', `Money in: ${amounts(report.wallet.in)} · money out: ${amounts(report.wallet.out)}`);
    table(
      [{ label: 'What', width: 3 }, { label: 'In or out', width: 1 }, { label: 'Times', width: 1, align: 'right' }, { label: 'Amount', width: 2, align: 'right' }],
      report.wallet.by_type.map(t => ({ cells: [t.label, t.direction === 'in' ? 'In' : 'Out', String(t.count), money(t.amount, t.currency)], color: t.direction === 'in' ? green : undefined })),
      'No wallet movements in this period.',
    );
    if (report.wallet.balances.length) {
      doc.moveDown(0.4);
      doc.font('Helvetica').fontSize(9).fillColor('#333').text(`Balances now: ${amounts(report.wallet.balances)}`, left, doc.y);
    }

    const cut = (l: { total: number; data: unknown[] }) => (l.total > l.data.length ? `The newest ${l.data.length} of ${l.total.toLocaleString('en-GB')}.` : `${l.total.toLocaleString('en-GB')} in all.`);

    section('Every order', cut(report.order_list));
    table(
      [{ label: 'Date', width: 1.3 }, { label: 'Product', width: 3.2 }, { label: 'To', width: 2.2 }, { label: 'Amount', width: 1.8, align: 'right' }, { label: 'Status', width: 1.6 }],
      report.order_list.data.map(c => ({
        cells: [day(c.created_at), c.product, c.recipient ?? '—', money(c.amount, c.currency), statusWords[c.status] ?? c.status],
        color: c.outcome === 'successful' ? green : c.outcome === 'failed' ? red : undefined,
      })),
      'No orders in this period.',
    );

    section('Every wallet movement', cut(report.wallet_list));
    table(
      [{ label: 'Date', width: 1.3 }, { label: 'What', width: 2 }, { label: 'Details', width: 4 }, { label: 'Amount', width: 1.9, align: 'right' }],
      report.wallet_list.data.map(w => ({ cells: [day(w.created_at), w.label, w.description, `${w.amount >= 0 ? '+' : '−'}${money(Math.abs(w.amount), w.currency)}`], color: w.amount >= 0 ? green : undefined })),
      'No wallet movements in this period.',
    );

    // Page numbers and the footer on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // Written inside the bottom margin, which would otherwise start a new page.
      const y = doc.page.height - doc.page.margins.bottom + 10;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(7.5).fillColor(muted).text(`${report.store} · ${report.customer.email} · page ${i + 1} of ${range.count}`, left, y, { width, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}
