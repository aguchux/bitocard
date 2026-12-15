import { headers } from "next/headers";
import { servesAppLinks } from "@/lib/app-links";
import { androidPackage, cleanReferralCode, playInstallUrl } from "@/lib/referral-links";
import { savedReferralCode } from "@/lib/referrals";
import { storeSubdomain } from "@/lib/store";

export type AppPlatform = "android" | "ios";

/** Where the get-the-app prompt sends a phone, and which store it is. */
export type AppDownload = { platform: AppPlatform; url: string };

const crawler = /bot|crawler|spider|facebookexternalhit|whatsapp|lighthouse|headless/i;

/**
 * Which phone a browser is on, from its user agent: an Android phone or tablet, or an iPhone, iPod or iPad (iPads that
 * ask for the desktop site say Macintosh and are left alone). Crawlers and link previews never count.
 */
export function phonePlatform(userAgent: string | null | undefined): AppPlatform | null {
  const agent = userAgent ?? "";
  if (!agent || crawler.test(agent)) return null;
  if (/\bAndroid\b/i.test(agent)) return "android";
  if (/\b(iPhone|iPod|iPad)\b/.test(agent)) return "ios";
  return null;
}

/** The app's App Store listing (`BITOCARD_IOS_APP_STORE_URL`, an apps.apple.com address), or null until it is set. */
export function appStoreUrl(env: Record<string, string | undefined> = process.env) {
  const value = env.BITOCARD_IOS_APP_STORE_URL?.trim() ?? "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "apps.apple.com" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The store listing for a phone: Google Play for Android (carrying a saved invitation code as Play's install referrer,
 * so the app fills it in at sign-up), the App Store for iPhones. Null where that store's listing is not set.
 */
export function downloadFor(platform: AppPlatform, referral: string | null, env: Record<string, string | undefined> = process.env): AppDownload | null {
  if (platform === "ios") {
    const url = appStoreUrl(env);
    return url ? { platform, url } : null;
  }
  const appPackage = androidPackage(env);
  if (!appPackage) return null;
  const code = cleanReferralCode(referral);
  if (code) return { platform, url: playInstallUrl(appPackage, code) };
  const url = new URL("https://play.google.com/store/apps/details");
  url.searchParams.set("id", appPackage);
  return { platform, url: url.href };
}

/**
 * Whether this visit gets the get-the-app prompt, and where it leads: only on bitocard.com itself (never a reseller's
 * store, whose customers have no app of ours), only on a phone whose store has the app listed.
 */
export async function currentAppDownload(): Promise<AppDownload | null> {
  const request = await headers();
  if (!servesAppLinks(request.get("host")) || (await storeSubdomain())) return null;
  const platform = phonePlatform(request.get("user-agent"));
  if (!platform) return null;
  return downloadFor(platform, await savedReferralCode());
}

/** Send a gift's path, on bitocard.com and in the app (`/account/gifts/new`, an app link the app opens as Send a gift). */
export const sendGiftPath = "/account/gifts/new";

/**
 * Where a gift's claim page sends someone who wants to send one too, back into the app where we can: an Android phone
 * opens the app's Send a gift (`bitocard://account/gifts/new` as an intent, which goes to Google Play instead when the
 * app is not installed), an iPhone the App Store listing (Open there when installed); anything else, or a phone whose
 * store has no listing, bitocard.com's own Send a gift. Same-site links never open the app, hence the intent.
 */
export function sendGiftHref(platform: AppPlatform | null, env: Record<string, string | undefined> = process.env): string {
  if (platform === "android") {
    const download = downloadFor("android", null, env);
    const appPackage = androidPackage(env);
    if (download && appPackage) {
      return `intent://account/gifts/new#Intent;scheme=bitocard;package=${appPackage};S.browser_fallback_url=${encodeURIComponent(download.url)};end`;
    }
  }
  if (platform === "ios") {
    const download = downloadFor("ios", null, env);
    if (download) return download.url;
  }
  return sendGiftPath;
}

/** The claim page's "send one too" link for this visit: only on bitocard.com itself (null on resellers' stores). */
export async function currentSendGiftHref(): Promise<string | null> {
  const request = await headers();
  if (!servesAppLinks(request.get("host")) || (await storeSubdomain())) return null;
  return sendGiftHref(phonePlatform(request.get("user-agent")));
}
