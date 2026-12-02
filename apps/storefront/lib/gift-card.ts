import { formatFace } from "@bitocard/api-client/storefront";
import type { GiftClaimView } from "./gifts";

/** Money for the card, with the currency's own sign ("₦2,000", "GH₵1.50", "$25"; drawn with Noto Sans where Inter has no sign). */
export function cardMoney(minor: number, currency: string) {
  return formatFace(minor, currency);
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
    /** Who it is from alone, drawn large in the brand's pink under a small "From". */
    sender: gift.sender_name,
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

/** A PNG's or JPEG's width and height from its bytes, or null. */
export function imageSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = bytes.readUInt16BE(at + 2);
    // A start-of-frame segment (not DHT, JPG or DAC) holds the size.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    at += 2 + length;
  }
  return null;
}

/** Where the whole banner sits on the 1200 × 630 card: as big as fits, against the right edge, never cropped. */
export function bannerPlacement(width: number, height: number, card = { width: 1200, height: 630 }) {
  const scale = Math.min(card.width / width, card.height / height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  return { left: card.width - w, top: Math.round((card.height - h) / 2), width: w, height: h };
}

/**
 * The sender's banner for the card, as a data address with its size: only an https PNG or JPEG under 4 MB, fetched
 * within 4 seconds; otherwise null (the card falls back to the store's colours). The card shows it whole.
 */
export async function giftCardBackground(url: string | null | undefined) {
  if (!url || !/^https:\/\//.test(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: "error" });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!response.ok || !["image/png", "image/jpeg"].includes(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 4_200_000) return null;
    const size = imageSize(bytes);
    if (!size || !size.width || !size.height) return null;
    return { src: `data:${type};base64,${bytes.toString("base64")}`, ...size };
  } catch {
    return null;
  }
}

/** The widths a preview may ask for (`?w=`): the whole card scaled, never cropped, always 1200:630. */
const widths = [300, 600, 800, 1200];

/** The asked width, rounded up to the nearest offered one (so each gift has at most four copies in caches); 1200 by default. */
export function previewWidth(asked: string | null) {
  const wanted = Number(asked);
  if (!asked || !Number.isFinite(wanted) || wanted <= 0) return 1200;
  return widths.find(width => width >= wanted) ?? 1200;
}
