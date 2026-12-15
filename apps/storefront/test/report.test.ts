// The customer's report (/account/report): the period from the address, the figures, chart and lists from the API,
// and its PDF downloaded through this site with the customer's session.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";
import { bucketLabel, percent, reportHref, reportPdfHref, reportPeriod } from "@/lib/report";
import { subMenuFor } from "@/components/app/sub-menus";

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));

const { default: ReportPage } = await import("@/app/(app)/account/report/page");
const { GET: downloadReport } = await import("@/app/api/report/route");

const report = {
  object: "customer_report",
  period: { key: "30d", label: "Last 30 days", from: "2026-11-16T00:00:00.000Z", to: "2026-12-15T10:00:00.000Z", bucket: "day" },
  generated_at: "2026-12-15T10:00:00.000Z",
  mode: "live",
  customer: { name: "Chi Okafor", email: "chi@example.com", country: "NG", currency: "NGN", member_since: "2026-10-01T00:00:00.000Z" },
  store: "BitoCard",
  currency: "NGN",
  orders: { total: 4, successful: 2, in_progress: 0, refunded: 1, failed: 1 },
  success_rate_bps: 5000,
  spent: [{ currency: "NGN", amount: 30000 }],
  refunded: [{ currency: "NGN", amount: 50000 }],
  average_order: { currency: "NGN", amount: 15000 },
  first_order_at: "2026-12-10T00:00:00.000Z",
  last_order_at: "2026-12-14T00:00:00.000Z",
  wallet: { in: [{ currency: "NGN", amount: 100000 }], out: [{ currency: "NGN", amount: 30000 }], balances: [{ currency: "NGN", amount: 70000 }], by_type: [{ label: "Top-ups", direction: "in", currency: "NGN", amount: 100000, count: 1 }, { label: "Purchases", direction: "out", currency: "NGN", amount: 30000, count: 2 }] },
  categories: [{ category: "airtime", label: "Airtime", count: 2, amount: 30000, currency: "NGN" }],
  top_products: [{ name: "MTN airtime", category: "airtime", brand: "mtn", count: 2, amount: 30000, currency: "NGN" }],
  series: [{ key: "2026-12-13", orders: 0, successful: 0, failed: 0, refunded: 0, spent: 0 }, { key: "2026-12-14", orders: 4, successful: 2, failed: 1, refunded: 1, spent: 30000 }],
  order_list: { total: 4, data: [{ id: "chk_1", product: "MTN airtime", category: "airtime", recipient: "+2349160937209", amount: 20000, currency: "NGN", status: "completed", outcome: "successful", created_at: "2026-12-14T09:00:00.000Z" }] },
  wallet_list: { total: 3, data: [{ id: "lp_1", type: "customer_top_up", label: "Top-ups", description: "Wallet top-up", amount: 100000, currency: "NGN", created_at: "2026-12-13T09:00:00.000Z" }] },
};

let asked: string[];

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session" });
  asked = [];
  vi.stubGlobal("fetch", async (input: string | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    asked.push(`${url.pathname}${url.search} ${new Headers(init?.headers).get("bitocard-customer-session")}`);
    if (url.pathname === "/v1/store/account/report") return Response.json(report);
    if (url.pathname === "/v1/store/account/report/pdf") return new Response("%PDF-1.3", { headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="bitocard-report-30d-2026-12-15.pdf"' } });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the report's helpers", () => {
  test("periods, links and chart labels", () => {
    expect([reportPeriod("90d"), reportPeriod("weekly"), reportPeriod(undefined)]).toEqual(["90d", "all", "all"]);
    expect([reportHref("all"), reportHref("12m"), reportPdfHref("30d")]).toEqual(["/account/report", "/account/report?period=12m", "/api/report?period=30d"]);
    expect([bucketLabel("2026-12-14", "day"), bucketLabel("2026-12", "month")]).toEqual(["14 Dec", "Dec 2026"]);
    expect([percent(5000), percent(null)]).toEqual(["50%", "—"]);
  });

  test("the report is under Orders", () => {
    const found = subMenuFor("/account/report", "", { groups: [], currency: "NGN" });
    expect(found).toMatchObject({ menu: { key: "orders" }, active: "/account/report" });
  });
});

describe("/account/report", () => {
  test("shows the period's figures, chart, outcomes, categories, wallets and latest orders, with the PDF to download", async () => {
    const html = renderToStaticMarkup(await ReportPage({ searchParams: Promise.resolve({ period: "30d" }) }));
    expect(asked[0]).toBe("/v1/store/account/report?period=30d bcc_session");
    expect(html).toContain("Your report");
    expect(html).toContain("Last 30 days");
    expect(html).toContain('href="/api/report?period=30d"');
    expect(html).toContain('aria-current="page" class="inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold ring-1 bg-navy-900');
    expect(html).toContain("₦300");
    expect(html).toContain("50%");
    expect(html).toContain('data-testid="spend-chart"');
    expect(html).toContain("14 Dec: ₦300");
    expect(html).toContain("How your orders ended");
    expect(html).toContain("Airtime");
    expect(html).toContain("Top-ups");
    expect(html).toContain('href="/account/orders/chk_1"');
    expect(html).toContain("The newest 1; the PDF has every one.");
  });

  test("says so when the report cannot be read", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: { type: "api_error", code: "api_error", message: "Down." } }, { status: 500 }));
    const html = renderToStaticMarkup(await ReportPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Your report cannot be shown right now.");
  });

  test("the PDF is read with the customer's session and downloaded, never cached", async () => {
    const res = await downloadReport(new Request("https://bitocard.com/api/report?period=30d"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("content-disposition")).toContain("bitocard-report-30d");
    expect(asked.at(-1)).toBe("/v1/store/account/report/pdf?period=30d bcc_session");
  });
});
