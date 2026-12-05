// The admin home: everything waiting on the team, every area's counts with links to see more, the map of where people
// are, and the blocks and blacklists.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";
import type { Glance } from "@bitocard/api-client/admin";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

const { default: HomePage } = await import("@/app/(console)/page");

const slow = { timeout: 15000 };
let asked: string[];

const overview = {
  object: "admin_overview",
  mode: "live",
  days: 30,
  from: "2026-11-05T00:00:00.000Z",
  to: "2026-12-05T00:00:00.000Z",
  currencies: [],
  totals: [],
  series: [],
  wallet_float: [],
  usd: { currency: "USD", rates_as_of: null, unconverted: [], total: { gross: 0, orders: 0, previous_gross: 0, previous_orders: 0 }, series: [], wallet_float: 0 },
  resellers: { active: 4, pending: 2, joined: 1, previously_joined: 0 },
  attention: { orders_needing_review: 0, orders_processing: 0, verifications_in_review: 0, supplier_problems: 0 },
  suppliers: [],
  recent_orders: [],
};

const zero = { pending: 0, processing: 0, paid: 0, failed: 0 };
const glance: Glance = {
  object: "admin_glance",
  mode: "live",
  days: 30,
  generated_at: "2026-12-05T09:00:00.000Z",
  attention: [
    { key: "orders_review", label: "orders need review", count: 3, href: "/orders/review", tone: "red" },
    { key: "chats", label: "chats waiting for a person", count: 0, href: "/support/chats", tone: "blue" },
    { key: "blocked_accounts", label: "accounts on blocked email domains to be deleted", count: 2, href: "/settings/email-domains", tone: "amber" },
  ],
  customers: { total: 120, new: 14, previous_new: 7, suspended: 1, deleted: 2, no_country: 0 },
  resellers: { total: 6, active: 4, pending: 2, suspended: 0, test_accounts: 1, new: 1, previous_new: 0 },
  signups: [
    { date: "2026-12-04", customers: 6, resellers: 0 },
    { date: "2026-12-05", customers: 8, resellers: 1 },
  ],
  countries: [
    { country: "NG", customers: 90, resellers: 4, active_resellers: 3 },
    { country: "GH", customers: 20, resellers: 2, active_resellers: 1 },
    { country: "GB", customers: 10, resellers: 0, active_resellers: 0 },
  ],
  stores: { published: 3, draft: 1, suspended: 0, created: 1, domains: { active: 2, pending: 1, failed: 0 }, addresses_failed: 0 },
  orders: {
    total: 40,
    completed: 35,
    failed: 3,
    refunded: 2,
    processing_now: 1,
    needs_review: 3,
    by_category: [{ category: "airtime", count: 30 }, { category: "gift_cards", count: 10 }],
    top_products: [{ id: "p1", key: "airtime:NG:mtn:topup", name: "MTN Airtime", count: 25 }],
    top_resellers: [{ id: "r1", name: "Ada Digital", house: false, count: 12 }],
    checkouts: { awaiting_payment: 1, paid: 0, completed: 20, failed: 2, refund_pending: 0, refunded: 1 },
  },
  money: {
    reseller_top_ups: { succeeded: 5, pending: 1, failed: 0 },
    customer_top_ups: { succeeded: 9, pending: 0, failed: 1 },
    checkouts_paid: { succeeded: 20, pending: 1, failed: 2 },
    bank_transfers: { succeeded: 3, pending: 0, failed: 0 },
    manual_top_ups: 1,
    account_numbers: 12,
    payouts: { ...zero, pending: 2, paid: 4 },
    customer_payouts: zero,
    invoices_unpaid: 0,
    invoices_overdue: 1,
  },
  risk: { chargebacks: { open: 1, lost: 0, new: 1 }, disputes: { with_resellers: 2, with_bitocard: 1, new: 3 } },
  support: { tickets: { bitocard_open: 4, bitocard_pending: 1, resellers_open: 2, new: 7, resolved: 5 }, chats: { waiting: 0, with_staff: 1, with_assistant: 2, stores_open: 1, new: 9 }, assistants_active: 2 },
  identity: { in_progress: 3, in_review: 2, approved: 6, declined: 1, verify_to_review: 1 },
  catalogue: { products: 900, listed: 400, suppliers_enabled: 4, suppliers: 30, stock_available: 55, stock_sold: 5, supplier_notices_failed: 0 },
  trades: { airtime: { sales_to_check: 1, purchases_to_send: 0, new: 6 }, gift_card_sales: { pending: 1, new: 2 }, bank_deposits: { to_check: 1, new: 3 }, vpn_active: 0 },
  engagement: { gifts_sent: 4, gifts_open: 2, spins: 31, promotions: { welcome_bonus: 5 } },
  developers: { api_keys: 3, webhook_endpoints: 2, webhook_endpoints_disabled: 1, connections: { active: 1, pending_review: 1, suspended: 0, rejected: 0 } },
  blocks: {
    email_domains: { total: 10524, blocked: 54, allowed: 10470, popular: 53, popular_blocked: 53, added_by_admins: 1, recently_blocked: [{ domain: "tempinbox.example", blocked_at: "2026-12-05T08:00:00.000Z", popular: false, source: "admin" }] },
    blocked_accounts: { waiting: 2, kept: 1, deleted: 5 },
    suspended: { resellers: 1, customers: 1, store_domains: 0, connections: 0, assistants: 0 },
  },
};

