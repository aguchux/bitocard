import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { setRequest } from "./request";

// Udozo's (verify.udozo.com) deployment of Verify: the brand is fixed at build time
// by NEXT_PUBLIC_VERIFY_BRAND, so every module is loaded afresh with it set.
type Call = [string, RequestInit & { headers: Record<string, string> }];
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const kase = { object: "kyc_case", id: "kyc_1", status: "draft" };
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://verify.test${url}`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers }, body: JSON.stringify(body) });

let api: typeof import("@/lib/api");
let brand: typeof import("@/lib/brand");
let hint: typeof import("@/lib/return-hint");

/** Loads every module afresh as the given brand's deployment. */
async function loadAs(key: "udozo") {
  vi.stubEnv("NEXT_PUBLIC_VERIFY_BRAND", key);
  vi.stubEnv("API_URL", "http://api.test");
  vi.resetModules();
  api = await import("@/lib/api");
  brand = await import("@/lib/brand");
  hint = await import("@/lib/return-hint");
}

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Verify in Udozo's name", () => {
  beforeAll(() => loadAs("udozo"));

  test("its own name and session cookie, with BitoCard's applicant routes on Udozo's own API", async () => {
    expect(brand.brand).toMatchObject({ key: "udozo", name: "Udozo", product: "Udozo Verify", cookie: "udz_kyc", apiPrefix: "/v1/kyc", apiDefault: "https://api.udozo.com", review: false });
    expect(brand.brand.privacyUrl).toBe("https://udozo.com/legal/privacy");
    expect(api.kycCookie).toBe("udz_kyc");
    const fetch = vi.fn(async () => reply(kase));
    vi.stubGlobal("fetch", fetch);
    // BitoCard's session cookie is not read on Udozo's deployment.
    setRequest({}, { bc_kyc: "bks_bitocard" });
    expect(await api.currentCase()).toMatchObject({ ok: false, code: "kyc_session_missing" });
    expect(fetch).not.toHaveBeenCalled();
    setRequest({}, { udz_kyc: "bks_udozo" });
    expect(await api.currentCase()).toEqual({ ok: true, data: kase });
    const { POST: step } = await import("@/app/api/case/[step]/route");
    expect((await step(post("/api/case/consent", { consent: true }), { params: Promise.resolve({ step: "consent" }) })).status).toBe(200);
    const calls = fetch.mock.calls as unknown as Call[];
    expect(calls.map(call => call[0])).toEqual(["http://api.test/v1/kyc/case", "http://api.test/v1/kyc/case/consent"]);
    expect(calls[0][1].headers["bitocard-kyc-session"]).toBe("bks_udozo");
  });

  test("production calls go to api.udozo.com when no address is set", async () => {
    vi.stubEnv("API_URL", undefined);
    vi.stubEnv("NEXT_PUBLIC_API_URL", undefined);
    vi.stubEnv("VERCEL", "1");
    vi.resetModules();
    const fresh = await import("@/lib/api");
    const fetch = vi.fn(async () => reply(kase));
    vi.stubGlobal("fetch", fetch);
    setRequest({}, { udz_kyc: "bks_udozo" });
    await fresh.currentCase();
    expect((fetch.mock.calls as unknown as Call[])[0][0]).toBe("https://api.udozo.com/v1/kyc/case");
    vi.stubEnv("API_URL", "http://api.test");
    vi.stubEnv("VERCEL", undefined);
    vi.resetModules();
    api = await import("@/lib/api");
  });

  test("the link is exchanged on the kyc route and kept in Udozo's cookie", async () => {
    const fetch = vi.fn(async () => reply({ object: "kyc_session", session: { token: "bks_new", expires_at: "2026-10-30T12:00:00Z" }, case: kase }));
    vi.stubGlobal("fetch", fetch);
    const { POST: exchange } = await import("@/app/api/session/route");
    const res = await exchange(post("/api/session", { token: "bkh_abcdefghijklmnopqrstuvwxyz" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/^udz_kyc=bks_new;/);
    expect((fetch.mock.calls as unknown as Call[])[0][0]).toBe("http://api.test/v1/kyc/session");
  });

  test("a lost applicant is sent back only to udozo.com, Seller HQ or a store on it", () => {
    expect(hint.returnHint("https://udozo.com/ng/account")).toEqual({ name: "Udozo", url: "https://udozo.com/" });
    expect(hint.returnHint("https://shq.udozo.com/settings")).toEqual({ name: "Udozo Seller HQ", url: "https://shq.udozo.com/" });
    expect(hint.returnHint("https://acme.udozo.com/listings")).toEqual({ name: "acme.udozo.com", url: "https://acme.udozo.com/" });
    for (const bad of ["https://bitocard.com/account", "https://verify.udozo.com/s", "http://udozo.com/", "https://udozo.com.evil.com/"]) expect(hint.returnHint(bad)).toBeNull();
  });

  test("Udozo's header and footer, and no review console (Udozo's admins review its checks)", async () => {
    const { VerifyFooter, VerifyHeader } = await import("@/components/header");
    const header = renderToStaticMarkup(<VerifyHeader brand={{ name: "Udozo", logo_url: null }} />);
    expect(header).toContain('aria-label="Udozo Verify"');
    expect(header).toContain("/udozo/udozo-mark.png");
    expect(header).not.toContain("Bito");
    expect(renderToStaticMarkup(<VerifyFooter />)).toContain("Udozo Verify · A Golojan Ltd venture");
    const { default: ReviewLayout } = await import("@/app/review/layout");
    expect(() => ReviewLayout({ children: null })).toThrow();
  }, 20000);

  test("its icons are served from public/udozo at the usual addresses", async () => {
    const { default: config } = await import("@/next.config");
    const rewrites = (await config.rewrites!()) as { beforeFiles: Array<{ source: string; destination: string }> };
    expect(rewrites.beforeFiles).toContainEqual({ source: "/favicon.ico", destination: "/udozo/favicon.ico" });
    expect(rewrites.beforeFiles).toContainEqual({ source: "/icon-192.png", destination: "/udozo/icon-192.png" });
  });
});
