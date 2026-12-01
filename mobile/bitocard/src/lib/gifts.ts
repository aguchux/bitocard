/**
 * Gifts (docs/BITOCARD_GIFTS_PLAN.md): airtime, data and gift cards a customer sends by a link, paid now from their
 * wallet, claimed by whoever has the link (public) or signed in (private). The shapes the API answers, the words and
 * the rules the screens share, free of React Native so they run under `node --test`. The link is the gift's value:
 * it is shared on purpose, never logged.
 */

export type GiftStatus = 'open' | 'claiming' | 'claimed' | 'failed' | 'expired' | 'cancelled';
export type GiftVisibility = 'public' | 'private';
export type GiftKind = 'airtime' | 'data' | 'gift_card';

/** The sender's gift (`/v1/store/gifts`), with its link. Amounts in minor units. */
export type StoreGift = {
  object: 'gift';
  id: string;
  number: string;
  mode: 'live' | 'test';
  kind: GiftKind;
  visibility: GiftVisibility;
  status: GiftStatus;
  country: string;
  network: string | null;
  product_id: string | null;
  product_name: string | null;
  face_value: number;
  face_currency: string;
  locked: number;
  currency: string;
  /** The price went past what is locked: add this much, or cancel. */
  needs: number | null;
  message: string | null;
  sender_name: string;
  recipient_email: string | null;
  url: string;
  expires_at: string;
  claimed_at: string | null;
  /** Airtime and data: the number in full. Gift cards: the email, masked. */
  claimed_by: { phone: string | null; email: string | null } | null;
  claim_failures: number;
  failure_reason: string | null;
  created_at: string;
};

/** What anyone with the link sees (`/v1/store/gifts/claim/:token`). */
export type GiftClaimView = {
  object: 'gift_claim_view';
  kind: GiftKind;
  visibility: GiftVisibility;
  status: GiftStatus;
  country: string;
  network: string | null;
  product: { name: string; brand: string } | null;
  face_value: number;
  face_currency: string;
  sender_name: string;
  message: string | null;
  store: { name: string; subdomain: string; logo_url?: string | null; color?: string };
  expires_at: string;
  claimed_at: string | null;
  claimed_by_you: boolean;
  phone: string | null;
  email: string | null;
  needs_funds: boolean;
  failure_reason: string | null;
};

export type GiftOptions = { object: 'gift_options'; available: boolean; kinds: GiftKind[]; visibilities: GiftVisibility[]; terms_version: string; default_expiry_days: number; max_expiry_days: number };
export type GiftPreview = { object: 'gift_preview'; amount: number; currency: string; face_value: number; face_currency: string; expires_at: string; terms_version: string };
export type GiftFundsPreview = { object: 'gift_funds_preview'; amount: number; currency: string };

/** A gift link's token: `bcg_` and 22 URL-safe characters. Anything else is never sent to the API. */
export const giftTokenPattern = /^bcg_[A-Za-z0-9_-]{22}$/;

export const giftStatusText: Record<GiftStatus, string> = {
  open: 'Waiting to be claimed',
  claiming: 'Being sent',
  claimed: 'Claimed',
  failed: 'Could not be delivered',
  expired: 'Ended unclaimed',
  cancelled: 'Cancelled',
};

/** "MTN airtime", "Airtime (any network)", the data plan's or gift card's name. */
export function giftTitle(gift: { kind: GiftKind; network: string | null; product_name?: string | null; product?: { name: string } | null }) {
  const name = gift.product_name ?? gift.product?.name ?? null;
  if (gift.kind === 'gift_card') return name ?? 'Gift card';
  if (gift.kind === 'data') return name ?? `${gift.network?.toUpperCase() ?? ''} data`.trim();
  return gift.network ? `${gift.network.toUpperCase()} airtime` : 'Airtime (any network)';
}

/** What the sender sends with the link: the gift in words and the link, ready for WhatsApp or the share sheet. */
export function giftShareText(gift: Pick<StoreGift, 'kind' | 'network' | 'product_name' | 'url' | 'message'>, amount: string) {
  const what = gift.kind === 'data' ? giftTitle(gift) : `${amount} ${giftTitle(gift)}`;
  return `${gift.message ? `${gift.message}\n\n` : ''}I sent you a gift: ${what}. Claim it here: ${gift.url}`;
}

/** Whether the claim page should keep checking: while the gift's order is on its way. */
export const keepChecking = (view: Pick<GiftClaimView, 'status'> | undefined) => view?.status === 'claiming';

/** Expiry choices offered, kept to the market's longest. */
export const expiryChoices = (max: number) => [1, 3, 7, 14, 30, 60, 90].filter(days => days <= max);

/** A gift's message: what the API refuses, said before sending (links, phone numbers, codes). */
export function giftMessageProblem(message: string) {
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|ng|io|co)\b/i.test(message)) return 'A gift message cannot hold links.';
  if (/\d[\d\s-]{6,}\d/.test(message)) return 'A gift message cannot hold phone numbers or codes.';
  if (/[A-Z0-9]{4,}-[A-Z0-9]{4,}/.test(message)) return 'A gift message cannot hold codes.';
  return null;
}

/**
 * What the claim screen asks: a number (airtime and data), an email (gift cards), or to sign in first (a private gift
 * when signed out). Nothing for a gift that has moved on.
 */
export function claimStep(view: Pick<GiftClaimView, 'kind' | 'visibility' | 'status' | 'needs_funds'>, signedIn: boolean): 'phone' | 'email' | 'sign_in' | 'waiting' | null {
  if (view.status !== 'open') return null;
  if (view.needs_funds) return 'waiting';
  if (view.visibility === 'private' && !signedIn) return 'sign_in';
  return view.kind === 'gift_card' ? 'email' : 'phone';
}
