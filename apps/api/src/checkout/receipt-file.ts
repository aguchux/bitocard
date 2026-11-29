import type { Response } from 'express';
import { type CustomerReceipt, receiptFileName, receiptPdf } from './receipts.js';

/** Sends a customer's receipt as a PDF download: private, never cached, never sniffed as anything else. */
export async function sendReceipt(res: Response, receipt: CustomerReceipt) {
  const pdf = await receiptPdf(receipt);
  res.set({
    'content-type': 'application/pdf',
    'content-length': String(pdf.length),
    'cache-control': 'no-store, private',
    'content-disposition': `attachment; filename="${receiptFileName(receipt)}"`,
    'x-content-type-options': 'nosniff',
  });
  res.end(pdf);
}
