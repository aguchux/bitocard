// Seller HQ's home analytics: what waits on the team, sales against the period before, best sellers, where orders come
// from, the map, customers, traffic, money in and out and the sandbox tests; the period asked again when changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));

const { HomeInsights } = await import("@/components/home-insights");

const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
const days = (count: number) => Array.from({ length: count }, (_, index) => day(count - 1 - index));
const insights = (over: object = {}) => ({
  object: "reseller_insights",
  mode: "live",
  days: 30,
  from: day(29),
  currency: "NGN",
  attention: [
    { key: "disputes", label: "disputes to answer", count: 2, href: "/disputes", tone: "red" },
    { key: "tickets", label: "tickets waiting for your answer", count: 0, href: "/support", tone: "blue" },
  ],
  sales: { orders: 40, previous_orders: 20, completed: 36, processing: 1, failed: 3, refunded: 0, success_rate: 90, revenue: 5_000_000, previous_revenue: 2_500_000, profit: 400_000, previous_profit: 200_000, average_order: 138_889, other_currencies: [] },
  channels: { store: 30, api: 10, by_store: [{ id: "s1", name: "Ada Top-ups", orders: 20 }, { id: "s2", name: "Ada Gifts", orders: 10 }] },
  series: days(30).map((item, index) => ({ day: item, orders: index % 3, completed: index % 3, failed: 0, revenue: index * 1000, profit: index * 100 })),
  categories: [{ category: "airtime", orders: 25, revenue: 3_000_000 }, { category: "gift_cards", orders: 15, revenue: 2_000_000 }],
  top_products: [{ id: "p1", key: "airtime:NG:mtn:topup", name: "MTN Airtime", category: "airtime", orders: 20, units: 20, revenue: 2_000_000 }],
  countries: [{ country: "NG", orders: 35, revenue: 4_000_000 }, { country: "US", orders: 5, revenue: 1_000_000 }],
  checkouts: { awaiting_payment: 1, paid: 0, completed: 28, failed: 2, refund_pending: 0, refunded: 1 },
  customers: { total: 120, new: 12, previous_new: 6, signups: days(30).map((item, index) => ({ day: item, customers: index % 2 })), countries: [{ country: "NG", customers: 110 }] },
  traffic: { views: 900, visitors: 300, daily: days(30).map(item => ({ day: item, views: 30, visitors: 10 })) },
  wallet: { top_ups: [{ currency: "NGN", count: 3, amount: 10_000_000 }], payouts: [], payouts_in_progress: 1 },
  stores: { total: 2, published: 1, draft: 1 },
  sandbox_requests: { total: 50, succeeded: 45, failed: 5, success_rate: 90, avg_ms: 100, p95_ms: 300, last_at: new Date().toISOString(), last_status: 200, top_errors: [{ code: "parameter_missing", count: 3 }], top_routes: [], series: days(30).map(item => ({ day: item, total: 2, failed: 0 })) },
  ...over,
});

let answer: unknown;
let asked: URL[];
beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  asked = [];
  answer = insights();
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    asked.push(url);
    if (url.pathname === "/v1/dashboard/insights") return Response.json(answer);
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found.", request_id: "req_1" } }, { status: 404 });
  }) as typeof fetch;
});
afterEach(cleanup);

const view = (props = { seesMoney: true, seesDevelopers: true }) =>
  render(
    <AdminProviders>
      <HomeInsights {...props} />
    </AdminProviders>,
  );

describe("the home analytics", () => {
  it("shows what waits, the sales with their trend, best sellers, channels, the map, customers, traffic, money and tests", async () => {
    view();
    expect(await screen.findByText("Your business at a glance")).toBeTruthy();
    expect(screen.getByRole("link", { name: /2 disputes to answer/ }).getAttribute("href")).toBe("/disputes");
    expect(screen.queryByText(/tickets waiting/)).toBeNull();
    expect(screen.getByText("40")).toBeTruthy();
    expect(screen.getAllByText("+100.0%").length).toBeGreaterThan(0);
    expect(screen.getByText("Your profit")).toBeTruthy();
    expect(screen.getByText("MTN Airtime")).toBeTruthy();
    expect(screen.getByText("Airtime")).toBeTruthy();
    expect(screen.getByText("Ada Top-ups")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Map of Africa: orders per country" })).toBeTruthy();
    expect(screen.getByText("Nigeria (NG)")).toBeTruthy();
    expect(screen.getByText("Customers of your stores")).toBeTruthy();
    expect(screen.getByText("Store traffic")).toBeTruthy();
    expect(screen.getByText("Money in and out")).toBeTruthy();
    expect(screen.getByText("Sandbox tests")).toBeTruthy();
    expect(screen.getByRole("link", { name: "parameter_missing" }).getAttribute("href")).toBe("/developers/logs?q=parameter_missing");
    expect(asked.at(-1)?.searchParams.get("days")).toBe("30");

    fireEvent.click(screen.getByRole("tab", { name: "Customers" }));
    expect(screen.getByRole("img", { name: "Map of Africa: customers per country" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "7 days" }));
    await vi.waitFor(() => expect(asked.some(url => url.searchParams.get("days") === "7")).toBe(true));
  });

  it("hides profit and money for roles without the wallet, and the tests without the developer tools", async () => {
    answer = insights({ wallet: null, attention: [] });
    view({ seesMoney: false, seesDevelopers: false });
    expect(await screen.findByText("Nothing is waiting on your team right now.")).toBeTruthy();
    expect(screen.queryByText("Your profit")).toBeNull();
    expect(screen.queryByText("Money in and out")).toBeNull();
    expect(screen.queryByText("Sandbox tests")).toBeNull();
  });
});
