// A suspended reseller account: SHQ shows only that it is suspended, with the person's other accounts and Sign out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

const { ResellerGate } = await import("@/components/reseller");
const slow = { timeout: 10000 };

const membership = (id: string, name: string, status: string) => ({ object: "membership", role: "owner", reseller: { object: "reseller", id, name, country: "NG", status } });
let memberships: unknown[];

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  window.localStorage.clear();
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/v1/auth/session") {
      return Response.json({ object: "session", user: { object: "user", id: "u1", name: "Ada Obi", email: "ada@example.com", email_verified: true }, memberships, two_step: { pending: false, setup_required: false, method: "email" } });
    }
    return Response.json({ error: { type: "permission_error", code: "account_suspended", message: "This reseller account is suspended." } }, { status: 403 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderGate = () =>
  render(
    <AdminProviders>
      <ResellerGate>
        <p>The console</p>
      </ResellerGate>
    </AdminProviders>,
  );

describe("a suspended reseller account", () => {
  it("shows only that it is suspended, offering the person's other accounts and signing out", async () => {
    memberships = [membership("r1", "Ada Digital", "suspended"), membership("r2", "Chi Store", "active")];
    renderGate();
    expect(await screen.findByRole("heading", { name: "This account is suspended" }, slow)).toBeTruthy();
    expect(screen.queryByText("The console")).toBeNull();
    expect(screen.getByText("Ada Digital")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Switch to Chi Store" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
  });

  it("lets an account that is not suspended through", async () => {
    memberships = [membership("r1", "Ada Digital", "active")];
    renderGate();
    expect(await screen.findByText("The console", undefined, slow)).toBeTruthy();
  });
});
