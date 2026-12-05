// "Confirm your email" is never a dead end: a mistyped address (or one that gets no mail) moves to the right one, and
// the customer can sign out.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { VerifyForm } = await import("@/components/store/account-forms");
const { changeUnconfirmedEmail } = await import("@/lib/account-actions");

let calls: Array<{ path: string; body: unknown }>;

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session" });
  calls = [];
  vi.stubGlobal("fetch", async (input: string | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const raw = typeof input === "string" ? init?.body : await input.clone().text();
    const body = raw ? JSON.parse(String(raw)) : null;
    calls.push({ path: url.pathname, body });
    if (url.pathname === "/v1/store/account/email") {
      if (body.email === "taken@example.com") return Response.json({ error: { type: "invalid_request_error", code: "email_taken", message: "An account with this email already exists. Sign in with it instead.", param: "email" } }, { status: 409 });
      return Response.json({ object: "customer", email: body.email, email_verified: false });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const form = (email: string) => {
  const data = new FormData();
  data.set("email", email);
  return data;
};

describe("confirming an email", () => {
  test("offers changing the address and signing out", () => {
    const html = renderToStaticMarkup(createElement(VerifyForm, { next: "/account", email: "ada@exmaple.com" }));
    expect(html).toContain("Wrong email, or no code arriving?");
    expect(html).toContain("Use this email");
    expect(html).toContain("Sign out");
    expect(html).toContain("Check your spam folder");
  });

  test("moves the account to the new address, or says why not", async () => {
    expect(await changeUnconfirmedEmail({}, form("ada@example.com"))).toEqual({ notice: "We sent a new code to ada@example.com." });
    expect(calls.at(-1)).toEqual({ path: "/v1/store/account/email", body: { email: "ada@example.com" } });
    const refused = await changeUnconfirmedEmail({}, form("taken@example.com"));
    expect(refused.error).toContain("already exists");
  });
});
