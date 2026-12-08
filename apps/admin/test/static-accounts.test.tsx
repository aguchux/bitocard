// Orders > Static accounts: a refused request's "Email to retry", who emailed last, and the 24-hour wait before again.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/orders/reserved-accounts",
}));

const { default: StaticAccountsPage } = await import("@/app/(console)/orders/reserved-accounts/page");

const slow = { timeout: 10000 };
let emailed: string[];
let helenSent: boolean;

const request = (id: string, name: string, status: "refused" | "active", retry: unknown = null) => ({
  object: "reserved_account_request",
  id,
  provider: "paystack",
  reference: `bc_rc_live_${id}`,
  mode: "live",
  currency: "NGN",
  status,
  attempts: 2,
  last_error: status === "refused" ? "paystack: A first name, last name and local phone number are required" : null,
  owner: { type: "customer", id: `c-${id}`, name, email: `${id}@example.com`, seller: "BitoCard" },
  accounts: [],
  retry_email: retry,
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
});

beforeEach(() => {
  emailed = [];
  helenSent = true;
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles: ["support"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/reserved-accounts") {
      const later = new Date(Date.now() + 5 * 3600_000).toISOString();
      const sent = emailed.includes("r1") ? { count: 1, last_sent_at: new Date().toISOString(), last_sent_by: "admin", next_allowed_at: later } : null;
      return ok({
        object: "list",
        has_more: false,
        data: [
          request("r1", "Nsikak Moses", "refused", sent),
          request("r2", "Emmanuel Alade", "refused", helenSent ? { count: 1, last_sent_at: new Date(Date.now() - 2 * 86400_000).toISOString(), last_sent_by: "helen", next_allowed_at: new Date(Date.now() - 86400_000).toISOString() } : null),
          request("r3", "Swaggy Cee", "active"),
        ],
      });
    }
    const retry = url.pathname.match(/^\/v1\/admin\/reserved-accounts\/(\w+)\/retry-email$/);
    if (retry && input.method === "POST") {
      emailed.push(retry[1]);
      return ok({ object: "static_account_nudge", id: "n1", request_id: retry[1], to: `${retry[1]}@example.com`, sent_by: "admin", sent_at: new Date().toISOString(), count: 1, last_sent_at: new Date().toISOString(), last_sent_by: "admin", next_allowed_at: new Date(Date.now() + 86400_000).toISOString() });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("refused static accounts", () => {
  test("emails the owner to retry, then waits 24 hours; Helen's email is shown", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <StaticAccountsPage />
        </AdminGate>
      </AdminProviders>,
    );
    expect((await screen.findAllByText("Nsikak Moses", undefined, slow)).length).toBeGreaterThan(0);
    const copies = screen.getAllByText("Swaggy Cee").length;
    expect(screen.getAllByText(/last .* by Helen/).length).toBe(copies);
    expect(screen.getAllByText(/Not emailed yet/).length).toBe(copies);
    // Only the two refused rows offer it, never the open one.
    expect(screen.getAllByRole("button", { name: /Email to retry|Email again/ }).length).toBe(2 * copies);

    fireEvent.click(screen.getAllByRole("button", { name: "Email to retry" })[0]);
    expect(await screen.findByText(/Emailed r1@example.com/, undefined, slow)).toBeTruthy();
    expect(emailed).toEqual(["r1"]);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Email again in/ }).every(button => button.hasAttribute("disabled"))).toBe(true), slow);
  });
});
