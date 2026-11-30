/**
 * Referral links and sharing, safe on the server and in the browser. A customer's link is `<store>/r/<code>`; opening
 * it keeps the code in `bc_ref` (30 days, this site only) so sign-up fills it in.
 */

/** The cookie holding a referral code from a link opened on this site. */
export const referralCookie = "bc_ref";
export const referralCookieMaxAge = 60 * 60 * 24 * 30;
/** What a referral code may look like (the API makes 8 letters and digits; it reads 4 to 16). */
export const referralCodePattern = /^[A-Za-z0-9]{4,16}$/;

/** The code, upper-cased, or null when it is not one. */
export function cleanReferralCode(value: unknown): string | null {
  const code = typeof value === "string" ? value.trim() : "";
  return referralCodePattern.test(code) ? code.toUpperCase() : null;
}

export type ShareTarget = { key: "whatsapp" | "facebook" | "x" | "telegram" | "email"; label: string; href: string };

/** Where a referral can be shared: each network's own share address, filled with the message and the link. */
export function shareTargets(text: string, link: string): ShareTarget[] {
  const message = encodeURIComponent(text);
  const url = encodeURIComponent(link);
  return [
    { key: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${message}` },
    { key: "facebook", label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${url}` },
    { key: "x", label: "X", href: `https://x.com/intent/post?text=${message}` },
    { key: "telegram", label: "Telegram", href: `https://t.me/share/url?url=${url}&text=${encodeURIComponent(text.replace(link, "").trim())}` },
    { key: "email", label: "Email", href: `mailto:?subject=${encodeURIComponent("Join me on BitoCard")}&body=${message}` },
  ];
}

/** US cents as dollars: 100 is "US$1.00". */
export const usd = (cents: number) => `US$${(cents / 100).toFixed(2)}`;

/** The API's `GET /v1/store/promotions`. */
export type Promotions = {
  object: "promotions";
  welcome: { currency: "USD"; web: number; app: number } | null;
  top_up: { percent: number; max_usd: number | null; starts_at: string | null; ends_at: string | null } | null;
  referral: { currency: "USD"; amount: number } | null;
  countries: string[];
};

/** The API's `GET /v1/store/account/referrals`. */
export type Referrals = {
  object: "referrals";
  code: string;
  link: string;
  share_text: string;
  enabled: boolean;
  reward: { currency: string; amount: number; text: string } | null;
  stats: { visits: number; visits_web: number; visits_app: number; joined: number; rewarded: number; earned: Array<{ currency: string; amount: number }> };
  invited: Array<{ name: string; joined_at: string; channel: "web" | "app" | null; status: "pending" | "confirmed" | "rewarded"; reward: { currency: string; amount: number } | null }>;
};

/** The top-up bonus as a sentence: "Get 5% extra on top-ups until 30 November 2026, up to US$2.00." */
export function topUpBonusText(offer: NonNullable<Promotions["top_up"]>) {
  const until = offer.ends_at ? ` until ${new Date(offer.ends_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}` : "";
  const cap = offer.max_usd ? `, up to ${usd(offer.max_usd)} a top-up` : "";
  return `Get ${offer.percent}% extra on top-ups${until}${cap}.`;
}

/**
 * An Android phone (not a desktop asking for the mobile site, and not a crawler): referral links show these visitors the
 * Get the app page. Phones with the app installed never get here, as Android opens `/r/<code>` in the app itself.
 */
export function isAndroidPhone(userAgent: string | null | undefined) {
  const agent = userAgent ?? "";
  return /\bAndroid\b/i.test(agent) && !/bot|crawler|spider|facebookexternalhit|whatsapp/i.test(agent);
}

/**
 * The app's Play listing carrying the referral code as Play's install referrer (`ref=<code>`, encoded once more as the
 * `referrer` parameter), which the app reads on its first launch so the invitation still counts after installing.
 */
export function playInstallUrl(appPackage: string, code: string) {
  const url = new URL("https://play.google.com/store/apps/details");
  url.searchParams.set("id", appPackage);
  url.searchParams.set("referrer", `ref=${code}`);
  return url.href;
}

/** The app's Android package (`BITOCARD_ANDROID_PACKAGE`, as for the app links), or null until it is set. */
export function androidPackage(env: Record<string, string | undefined> = process.env) {
  const value = env.BITOCARD_ANDROID_PACKAGE?.trim() ?? "";
  return /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(value) ? value : null;
}
