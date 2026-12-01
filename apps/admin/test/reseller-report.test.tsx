// The reseller report page: everything about one reseller for a period or all time, live or sandbox, with a PDF link.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({ id: "r1" }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/resellers/r1/report",
}));

const { default: ReportPage } = await import("@/app/(console)/resellers/[id]/report/page");

const slow = { timeout: 10000 };
const now = "2026-11-30T10:00:00.000Z";
const list = <T,>(data: T[], total = data.length) => ({ total, truncated: total > data.length, data });
let asked: URLSearchParams[];

const report = (mode: string) => ({
  object: "reseller_report",
  generated_at: now,
  mode,
  period: { from: null, to: null },
  account: { id: "r1", name: "Ada Digital", status: "active", country: "NG", account_type: "individual", test_account: false, created_at: now, verified_at: now, verified_name: "ADA OBI", kyb_verified_at: null, registered_name: null, registration_number: null, business_address: null, business_phone: null, signup_phone: null, credit_limit_cents: 1000, owner: { name: "Ada Obi", email: "ada@example.com", phone: "+2348030000000", phone_verified: true } },
  team: [{ name: "Ada Obi", email: "ada@example.com", phone: null, phone_verified: false, role: "owner", status: "active", two_step: "email", joined_at: now, last_sign_in_at: now }],
  identity_checks: [],
  stores: [{ id: "s1", name: "Ada Store", subdomain: "ada", status: "published", template: "all_in_one", checkout_mode: "live", published_at: now, created_at: now, domains: [] }],
  wallets: [{ kind: "reseller_funding", currency: "NGN", balance: 1250000 }],
  summary: { fundings: { count: 1, amounts: [{ currency: "NGN", amount: 5000000 }] }, orders: { count: 1, by_status: { completed: 1 }, sales: [{ currency: "NGN", amount: 98500 }], profit: [{ currency: "NGN", amount: 1500 }] }, payouts: { count: 0, amounts: [] }, chargebacks: 0, disputes: 0, tickets: 0 },
  fundings: list([{ id: "f1", date: now, kind: "top_up", method: "paystack", reference: "bc_top_1", amount: 5000000, fee: 0, currency: "NGN", status: "succeeded", note: null }]),
  orders: list([{ id: "o1", date: now, product: "MTN Nigeria airtime", category: "airtime", country: "NG", store: "Ada Store", quantity: 1, face_value: 100000, face_currency: "NGN", price: 98500, wholesale: 97000, profit: 1500, currency: "NGN", status: "completed", source: "bitocard", customer_reference: "cust-9", needs_review: false }], 620),
  payouts: list([]),
  bank_accounts: [],
  chargebacks: list([]),
  disputes: list([]),
  tickets: list([]),
  api_keys: [],
  webhooks: [],
  ledger: list([{ date: now, type: "top_up", reference: "ref1", description: "Wallet top-up", currency: "NGN", wallet_change: 5000000 }]),
  activity: list([{ date: now, action: "reseller.activated", target: "reseller", actor: "Ngozi Eze (BitoCard)" }]),
});

beforeEach(() => {
  asked = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles: ["support"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/resellers/r1/report") {
      asked.push(url.searchParams);
      return ok(report(url.searchParams.get("mode") ?? "live"));
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the reseller report", () => {
  test("shows the account, totals and every section, says when a list was cut, and links the PDF", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <ReportPage />
        </AdminGate>
      </AdminProviders>,
    );
    expect(await screen.findByRole("heading", { name: "Report: Ada Digital" }, slow)).toBeTruthy();
    expect(asked[0].get("mode")).toBe("live");
    expect(asked[0].has("from")).toBe(false);
    for (const title of ["Account", "Wallets", "Team", "Fundings", "Orders", "Payouts", "Ledger", "Activity"]) expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    expect(screen.getAllByText("MTN Nigeria airtime").length).toBeGreaterThan(0);
    expect(screen.getByText(/The newest 1 of 620/)).toBeTruthy();
    const pdf = screen.getByRole("link", { name: /Download PDF/ }) as HTMLAnchorElement;
    expect(pdf.href).toBe("http://api.test/v1/admin/resellers/r1/report.pdf?mode=live");

    // The sandbox, over chosen dates.
    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "test" } });
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "range" } });
    await waitFor(() => expect(asked.some(params => params.get("mode") === "test" && params.has("from") && params.has("to"))).toBe(true), slow);
    await waitFor(() => expect((screen.getByRole("link", { name: /Download PDF/ }) as HTMLAnchorElement).href).toMatch(/report\.pdf\?mode=test&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/), slow);
  });
});
