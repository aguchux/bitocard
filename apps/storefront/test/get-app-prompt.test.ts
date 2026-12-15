// bitocard.com on a phone suggests BitoCard's app: Google Play for Android, the App Store for iPhones (once listed), never
// on resellers' stores, crawlers or desktops, and never on payment returns; "Continue on the web" is remembered a week.
import { afterEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";

const { phonePlatform, appStoreUrl, downloadFor, currentAppDownload, sendGiftHref, currentSendGiftHref } = await import("@/lib/app-download");
const { quietPage, dismissedRecently } = await import("@/components/store/get-app-prompt");

const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const env = { BITOCARD_ANDROID_PACKAGE: "com.golojan.bitocard.android", BITOCARD_IOS_APP_STORE_URL: "https://apps.apple.com/app/bitocard/id6700000000" };

afterEach(() => vi.unstubAllEnvs());

describe("the get-the-app prompt", () => {
  test("knows Android phones and iPhones, and nothing else", () => {
    expect(phonePlatform(android)).toBe("android");
    expect(phonePlatform(iphone)).toBe("ios");
    expect(phonePlatform(desktop)).toBeNull();
    expect(phonePlatform("Mozilla/5.0 (Linux; Android 10) Googlebot/2.1")).toBeNull();
    expect(phonePlatform("WhatsApp/2.24 (iPhone)")).toBeNull();
    expect(phonePlatform(null)).toBeNull();
  });

  test("leads to the right store, carrying a saved invitation to Play", () => {
    expect(downloadFor("android", null, env)).toEqual({ platform: "android", url: "https://play.google.com/store/apps/details?id=com.golojan.bitocard.android" });
    expect(downloadFor("android", "abcd2345", env)?.url).toBe("https://play.google.com/store/apps/details?id=com.golojan.bitocard.android&referrer=ref%3DABCD2345");
    expect(downloadFor("ios", null, env)).toEqual({ platform: "ios", url: "https://apps.apple.com/app/bitocard/id6700000000" });
    // Not listed yet (or not an App Store address): no prompt.
    expect(downloadFor("ios", null, {})).toBeNull();
    expect(appStoreUrl({ BITOCARD_IOS_APP_STORE_URL: "https://evil.example/app" })).toBeNull();
    expect(downloadFor("android", null, {})).toBeNull();
  });

  test("only on bitocard.com itself, and only on a phone", async () => {
    vi.stubEnv("BITOCARD_ANDROID_PACKAGE", env.BITOCARD_ANDROID_PACKAGE);
    setRequest({ host: "bitocard.com", "user-agent": android });
    expect((await currentAppDownload())?.platform).toBe("android");
    setRequest({ host: "bitocard.com", "user-agent": desktop });
    expect(await currentAppDownload()).toBeNull();
    setRequest({ host: "adastore.bitocard.com", "user-agent": android });
    expect(await currentAppDownload()).toBeNull();
    setRequest({ host: "ada-digital.com", "user-agent": android });
    expect(await currentAppDownload()).toBeNull();
  });

  test("stays away from payment returns and the handoff, and for a week after Continue on the web", () => {
    expect(quietPage("/account/wallet", "?top_up=t1")).toBe(true);
    expect(quietPage("/checkout/return", "?checkout=c1")).toBe(true);
    expect(quietPage("/handoff", "")).toBe(true);
    expect(quietPage("/a/bca_token", "")).toBe(true);
    expect(quietPage("/get-app", "?ref=X")).toBe(true);
    expect(quietPage("/", "")).toBe(false);
    expect(quietPage("/account/wallet", "")).toBe(false);
    const now = Date.now();
    expect(dismissedRecently(String(now - 6 * 24 * 3600 * 1000), now)).toBe(true);
    expect(dismissedRecently(String(now - 8 * 24 * 3600 * 1000), now)).toBe(false);
    expect(dismissedRecently(null, now)).toBe(false);
  });
});

// A gift's claim page: "You too can send gifts on BitoCard" leads claimers back into the app's Send a gift.
describe("the claim page's send-a-gift backlink", () => {
  test("opens the app on Android (Play when it is not installed), the App Store on iPhones, else the web", () => {
    expect(sendGiftHref("android", env)).toBe(
      "intent://account/gifts/new#Intent;scheme=bitocard;package=com.golojan.bitocard.android;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.golojan.bitocard.android;end",
    );
    expect(sendGiftHref("ios", env)).toBe("https://apps.apple.com/app/bitocard/id6700000000");
    expect(sendGiftHref(null, env)).toBe("/account/gifts/new");
    // Not listed in that store yet: bitocard.com's own Send a gift.
    expect(sendGiftHref("android", {})).toBe("/account/gifts/new");
    expect(sendGiftHref("ios", {})).toBe("/account/gifts/new");
  });

  test("only on bitocard.com itself, never a reseller's store", async () => {
    vi.stubEnv("BITOCARD_ANDROID_PACKAGE", env.BITOCARD_ANDROID_PACKAGE);
    setRequest({ host: "bitocard.com", "user-agent": android });
    expect(await currentSendGiftHref()).toMatch(/^intent:\/\/account\/gifts\/new#Intent;scheme=bitocard;/);
    setRequest({ host: "bitocard.com", "user-agent": desktop });
    expect(await currentSendGiftHref()).toBe("/account/gifts/new");
    setRequest({ host: "adastore.bitocard.com", "user-agent": android });
    expect(await currentSendGiftHref()).toBeNull();
    setRequest({ host: "ada-digital.com", "user-agent": android });
    expect(await currentSendGiftHref()).toBeNull();
  });
});
