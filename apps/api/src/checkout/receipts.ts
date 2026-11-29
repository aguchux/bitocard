import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';

/** BitoCard's "b" mark (a copy of the apps' `bitocard-mark.png`), drawn at the top of BitoCard's own stores' receipts. */
let bitocardMark: Buffer | null | undefined;
const markImage = () => {
  if (bitocardMark === undefined) {
    try {
      bitocardMark = readFileSync(new URL('../../assets/bitocard-mark.png', import.meta.url));
    } catch {
      bitocardMark = null;
    }
  }
  return bitocardMark;
};

/**
 * Customers' receipts. Every paid purchase has one, and every wallet top-up that was credited has a payment receipt:
 * - `receipt`: a delivered order, numbered from the order's receipt number, sold by Bitocard Digital Store (or the
 *   store, for a reseller's own supplier), with no company number or address (the owner's choice);
 * - `payment_receipt`: money received but no delivered order to show (on its way, refunded after failing, or a top-up).
 * Only what the customer paid is shown: never wholesale, margins or suppliers.
 */
export type CustomerReceipt = {
  object: 'customer_receipt';
  kind: 'receipt' | 'payment_receipt';
  number: string;
  issued_at: string;
  mode: 'test' | 'live';
  status: 'paid' | 'delivered' | 'refund_pending' | 'refunded' | 'credited';
  seller: { name: string; company_number: string | null; company_number_label: string | null; registered_address: string | null };
  sold_through: string;
  /** `bitocard` on BitoCard's own stores (bitocard.com and the app), whose receipts carry BitoCard's logo; resellers' stores show their name. */
  logo: 'bitocard' | null;
  customer: { name: string; email: string };
  items: Array<{ description: string; detail: string | null; quantity: number; unit_price: number; amount: number }>;
  currency: string;
  subtotal: number;
  tax: { name: string; amount: number } | null;
  total: number;
  paid: { method: string; amount: number; currency: string; reference: string; paid_at: string };
  refund: { amount: number; currency: string; refunded_at: string | null } | null;
  /** What the customer may want to keep with it: the order, top-up or deposit it is for. */
  for: { type: 'order' | 'top_up' | 'bank_deposit'; id: string };
};

/** Who the receipt says sold it: Bitocard Digital Store, or the store itself for its own supplier's products. */
export const receiptSellerName = 'Bitocard Digital Store';

export const sellerOfRecord = (own: { store: string } | null): CustomerReceipt['seller'] => ({
  name: own ? own.store : receiptSellerName,
  company_number: null,
  company_number_label: null,
  registered_address: null,
});

/** A payment receipt's number when there is no order receipt number: the record's own ID, short and readable. */
export const paymentReceiptNumber = (prefix: string, id: string) => `${prefix}-${id.replaceAll('-', '').slice(0, 10).toUpperCase()}`;

export const receiptFileName = (receipt: Pick<CustomerReceipt, 'kind' | 'number'>) =>
  `${receipt.kind === 'receipt' ? 'receipt' : 'payment-receipt'}-${receipt.number.replace(/[^A-Za-z0-9-]/g, '')}.pdf`;