beforeEach(() => {
  asked = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Eze", email: "obi@bitocard.com", roles: ["operations"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/overview") return ok(overview);
    if (url.pathname === "/v1/admin/overview/glance") {
      asked.push(url.search);
      return ok(glance);
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the admin home", () => {
  test("shows what needs attention, every area with links, the map and the blocks", slow, async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <HomePage />
        </AdminGate>
      </AdminProviders>,
    );
    const attention = await screen.findByRole("status", { name: "Needs attention" });
    expect(within(attention).getByRole("link", { name: /3 orders need review/ }).getAttribute("href")).toBe("/orders/review");
    expect(within(attention).getByRole("link", { name: /2 accounts on blocked email domains/ }).getAttribute("href")).toBe("/settings/email-domains");
    expect(within(attention).queryByText(/chats waiting/)).toBeNull();
    expect(asked[0]).toContain("days=30");

    // Every area has its card and a See more to its page.
    for (const title of ["Orders · last 30 days", "Best sellers", "Money in · last 30 days", "Money out", "Risk", "Support", "Identity checks", "Stores and domains", "Catalogue and suppliers", "Trades and services", "Developers and integrations", "Blocks and blacklists"]) {
      expect(screen.getAllByText(title).length, title).toBeGreaterThan(0);
    }
    const seeMore = screen.getAllByRole("link", { name: /See more/ }).map(link => link.getAttribute("href"));
    for (const href of ["/orders", "/orders/chargebacks", "/support", "/verifications", "/settings/email-domains", "/resellers/connections", "/catalog"]) expect(seeMore).toContain(href);

    // Blocks and blacklists.
    expect(screen.getByText("tempinbox.example")).toBeTruthy();
    expect(screen.getByText("Popular throwaway domains blocked")).toBeTruthy();

    // The map: Nigeria's tile with its customers, then resellers.
    const map = screen.getByRole("img", { name: "Map of Africa: customers per country" });
    expect(within(map).getByLabelText(/Nigeria: 90 customers/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Resellers" }));
    const resellers = await screen.findByRole("img", { name: "Map of Africa: resellers per country" });
    expect(within(resellers).getByLabelText(/Ghana: 2 resellers/).getAttribute("href")).toBe("/resellers?country=GH");
    expect(screen.getByText(/New customers/)).toBeTruthy();
  });
});
