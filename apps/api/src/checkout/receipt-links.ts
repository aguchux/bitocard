import { createHmac, timingSafeEqual } from 'node:crypto';

/** What a receipt link may name: an order (checkout), a wallet top-up or a bank deposit. */
export const receiptKinds = ['orders', 'top-ups', 'bank-deposits'] as const;
export type ReceiptLinkKind = (typeof receiptKinds)[number];
export type ReceiptLinkClaim = { kind: ReceiptLinkKind; id: string; sessionId: string; expires: number };

/** Long enough for the phone's browser to open it, short enough that a shared link soon stops working. */
export const receiptLinkLifetimeMs = 5 * 60_000;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sign = (key: string, body: string) => createHmac('sha256', key).update(`customer-receipt-link:${body}`).digest('base64url');

/**
 * A link for the app to open a receipt PDF in the phone's browser, which cannot send the customer's session header:
 * `bcr_<kind>.<id>.<session>.<expires>.<signature>`, signed with ENCRYPTION_KEY and never stored. It names the session
 * that asked, so signing out ends it, and the receipt is still checked to be that customer's when it is opened.
 */
export function receiptLinkToken(key: string, claim: Omit<ReceiptLinkClaim, 'expires'>, now = Date.now()) {
  const expires = now + receiptLinkLifetimeMs;
  const body = `${claim.kind}.${claim.id}.${claim.sessionId}.${expires}`;
  return { token: `bcr_${body}.${sign(key, body)}`, expires_at: new Date(expires).toISOString() };
}

export function readReceiptLinkToken(key: string, token: string, now = Date.now()): ReceiptLinkClaim | null {
  if (!token.startsWith('bcr_')) return null;
  const parts = token.slice(4).split('.');
  if (parts.length !== 5) return null;
  const [kind, id, sessionId, expiresText, signature] = parts as [string, string, string, string, string];
  const expires = Number(expiresText);
  if (!(receiptKinds as readonly string[]).includes(kind) || !uuid.test(id) || !uuid.test(sessionId) || !/^\d{13}$/.test(expiresText) || expires < now) return null;
  const expected = sign(key, `${kind}.${id}.${sessionId}.${expiresText}`);
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  return { kind: kind as ReceiptLinkKind, id, sessionId, expires };
}