/** Amounts are hundredths of the currency throughout BitoCard; shown with the currency's own decimal places. */
const money = (amount: number, currency: string) => {
  let digits = 2;
  try {
    digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    // An unknown code: two places.
  }
  return `${currency} ${(amount / 100).toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';

const statusText: Record<CustomerReceipt['status'], string> = {
  paid: 'Paid. Your order is on its way.',
  delivered: 'Paid and delivered.',
  refund_pending: 'Paid. The order could not be delivered, and your refund is on its way.',
  refunded: 'Paid, then refunded in full.',
  credited: 'Paid and added to your wallet.',
};

/** The receipt as an A4 PDF: the store, who sold it, the customer, the lines, the totals and how it was paid. */
export function receiptPdf(receipt: CustomerReceipt): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${receipt.kind === 'receipt' ? 'Receipt' : 'Payment receipt'} ${receipt.number}`, Author: receipt.sold_through } });
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const navy = '#070f4c';
    const muted = '#5b6488';
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;

    const mark = receipt.logo === 'bitocard' ? markImage() : null;
    if (mark) {
      // The logo lockup: the "b" mark, then "Bito" in navy and "card" in pink.
      const top = doc.y;
      doc.image(mark, left, top, { height: 34 });
      doc.font('Helvetica-Bold').fontSize(22).fillColor(navy).text('Bito', left + 42, top + 6, { continued: true }).fillColor('#ff2382').text('card');
      doc.font('Helvetica').fontSize(9).fillColor(muted).text(receiptSellerName, left + 42, doc.y);
      doc.x = left;
      doc.y = Math.max(doc.y, top + 40);
    } else {
      doc.font('Helvetica-Bold').fontSize(18).fillColor(navy).text(receipt.sold_through, left, doc.y);
    }
    if (receipt.mode === 'test') doc.font('Helvetica-Bold').fontSize(10).fillColor('#b45309').text('SANDBOX: no money was taken');
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(navy).text(receipt.kind === 'receipt' ? 'Receipt' : 'Payment receipt');
    doc.font('Helvetica').fontSize(10).fillColor('#333');
    doc.text(`Number: ${receipt.number}`);
    doc.text(`Issued: ${when(receipt.issued_at)}`);
    doc.text(statusText[receipt.status]);
    doc.moveDown(0.8);

    const columnTop = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(muted).text('SOLD BY', left, columnTop);
    doc.font('Helvetica').fontSize(10).fillColor('#333').text(receipt.seller.name, left, doc.y, { width: width / 2 - 10 });
    if (receipt.seller.company_number) doc.text(`${receipt.seller.company_number_label} ${receipt.seller.company_number}`, { width: width / 2 - 10 });
    if (receipt.seller.registered_address) doc.text(receipt.seller.registered_address, { width: width / 2 - 10 });
    const leftBottom = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(muted).text('BILLED TO', left + width / 2, columnTop);
    doc.font('Helvetica').fontSize(10).fillColor('#333').text(receipt.customer.name, left + width / 2, doc.y, { width: width / 2 });
    doc.text(receipt.customer.email, { width: width / 2 });
    doc.y = Math.max(leftBottom, doc.y);
    doc.moveDown(1.2);

    const columns = [
      { label: 'Description', x: left, width: width - 220, align: 'left' as const },
      { label: 'Qty', x: left + width - 220, width: 40, align: 'right' as const },
      { label: 'Unit price', x: left + width - 175, width: 85, align: 'right' as const },
      { label: 'Amount', x: left + width - 85, width: 85, align: 'right' as const },
    ];
    let y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(muted);
    for (const column of columns) doc.text(column.label, column.x, y, { width: column.width, align: column.align });
    y = doc.y + 4;
    doc.moveTo(left, y).lineTo(left + width, y).strokeColor('#d6d9e6').stroke();
    y += 6;
    for (const item of receipt.items) {
      doc.font('Helvetica').fontSize(10).fillColor('#222');
      doc.text(item.description, columns[0].x, y, { width: columns[0].width });
      const descriptionBottom = item.detail ? (doc.fontSize(9).fillColor(muted).text(item.detail, columns[0].x, doc.y, { width: columns[0].width }), doc.y) : doc.y;
      doc.font('Helvetica').fontSize(10).fillColor('#222');
      doc.text(String(item.quantity), columns[1].x, y, { width: columns[1].width, align: 'right' });
      doc.text(money(item.unit_price, receipt.currency), columns[2].x, y, { width: columns[2].width, align: 'right' });
      doc.text(money(item.amount, receipt.currency), columns[3].x, y, { width: columns[3].width, align: 'right' });
      y = Math.max(descriptionBottom, doc.y) + 6;
    }
    doc.moveTo(left, y).lineTo(left + width, y).strokeColor('#d6d9e6').stroke();
    y += 8;

    const total = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10).fillColor(bold ? navy : '#333');
      doc.text(label, left + width - 260, y, { width: 170, align: 'right' });
      doc.text(value, left + width - 85, y, { width: 85, align: 'right' });
      y = doc.y + 4;
    };
    if (receipt.tax) total('Subtotal', money(receipt.subtotal, receipt.currency));
    if (receipt.tax) total(receipt.tax.name, money(receipt.tax.amount, receipt.currency));
    total('Total', money(receipt.total, receipt.currency), true);
    if (receipt.paid.currency !== receipt.currency) total('Charged', money(receipt.paid.amount, receipt.paid.currency));
    if (receipt.refund) total('Refunded', `-${money(receipt.refund.amount, receipt.refund.currency)}`);

    doc.y = y + 16;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(muted).text('PAYMENT', left, doc.y);
    doc.font('Helvetica').fontSize(10).fillColor('#333');
    doc.text(`Paid with ${receipt.paid.method} on ${when(receipt.paid.paid_at)}`, left);
    doc.text(`Payment reference: ${receipt.paid.reference}`);
    if (receipt.refund?.refunded_at) doc.text(`Refunded on ${when(receipt.refund.refunded_at)}`);

    doc.moveDown(2);
    doc.font('Helvetica').fontSize(8).fillColor(muted).text(
      receipt.kind === 'receipt'
        ? 'Keep this receipt for your records. Prices include any tax shown.'
        : 'This confirms the payment we received. A delivered order also has its own receipt.',
      left,
      doc.y,
      { width },
    );
    doc.end();
  });
}

/** A payment receipt for money added to a customer's wallet: a card or mobile money top-up, a transfer or a bank deposit. */
export function walletReceipt(input: {
  type: 'top_up' | 'bank_deposit';
  id: string;
  number: string;
  mode: 'test' | 'live';
  country: string | null;
  store: string;
  /** Sold on one of BitoCard's own stores: its receipt carries BitoCard's logo. */
  house: boolean;
  customer: { name: string; email: string };
  currency: string;
  amount: number;
  method: string;
  charged: { amount: number; currency: string } | null;
  reference: string;
  paidAt: Date;
}): CustomerReceipt {
  const description = input.type === 'bank_deposit' ? 'Bank deposit to your wallet' : `Wallet top-up (${input.currency})`;
  return {
    object: 'customer_receipt',
    kind: 'payment_receipt',
    number: input.number,
    issued_at: input.paidAt.toISOString(),
    mode: input.mode,
    status: 'credited',
    seller: sellerOfRecord(null),
    sold_through: input.store,
    logo: input.house ? 'bitocard' : null,
    customer: input.customer,
    items: [{ description, detail: null, quantity: 1, unit_price: input.amount, amount: input.amount }],
    currency: input.currency,
    subtotal: input.amount,
    tax: null,
    total: input.amount,
    paid: {
      method: input.method,
      amount: input.charged?.amount ?? input.amount,
      currency: input.charged?.currency ?? input.currency,
      reference: input.reference,
      paid_at: input.paidAt.toISOString(),
    },
    refund: null,
    for: { type: input.type, id: input.id },
  };
}
