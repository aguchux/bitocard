// Reports > Wallet leaderboard: holders ranked per currency, switching currency, holder type and search, opening a holder.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

const pushed: string[] = [];
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (href: string) => pushed.push(href), replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/reports/wallets",
}));

const { default: LeaderboardPage } = await import("@/app/(console)/reports/wallets/page");

const slow = { timeout: 10000 };
let asked: URLSearchParams[];

const row = (rank: number, type: "customer" | "reseller", name: string, total: number, currency: string, store: { name: string; subdomain: string } | null = null) => ({
  rank,
  holder: { type, id: `${type}-${rank}`, name, email: `${rank}@example.com`, country: "NG", status: "active", ...(type === "customer" ? { store } : { test_account: false }) },
  currency,
  total,
  available: total,
  on_hold: 0,
  reserved: 0,
  rewards: 0,
  share_bps: 5000,
});

function board(params: URLSearchParams) {
  const currency = params.get("currency") ?? "NGN";
  const rows =
    currency === "USD"
      ? [row(1, "customer", "Dollar Dee", 9999, "USD")]
      : [row(1, "customer", "Ada Top", 660000, "NGN"), row(2, "reseller", "Leader Shop", 400000, "NGN"), row(3, "customer", "Store Buyer", 100000, "NGN", { name: "Chi Shop", subdomain: "chi" })];
  const q = params.get("q");
  const data = rows.filter(item => (params.get("holder") === "reseller" ? item.holder.type === "reseller" : true)).filter(item => (q ? item.holder.name.toLowerCase().includes(q) : true));
  return {
    object: "wallet_leaderboard",
    mode: params.get("mode"),
    holder: params.get("holder") ?? "all",
    currency,
    currencies: [
      { currency: "NGN", holders: 3, customers: 2, resellers: 1, total: 1160000, usd_cents: 773 },
      { currency: "USD", holders: 1, customers: 1, resellers: 0, total: 9999, usd_cents: 9999 },
    ],
    unconverted: [],
    rates_as_of: null,
    total: 1160000,
    matched: data.length,
    has_more: false,
    data,
  };
}

beforeEach(() => {
  asked = [];
  pushed.length = 0;
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles: ["finance"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/reports/wallets") {
      asked.push(url.searchParams);
      return ok(board(url.searchParams));
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the wallet leaderboard", () => {
  test("ranks holders in a currency, switches currency, filters and opens a holder", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <LeaderboardPage />
        </AdminGate>
      </AdminProviders>,
    );
    expect(await screen.findByText("Top holders in NGN", undefined, slow)).toBeTruthy();
    expect(asked[0].get("mode")).toBe("live");
    expect(screen.getAllByText("Ada Top").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Customer of Chi Shop/).length).toBeGreaterThan(0);

    // Opening: a reseller's page, a bitocard.com customer's page, never a reseller's customer.
    fireEvent.click(screen.getAllByText("Leader Shop")[0]);
    fireEvent.click(screen.getAllByText("Ada Top")[0]);
    fireEvent.click(screen.getAllByText("Store Buyer")[0]);
    expect(pushed).toEqual(["/resellers/reseller-2", "/storefront/customers/customer-1"]);

    // Another currency.
    fireEvent.click(screen.getByRole("button", { name: /^USD/ }));
    expect(await screen.findByText("Top holders in USD", undefined, slow)).toBeTruthy();
    expect(screen.getAllByText("Dollar Dee").length).toBeGreaterThan(0);

    // Resellers only, then a search.
    fireEvent.click(screen.getByRole("button", { name: /^NGN/ }));
    fireEvent.click(screen.getByRole("tab", { name: "Resellers" }));
    await waitFor(() => expect(asked.some(params => params.get("holder") === "reseller" && params.get("currency") === "NGN")).toBe(true), slow);
    fireEvent.change(screen.getByLabelText("Search holders"), { target: { value: "leader" } });
    await waitFor(() => expect(asked.some(params => params.get("q") === "leader")).toBe(true), slow);
  });
});
