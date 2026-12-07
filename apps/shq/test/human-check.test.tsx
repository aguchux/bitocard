// Seller HQ sign-in behind BitoCard's human check: where admins ask for it, signing in opens the code to type first; what
// is typed is checked by the API and its one-time token goes with the sign-in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/signin",
}));

const { SignIn } = await import("@/app/signin/sign-in");
const slow = { timeout: 15000 };
let required: boolean;
let calls: Array<{ path: string; body: Record<string, unknown> | null }>;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  calls = [];
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const body = input.method === "GET" ? null : await input.clone().json().catch(() => null);
    calls.push({ path: url.pathname, body });
    if (url.pathname === "/v1/auth/session") return Response.json({ error: { type: "authentication_error", code: "not_signed_in", message: "Sign in." } }, { status: 401 });
    if (url.pathname === "/v1/human") return Response.json({ object: "human_check", reseller_signin: required, reseller_signup: required, customer_signin: true, customer_signup: true });
    if (url.pathname === "/v1/human/challenges") {
      return Response.json({ object: "human_challenge", id: "11111111-2222-3333-4444-555555555555", width: 240, height: 80, length: 5, image: "data:image/png;base64,AA==", attempts_left: 3, expires_at: "2026-12-05T10:00:00.000Z" }, { status: 201 });
    }
    if (url.pathname.endsWith("/verify")) return Response.json({ object: "human_check_result", passed: true, token: "bch_token_123456", expires_in: 300 });
    if (url.pathname === "/v1/auth/signin") {
      if (required && !body?.human_token) return Response.json({ error: { type: "permission_error", code: "human_check_required", message: "Show you are human first.", param: "human_token" } }, { status: 403 });
      return Response.json({ error: { type: "authentication_error", code: "invalid_credentials", message: "The email, phone number or password is incorrect." } }, { status: 401 });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const fill = () => {
  fireEvent.change(screen.getByLabelText("Email or mobile number"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
  fireEvent.submit(screen.getByLabelText("Email or mobile number").closest("form")!);
};

describe("Seller HQ sign-in and the human check", () => {
  it("asks for the code first and signs in with its token", slow, async () => {
    required = true;
    render(
      <AdminProviders>
        <SignIn />
      </AdminProviders>,
    );
    await waitFor(() => expect(calls.some(call => call.path === "/v1/human")).toBe(true));
    fill();
    const field = await screen.findByLabelText("Characters");
    await waitFor(() => expect((field as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(field, { target: { value: "k4x7m" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(calls.find(call => call.path === "/v1/auth/signin")?.body).toEqual({ identifier: "ada@example.com", password: "correct horse battery", human_token: "bch_token_123456" }));
    expect(calls.find(call => call.path.endsWith("/verify"))!.body).toEqual({ code: "K4X7M" });
  });

  it("is not asked where admins switched it off", slow, async () => {
    required = false;
    render(
      <AdminProviders>
        <SignIn />
      </AdminProviders>,
    );
    await waitFor(() => expect(calls.some(call => call.path === "/v1/human")).toBe(true));
    await new Promise(resolve => setTimeout(resolve, 50));
    fill();
    await waitFor(() => expect(calls.find(call => call.path === "/v1/auth/signin")?.body).toEqual({ identifier: "ada@example.com", password: "correct horse battery" }));
    expect(calls.some(call => call.path === "/v1/human/challenges")).toBe(false);
  });
});
