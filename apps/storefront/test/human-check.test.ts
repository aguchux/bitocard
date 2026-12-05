// BitoCard's human check on bitocard.com: the sign-in and sign-up forms carry the puzzle where it is asked, this site's
// server asks the API for the puzzle and its answer (with the shopper's own browser), and the token goes with the form.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";

const redirect = vi.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url), useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { SignInForm, SignUpForm } = await import("@/components/store/account-forms");
const { humanChallenge, humanVerify } = await import("@/lib/human-actions");
const { signIn } = await import("@/lib/account-actions");

type Call = [string, RequestInit & { headers: Record<string, string> }];
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const bodyOf = (call: Call) => JSON.parse(String(call[1].body));
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  setRequest({ host: "bitocard.com", "user-agent": "Mozilla/5.0 (Phone)" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the human check on bitocard.com", () => {
  test("sign-in and sign-up forms carry the puzzle and its token field", () => {
    for (const html of [renderToStaticMarkup(createElement(SignInForm, { next: "/account", humanCheck: true })), renderToStaticMarkup(createElement(SignUpForm, { next: "/account", humanCheck: true }))]) {
      expect(html).toContain('name="human_token"');
      expect(html).toContain("Quick check: are you human?");
      expect(html).toContain('role="slider"');
    }
  });

  test("the puzzle and its answer go through this site's server, with the shopper's browser", async () => {
    const fetch = vi.fn(async (url: string) => (String(url).endsWith("/verify") ? reply({ object: "human_check_result", passed: true, token: "bch_token_123456" }) : reply({ object: "human_challenge", id: "c1" }, 201)));
    vi.stubGlobal("fetch", fetch);
    await humanChallenge("customer_signin");
    const id = "11111111-2222-3333-4444-555555555555";
    expect(await humanVerify(id, 120, [[0, 0], [400, 120]])).toEqual({ object: "human_check_result", passed: true, token: "bch_token_123456" });
    const calls = fetch.mock.calls as unknown as Call[];
    expect(calls[0][0]).toBe("http://api.test/v1/human/challenges");
    expect(bodyOf(calls[0])).toEqual({ surface: "customer_signin" });
    expect(calls[0][1].headers["bitocard-client-agent"]).toBe("Mozilla/5.0 (Phone)");
    expect(calls[1][0]).toBe(`http://api.test/v1/human/challenges/${id}/verify`);
    expect(bodyOf(calls[1])).toEqual({ x: 120, trace: [[0, 0], [400, 120]] });
    await expect(humanChallenge("reseller_signin")).rejects.toThrow();
  });

  test("signing in sends the token, and a refusal for it asks for the puzzle again", async () => {
    const fetch = vi.fn(async () => reply({ error: { type: "permission_error", code: "human_check_required", message: "Show you are human first: slide the piece into the gap.", param: "human_token" } }, 403));
    vi.stubGlobal("fetch", fetch);
    const state = await signIn({}, form({ email: "ada@example.com", password: "correct horse battery", human_token: "bch_token_123456", next: "/account" }));
    expect(bodyOf((fetch.mock.calls as unknown as Call[])[0])).toEqual({ email: "ada@example.com", password: "correct horse battery", human_token: "bch_token_123456" });
    expect(state.field).toBe("human_token");
  });
});
