import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { request, setRequest } from "./request";
import { customerFetch, keepTransactionPin, safeNext, shopperHeader, siteOrigin } from "@/lib/customer";
import { customDomain, storeSubdomain } from "@/lib/store";

afterEach(() => vi.unstubAllEnvs());

describe("safeNext", () => {
  test("follows only paths on this site", () => {
    expect(safeNext("/account/orders/1?x=2")).toBe("/account/orders/1?x=2");
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "/a\\b", "account", "", null, undefined]) {
      expect(safeNext(bad), String(bad)).toBe("/account");
    }
    expect(safeNext("//evil.com", "/")).toBe("/");
  });
});

/** The API's answer for reseller domains: only adadigital.com is a store's (active, published). */
const domainLookups: string[] = [];
beforeEach(() => {
  domainLookups.length = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    const match = /\/v1\/storefronts\/domains\/([^?]+)/.exec(url);
    if (match) domainLookups.push(decodeURIComponent(match[1]));
    if (match && decodeURIComponent(match[1]) === "adadigital.com") return new Response(JSON.stringify({ object: "storefront_domain", domain: "adadigital.com", subdomain: "acme" }), { status: 200 });
    return new Response(JSON.stringify({ error: { code: "resource_missing" } }), { status: 404 });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("storeSubdomain", () => {
  test("a reseller's own domain serves their store once the API confirms it; BitoCard's hosts are never looked up", async () => {
    setRequest({ host: "adadigital.com" });
    expect(await storeSubdomain()).toBe("acme");
    expect(await customDomain()).toBe("adadigital.com");
    expect(await siteOrigin()).toBe("https://adadigital.com");
    setRequest({ host: "unknown-shop.com" });
    expect(await storeSubdomain()).toBeNull();
    domainLookups.length = 0;
    for (const host of ["bitocard.com", "acme.bitocard.com", "acme.localhost:3000", "bitocard-git-main.vercel.app", "not a host"]) {
      setRequest({ host });
      await storeSubdomain();
    }
    expect(domainLookups).toEqual([]);
  });

  test("names a reseller's store from its host; bitocard.com and www are BitoCard's own", async () => {
    setRequest({ host: "acme.bitocard.com" });
    expect(await storeSubdomain()).toBe("acme");
    setRequest({ host: "acme.localhost:3000" });
    expect(await storeSubdomain()).toBe("acme");
    for (const host of ["bitocard.com", "www.bitocard.com", "acme.evil.com", "a.b.bitocard.com", ""]) {
      setRequest({ host });
      expect(await storeSubdomain(), host).toBeNull();
    }
  });
});

describe("siteOrigin", () => {
  test("comes from the store's configured address, never from forwarded headers", async () => {
    vi.stubEnv("STOREFRONT_URL", "https://bitocard.com");
    setRequest({ host: "bitocard.com", "x-forwarded-host": "evil.com", "x-forwarded-proto": "http" });
    expect(await siteOrigin()).toBe("https://bitocard.com");
    setRequest({ host: "acme.bitocard.com" });
    expect(await siteOrigin()).toBe("https://acme.bitocard.com");
  });
});

describe("shopperHeader", () => {
  const secret = "store-server-secret-for-tests-0123456789";

  test("signs the shopper's address the way the API checks it", async () => {
    vi.stubEnv("STORE_SERVER_SECRET", secret);
    setRequest({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" });
    const now = 1_800_000_000_000;
    const header = (await shopperHeader(now))["bitocard-client"];
    const t = Math.floor(now / 1000);
    expect(header).toBe(`t=${t},ip=203.0.113.7,v1=${createHmac("sha256", secret).update(`${t}.203.0.113.7`).digest("hex")}`);
    setRequest({ "x-real-ip": "198.51.100.20", "x-forwarded-for": "203.0.113.7" });
    expect((await shopperHeader(now))["bitocard-client"]).toContain("ip=198.51.100.20");
  });

  test("sends nothing without the secret or a usable address", async () => {
    setRequest({ "x-forwarded-for": "203.0.113.7" });
    expect(await shopperHeader()).toEqual({});
    vi.stubEnv("STORE_SERVER_SECRET", secret);
    setRequest({ "x-forwarded-for": "not an address" });
    expect(await shopperHeader()).toEqual({});
  });
});

describe("transaction PIN cookie", () => {
  test("is encrypted, bound to the customer session, HttpOnly, and forwarded only by the store server", async () => {
    vi.stubEnv("STORE_SERVER_SECRET", "store-server-secret-for-tests-0123456789");
    setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session_one" });
    expect(await keepTransactionPin("246802")).toBe(true);
    const written = request.set.find(item => item.name === "bc_transaction_pin");
    expect(written?.value).not.toContain("246802");
    expect(written?.options).toMatchObject({ httpOnly: true, sameSite: "lax" });

    let headers = new Headers();
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      headers = new Headers(init?.headers);
      return new Response(JSON.stringify({ object: "ok" }), { status: 200 });
    });
    await customerFetch("POST", "/v1/store/checkouts", {});
    expect(headers.get("bitocard-transaction-pin")).toBe("246802");

    // Copying the ciphertext to another customer session cannot decrypt it.
    const sealed = request.cookies.get("bc_transaction_pin")!;
    setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session_two", bc_transaction_pin: sealed });
    await customerFetch("POST", "/v1/store/checkouts", {});
    expect(headers.get("bitocard-transaction-pin")).toBeNull();
  });
});

describe("transaction PIN refusals", () => {
  test("come back in the words the page's PIN prompt recognises, whatever the API wrote", async () => {
    const { customerApi } = await import("@/lib/customer");
    const { pinPromptFor, pinRequiredMessage, pinIncorrectMessage, pinSetupMessage } = await import("@/lib/transaction-pin");
    setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session_one" });
    for (const [code, message, prompt] of [
      ["transaction_pin_required", pinRequiredMessage, "unlock"],
      ["transaction_pin_incorrect", pinIncorrectMessage, "unlock"],
      ["transaction_pin_setup_required", pinSetupMessage, "create"],
    ] as const) {
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { code, message: "API words" } }), { status: 403 }));
      const result = await customerApi("POST", "/v1/store/wallet/top-ups", {});
      expect(result.ok).toBe(false);
      expect(result.ok ? null : [result.code, result.message]).toEqual([code, message]);
      expect(pinPromptFor(`Something: ${message}`)).toBe(prompt);
    }
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { code: "wallet_balance_low", message: "Add ₦500 more." } }), { status: 402 }));
    const other = await customerApi("POST", "/v1/store/checkouts", {});
    expect(other.ok ? null : other.message).toBe("Add ₦500 more.");
    expect(pinPromptFor("Add ₦500 more.")).toBeNull();
    expect(pinPromptFor(null)).toBeNull();
  });
});
