// "Confirm your email" is never a dead end: Cancel beside Confirm email signs out and goes back to sign in.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { request, setRequest } from "./request";

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { VerifyForm } = await import("@/components/store/account-forms");
const { cancelVerification } = await import("@/lib/account-actions");

let calls: string[];

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session" });
  calls = [];
  vi.stubGlobal("fetch", async (input: string | Request) => {
    calls.push(new URL(typeof input === "string" ? input : input.url).pathname);
    return new Response(null, { status: 204 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("confirming an email", () => {
  test("Cancel sits beside Confirm email, with no change-email form", () => {
    const html = renderToStaticMarkup(createElement(VerifyForm, { next: "/account", email: "ada@example.com" }));
    expect(html).toContain("Confirm email");
    expect(html).toContain("Cancel");
    expect(html).toContain("formNoValidate");
    expect(html).not.toContain("Wrong email");
    expect(html).toContain("Check your spam folder");
  });

  test("Cancel signs out and returns to sign in", async () => {
    await expect(cancelVerification()).rejects.toThrow("redirect:/signin");
    expect(calls).toContain("/v1/store/account/signout");
    expect(request.cookies.has("bc_customer")).toBe(false);
  });
});
