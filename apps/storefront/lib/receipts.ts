/**
 * Receipts customers can download: every paid order (a receipt once delivered, else a payment receipt), every top-up
 * that reached the wallet, and every credited bank deposit. Links go through this site's own `/api/receipts/…`.
 * Safe in client bundles.
 */
export type ReceiptKind = "orders" | "top-ups" | "bank-deposits";

const apiPaths: Record<ReceiptKind, (id: string) => string> = {
  orders: id => `/v1/store/checkouts/${id}/receipt.pdf`,
  "top-ups": id => `/v1/store/wallet/top-ups/${id}/receipt.pdf`,
  "bank-deposits": id => `/v1/store/wallet/bank-deposits/${id}/receipt.pdf`,
};

export function receiptApiPath(kind: ReceiptKind, id: string): string | null {
  return Object.hasOwn(apiPaths, kind) ? apiPaths[kind](encodeURIComponent(id)) : null;
}

export const receiptHref = (kind: ReceiptKind, id: string) => `/api/receipts/${kind}/${encodeURIComponent(id)}`;

/** An order has a receipt once it is paid: delivered (a receipt), on its way or refunded (a payment receipt). */
export const orderHasReceipt = (status: string) => ["paid", "completed", "refund_pending", "refunded"].includes(status);

export const orderReceiptLabel = (status: string) => (status === "completed" ? "Download receipt" : "Download payment receipt");
