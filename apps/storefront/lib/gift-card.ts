import type { GiftClaimView } from "./gifts";

/** Money for drawn images: the currency's code, never its sign (Inter's Latin set has no ₦ or ₵): "NGN 2,000". */
export function cardMoney(minor: number, currency: string) {
  const digits = minor % 100 === 0 ? 0 : 2;
  return `${currency} ${(minor / 100).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** What a gift's card says: the amount, what it is, who sent it, their message (cut to fit) and its button. */
export function giftCardLines(gift: Pick<GiftClaimView, "face_value" | "face_currency" | "network" | "sender_name" | "message" | "status"> & Partial<Pick<GiftClaimView, "kind" | "product">>) {
  const ended = gift.status !== "open";
  const message = gift.message && gift.message.length > 70 ? `“${gift.message.slice(0, 68).trimEnd()}…”` : gift.message ? `“${gift.message}”` : null;
  return {
    amount: cardMoney(gift.face_value, gift.face_currency),
    title:
      gift.kind === "gift_card"
        ? (gift.product?.name ?? "Gift card")
        : gift.kind === "data"
          ? `${gift.product?.name ?? `${gift.network?.toUpperCase() ?? ""} data`}`.trim()
          : gift.network
            ? `${gift.network.toUpperCase()} airtime`
            : "Airtime, any network",
    badge: (gift.kind === "gift_card" ? (gift.product?.brand ?? "GC") : (gift.network ?? "GO")).slice(0, 2).toUpperCase(),
    from: `From ${gift.sender_name}`,
    message,
    ended,
    button: gift.status === "claimed" ? "Claimed" : gift.status === "claiming" ? "Being sent" : ended ? "Ended" : "Claim",
  };
}

/** The card's main colour: the store's own (a 6-digit hex colour), else BitoCard's navy. Never anything else reaches the drawing. */
export function giftCardColor(color: string | null | undefined) {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : "#070f4c";
}

/**
 * The store's logo for the card, as a data address: only an https PNG or JPEG under 1 MB, fetched within 3 seconds;
 * otherwise null (the card shows the store's name alone).
 */
export async function giftCardLogo(url: string | null | undefined) {
  if (!url || !/^https:\/\//.test(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "error" });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!response.ok || !["image/png", "image/jpeg"].includes(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 1_000_000) return null;
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

/** bitocard.com's own gifts are Bitocard Gifts, with BitoCard's mark; a reseller's store never shows BitoCard's name. */
export const isBitoGift = (store: { subdomain: string }) => store.subdomain === "bitocard";

/** What the card's pill says: Bitocard Gift on bitocard.com, else the store's plain words. */
export const giftCardTag = (store: { subdomain: string }) => (isBitoGift(store) ? "Bitocard Gift" : "A gift for you");

/**
 * The sender's banner for the card, as a data address: only an https PNG or JPEG under 4 MB, fetched within 4 seconds;
 * otherwise null (the card falls back to the store's colours).
 */
export async function giftCardBackground(url: string | null | undefined) {
  if (!url || !/^https:\/\//.test(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: "error" });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!response.ok || !["image/png", "image/jpeg"].includes(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 4_200_000) return null;
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
