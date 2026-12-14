import { customerApi } from "./customer";

/**
 * Gifts (docs/BITOCARD_GIFTS_PLAN.md): airtime a customer sends by link, paid now from their wallet, claimed by its
 * receiver (a public gift by anyone with the link; a private one signed in at this store). The link's token is the
 * gift's value for a public gift: it is never logged, and its pages are never indexed.
 */
export type GiftStatus = "open" | "claiming" | "claimed" | "failed" | "expired" | "cancelled";
export type GiftVisibility = "public" | "private";
export type GiftKind = "airtime" | "data" | "gift_card";

/** The sender's gift, with its link. */
export type StoreGift = {
  object: "gift";
  id: string;
  number: string;
  mode: "live" | "test";
  kind: GiftKind;
  visibility: GiftVisibility;
  status: GiftStatus;
  country: string;
  network: string | null;
  product_id: string | null;
  /** The data plan or gift card's name. */
  product_name: string | null;
  face_value: number;
  face_currency: string;
  locked: number;
  currency: string;
  /** The price went past what is locked: add this much, or cancel. */
  needs: number | null;
  /** A giveaway (one link, many claims): its claims. Null for a gift to one person. */
  giveaway: Giveaway | null;
  message: string | null;
  /** The sender's banner behind the card (an https image), or null. */
  background_url?: string | null;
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

/** What anyone with the link sees. */
export type GiftClaimView = {
  object: "gift_claim_view";
  kind: GiftKind;
  visibility: GiftVisibility;
  status: GiftStatus;
  country: string;
  network: string | null;
  /** The data plan or gift card (null for any-network airtime). */
  product: { name: string; brand: string } | null;
  face_value: number;
  face_currency: string;
  sender_name: string;
  message: string | null;
  /** The sender's banner behind the card (an https image), or null. */
  background_url?: string | null;
  /** The store's brand for the card and page: its name, logo (https, or null) and main colour. */
  store: { name: string; subdomain: string; logo_url?: string | null; color?: string };
  expires_at: string;
  claimed_at: string | null;
  claimed_by_you: boolean;
  phone: string | null;
  /** Gift cards: where the code went (to whoever claimed it). */
  email: string | null;
  /** The price moved past what was locked: waiting for its sender. */
  needs_funds: boolean;
  failure_reason: string | null;
  giveaway: Giveaway | null;
  /** A gift card giveaway: the claimer also gives their mobile number, confirmed by a texted code (each number claims once). */
  confirm_number?: boolean;
  /** Where that number must be from (the giveaway's market). */
  number_country?: string | null;
  /** Only in the answer to a claim of a giveaway: where this claim stands. */
  your_claim?: "delivered" | "on_its_way" | "failed";
};

/** A giveaway's claims: how many may claim it, places left, delivered so far, and the most each may cost (minor units). */
export type Giveaway = { claims: number; left: number; delivered: number; per_claim: number | null };

export type GiftOptions = { object: "gift_options"; available: boolean; kinds: string[]; visibilities: GiftVisibility[]; terms_version: string; default_expiry_days: number; max_expiry_days: number };
export type GiftPreview = { object: "gift_preview"; amount: number; currency: string; face_value: number; face_currency: string; expires_at: string; terms_version: string; claims?: number; per_claim?: number };

/** The gift token in a claim page's address (`/g/<token>`), for sign-up through it; null for any other address. */
export const giftTokenOf = (path: string | null | undefined) => {
  const match = /^\/g\/(bcg_[A-Za-z0-9_-]{22})$/.exec(path ?? "");
  return match ? match[1]! : null;
};

/** A gift link's token: `bcg_` and 22 URL-safe characters. Anything else is never sent on. */
export const giftTokenPattern = /^bcg_[A-Za-z0-9_-]{22}$/;

export const statusLabels: Record<GiftStatus, string> = {
  open: "Waiting to be claimed",
  claiming: "Being sent",
  claimed: "Claimed",
  failed: "Could not be delivered",
  expired: "Ended unclaimed",
  cancelled: "Cancelled",
};

/** "MTN airtime", "Airtime (any network)", the data plan's or gift card's name. */
export const giftTitle = (gift: { kind?: GiftKind; network: string | null; product_name?: string | null; product?: { name: string } | null }) => {
  const name = gift.product_name ?? gift.product?.name ?? null;
  if (gift.kind === "gift_card") return name ?? "Gift card";
  if (gift.kind === "data") return name ?? `${gift.network?.toUpperCase() ?? ""} data`.trim();
  return gift.network ? `${gift.network.toUpperCase()} airtime` : "Airtime (any network)";
};

export async function giftView(token: string) {
  if (!giftTokenPattern.test(token)) return null;
  const result = await customerApi<GiftClaimView>("GET", `/v1/store/gifts/claim/${token}`);
  return result.ok ? result.data : null;
}

export async function giftOptions() {
  const result = await customerApi<GiftOptions>("GET", "/v1/store/gifts/options");
  return result.ok ? result.data : null;
}

export async function myGifts() {
  const result = await customerApi<{ data: StoreGift[]; has_more: boolean }>("GET", "/v1/store/gifts?limit=50");
  return result.ok ? result.data.data : null;
}

export async function myGift(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const result = await customerApi<StoreGift>("GET", `/v1/store/gifts/${id}`);
  return result.ok ? result.data : null;
}
