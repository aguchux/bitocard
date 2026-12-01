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
