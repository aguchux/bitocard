// Referrals on bitocard.com: a customer's link (`/r/<code>`) counts the visit, keeps the code in `bc_ref` and opens
// sign-up with it; sign-up sends the code and forgets it; sharing builds each network's own address.
import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ subdomain: null as string | null, cookies: new Map<string, string>(), deleted: [] as string[], calls: [] as Array<{ path: string; body: unknown }> }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-real-ip": "203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name) } : undefined),
    set: (name: string, value: string) => state.cookies.set(name, value),
    delete: (name: string) => {
      state.deleted.push(name);
      state.cookies.delete(name);
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/store", () => ({ storeSubdomain: async () => state.subdomain, customDomain: async () => null }));
vi.mock("@/lib/handoff", () => ({ rememberSignedIn: async () => undefined, forgetSignedIn: async () => undefined }));
vi.mock("@/lib/customer", async () => ({
  shopperHeader: async () => ({}),
  keepSession: async () => undefined,
  keepTransactionPin: async () => undefined,
  dropSession: async () => undefined,
  siteOrigin: async () => "https://bitocard.com",
  safeNext: (value: unknown) => (typeof value === "string" && value.startsWith("/") ? value : "/account"),
  customerApi: async (_method: string, path: string, body: unknown) => {
    state.calls.push({ path, body });
    return { ok: true, data: { customer: { id: "c1", name: "Ada", email: "ada@example.com" }, session: { token: "t" } } };
  },
}));

const fetchCalls: string[] = [];
beforeEach(() => {
  state.subdomain = null;
  state.cookies = new Map();
  state.deleted = [];
  state.calls = [];
  fetchCalls.length = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    fetchCalls.push(String(url));
    return new Response(null, { status: 204 });
  });
});

const open = async (code: string, userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0") => {
  const { GET } = await import("@/app/r/[code]/route");
  return GET(new NextRequest(`https://0.0.0.0:3000/r/${code}`, { headers: { "user-agent": userAgent } }), { params: Promise.resolve({ code }) });
};
const androidPhone = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36";

describe("referral links", () => {
  test("a link keeps the code for 30 days on this site only and opens sign-up with it on bitocard.com (never the container's own address), counting the visit", async () => {
    const res = await open("abcd2345");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://bitocard.com/signup?ref=ABCD2345");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^bc_ref=ABCD2345;/);
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(cookie.toLowerCase()).toContain("httponly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
    expect(cookie.toLowerCase()).not.toContain("domain=");
    expect(fetchCalls.some(url => url.endsWith("/v1/store/promotions/referral-visits"))).toBe(true);
  });

  test("a code that cannot be one, or a reseller's store, just opens the home page", async () => {
    for (const code of ["a", "has space", "x".repeat(17), "<script>"]) {
      const res = await open(encodeURIComponent(code));
      expect(res.headers.get("location")).toBe("https://bitocard.com/");
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    state.subdomain = "adagifts";
    const res = await open("ABCD2345");
    expect(res.headers.get("location")).toBe("https://bitocard.com/");
    expect(fetchCalls).toEqual([]);
  });
});

describe("referral links on Android phones", () => {
  test("with the app on Play, an Android phone gets the Get the app page with the code, still kept and counted", async () => {
    vi.stubEnv("BITOCARD_ANDROID_PACKAGE", "com.golojan.bitocard.android");
    const res = await open("abcd2345", androidPhone);
    expect(res.headers.get("location")).toBe("https://bitocard.com/get-app?ref=ABCD2345");
    expect(res.headers.get("set-cookie") ?? "").toMatch(/^bc_ref=ABCD2345;/);
    expect(fetchCalls.some(url => url.endsWith("/v1/store/promotions/referral-visits"))).toBe(true);
    // Computers, iPhones and crawlers still go straight to sign-up.
    expect((await open("abcd2345")).headers.get("location")).toBe("https://bitocard.com/signup?ref=ABCD2345");
    expect((await open("abcd2345", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148")).headers.get("location")).toBe("https://bitocard.com/signup?ref=ABCD2345");
    expect((await open("abcd2345", "WhatsApp/2.24 Android")).headers.get("location")).toBe("https://bitocard.com/signup?ref=ABCD2345");
    vi.unstubAllEnvs();
  });

  test("until the app's package is set, Android phones go to sign-up too", async () => {
    vi.stubEnv("BITOCARD_ANDROID_PACKAGE", "");
    expect((await open("abcd2345", androidPhone)).headers.get("location")).toBe("https://bitocard.com/signup?ref=ABCD2345");
    vi.unstubAllEnvs();
  });

  test("Get the app opens Play with the code as its install referrer", async () => {
    const { playInstallUrl, androidPackage } = await import("@/lib/referral-links");
    expect(playInstallUrl("com.golojan.bitocard.android", "ABCD2345")).toBe("https://play.google.com/store/apps/details?id=com.golojan.bitocard.android&referrer=ref%3DABCD2345");
    expect(androidPackage({ BITOCARD_ANDROID_PACKAGE: " com.golojan.bitocard.android " })).toBe("com.golojan.bitocard.android");
    expect(androidPackage({ BITOCARD_ANDROID_PACKAGE: "not a package" })).toBeNull();
    expect(androidPackage({})).toBeNull();
  });
});

describe("sharing", () => {
  test("each network's address carries the message and link, encoded", async () => {
    const { shareTargets, cleanReferralCode, topUpBonusText } = await import("@/lib/referral-links");
    const link = "https://bitocard.com/r/ABCD2345";
    const targets = shareTargets(`Join me & save: ${link}`, link);
    expect(targets.map(target => target.key)).toEqual(["whatsapp", "facebook", "x", "telegram", "email"]);
    expect(targets.find(target => target.key === "whatsapp")!.href).toBe(`https://wa.me/?text=${encodeURIComponent(`Join me & save: ${link}`)}`);
    expect(targets.find(target => target.key === "facebook")!.href).toBe(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`);
    expect(targets.find(target => target.key === "telegram")!.href).toContain(`url=${encodeURIComponent(link)}`);
    for (const target of targets) expect(target.href).not.toContain(" ");
    expect(cleanReferralCode(" abcd2345 ")).toBe("ABCD2345");
    expect(cleanReferralCode("no!")).toBeNull();
    expect(topUpBonusText({ percent: 5, max_usd: 200, starts_at: null, ends_at: "2026-12-31T12:00:00.000Z" })).toBe("Get 5% extra on top-ups until 31 December 2026, up to US$2.00 a top-up.");
  });
});

describe("sign-up", () => {
  const form = (values: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.set(key, value);
    return data;
  };

  test("sends the referral code typed or filled in, then forgets the saved one", async () => {
    const { signUp } = await import("@/lib/account-actions");
    state.cookies.set("bc_ref", "ABCD2345");
    await expect(signUp({}, form({ name: "Ada Obi", email: "ada@example.com", password: "correct horse battery", country: "NG", referral_code: "abcd2345" }))).rejects.toThrow(/redirect:\/account\/verify/);
    expect(state.calls[0]).toMatchObject({ path: "/v1/store/account/signup", body: { referral_code: "ABCD2345" } });
    expect(state.deleted).toContain("bc_ref");
  });

  test("a code that cannot be one is not sent", async () => {
    const { signUp } = await import("@/lib/account-actions");
    await expect(signUp({}, form({ name: "Ada Obi", email: "ada@example.com", password: "correct horse battery", referral_code: "no!" }))).rejects.toThrow(/redirect/);
    expect((state.calls[0]!.body as { referral_code?: string }).referral_code).toBeUndefined();
  });
});
