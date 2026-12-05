// Where BitoCard requires a confirmed mobile number, SHQ asks for it (texted code) before the console opens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

const { ResellerGate } = await import("@/components/reseller");
const slow = { timeout: 15000 };

let required: string[];
let calls: Array<{ path: string; body: unknown }>;

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  window.localStorage.clear();
  required = ["r1"];
  calls = [];
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const body = input.method === "GET" ? null : await input.clone().json().catch(() => null);
    if (input.method !== "GET") calls.push({ path: url.pathname, body });
    if (url.pathname === "/v1/auth/session") {
      return Response.json({
        object: "session",
        user: { object: "user", id: "u1", name: "Ada Obi", email: "ada@example.com", email_verified: true },
        memberships: [{ object: "membership", role: "owner", reseller: { object: "reseller", id: "r1", name: "Ada Digital", country: "NG", status: "active" } }],
        two_step: { pending: false, setup_required: false, method: "email" },
        phone_required_for: required,
      });
    }
    if (url.pathname === "/v1/auth/phones" && input.method === "POST") return Response.json({ object: "notice", message: "Sent.", phone: "+2348031234567" }, { status: 202 });
    if (url.pathname === "/v1/auth/phones/verify") {
      required = [];
      return Response.json({ object: "list", data: [{ object: "user_phone", phone: "+2348031234567", primary: true, verified: true, added_at: "2026-12-05T10:00:00.000Z" }] });
    }
    return Response.json({ error: { type: "permission_error", code: "phone_verification_required", message: "Confirm your mobile number to continue." } }, { status: 403 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("confirming a mobile number in SHQ", () => {
  it("asks for the number, texts a code, and opens the console once it is confirmed", async () => {
    render(
      <AdminProviders>
        <ResellerGate>
          <p>The console</p>
        </ResellerGate>
      </AdminProviders>,
    );
    expect(await screen.findByRole("heading", { name: "Confirm your mobile number" }, slow)).toBeTruthy();
    expect(screen.queryByText("The console")).toBeNull();
    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "0803 123 4567" } });
    fireEvent.click(screen.getByRole("button", { name: "Text me a code" }));
    await waitFor(() => expect(calls[0]).toEqual({ path: "/v1/auth/phones", body: { phone: "+2348031234567" } }));
    expect(await screen.findByText("+2348031234567")).toBeTruthy();
    const first = await screen.findByLabelText("Digit 1 of 6");
    fireEvent.paste(first, { clipboardData: { getData: () => "123456" } });
    expect(await screen.findByText("The console", undefined, slow)).toBeTruthy();
    expect(calls.at(-1)).toEqual({ path: "/v1/auth/phones/verify", body: { code: "123456" } });
  });
});
