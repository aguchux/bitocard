// Where a confirmed mobile number is required, the account app sends customers to /account/verify-phone until they have
// one; the page offers their numbers (texted codes) and sends them on once confirmed.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { default: VerifyPhonePage } = await import("@/app/(store)/account/verify-phone/page");

let required: boolean;

const customer = () => ({
  object: "customer", id: "c1", email: "chi@example.com", name: "Chi Okafor", email_verified: true, phone: null, phone_verified: false,
  phone_verification_available: true, phone_verification_required: required, transaction_pin_set: false, country: "NG", currency: "NGN", created_at: "2026-12-01T00:00:00.000Z",
});

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session" });
  required = true;
  vi.stubGlobal("fetch", async (input: string | Request) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.pathname === "/v1/store/account") return Response.json(customer());
    if (url.pathname === "/v1/store/account/phones") return Response.json({ object: "list", data: [], limit: 5, default: null, unconfirmed: null });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("/account/verify-phone", () => {
  test("asks for a number while one is required", async () => {
    const html = renderToStaticMarkup(await VerifyPhonePage({ searchParams: Promise.resolve({ next: "/account/wallet" }) }));
    expect(html).toContain("Confirm your mobile number");
    expect(html).toContain("Mobile numbers");
  });

  test("goes on to where the customer was going once nothing is required", async () => {
    required = false;
    await expect(VerifyPhonePage({ searchParams: Promise.resolve({ next: "/account/wallet" }) })).rejects.toThrow("redirect:/account/wallet");
  });
});
