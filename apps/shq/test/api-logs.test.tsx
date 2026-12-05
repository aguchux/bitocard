// Developers > API logs: every sandbox call, filtered and searched on the server, and one call in full with why it
// failed, what to do, its bodies, its retries and what followed (the order and its webhooks).
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

const push = vi.fn();
const nav = { id: "log_1", search: new URLSearchParams() };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({ id: nav.id }),
  useSearchParams: () => nav.search,
  usePathname: () => "/developers/logs",
}));
vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/environment", () => ({ EnvironmentPanel: () => null }));
const state = { role: "developer", mode: "test" as "test" | "live" };
vi.mock("@/components/reseller", () => ({
  useReseller: () => ({ membership: { role: state.role, reseller: { status: "active" } }, mode: state.mode, setMode: () => undefined }),
  can: (membership: { role: string }, ...roles: string[]) => membership.role === "owner" || roles.includes(membership.role),
}));

const { default: LogsPage } = await import("@/app/(console)/developers/logs/page");
const { default: LogPage } = await import("@/app/(console)/developers/logs/[id]/page");

const summary = (over: object = {}) => ({
  object: "api_request",
  id: "log_1",
  request_id: "req_abc",
  created_at: new Date().toISOString(),
  method: "POST",
  path: "/v1/orders",
  route: "/v1/orders",
  status: 402,
  outcome: "failed",
  duration_ms: 84,
  via: "api_key",
  api_key_id: "key_1",
  store_id: null,
  replayed: false,
  error: { type: "invalid_request_error", code: "insufficient_funds", message: "Your wallet is short by ₦2,000.", param: null },
  object_type: null,
  object_id: null,
  ...over,
});
const detail = {
  ...summary(),
  api_key: { id: "key_1", name: "Backend", prefix: "bc_test_ab12" },
  user_agent: "reseller-backend/1.0",
  idempotency_key: "idem-1",
  request_body: { quote_id: "q_1" },
  response_body: { error: { code: "insufficient_funds" } },
  explanation: { summary: "Payment needed: insufficient_funds", cause: "The sandbox wallet does not hold enough.", fix: "Top up the sandbox wallet, then retry.", retry: "after_fix" },
  retries: [summary({ id: "log_2", status: 201, outcome: "succeeded", error: null, replayed: true })],
  related: [],
  trace: {
    object_id: "ord_1",
    order: { id: "ord_1", product: "MTN Airtime", status: "failed", simulate: "failed", failure_reason: "The network refused the top-up.", created_at: new Date().toISOString(), completed_at: null, steps: [{ action: "place", outcome: "failed", at: new Date().toISOString() }] },
    events: [{ id: "evt_1", type: "order.failed", created_at: new Date().toISOString(), deliveries: [{ endpoint_id: "we_1", url: "https://example.com/hooks", status: "failed", attempts: 3, last_response_status: 500, last_error: null, last_attempt_at: null }] }],
  },
};

let asked: URL[];
beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  Object.assign(state, { role: "developer", mode: "test" });
  nav.search = new URLSearchParams();
  push.mockClear();
  asked = [];
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    asked.push(url);
    if (url.pathname === "/v1/developers/requests") return Response.json({ object: "list", logging: "sandbox_only", retention_days: 30, data: [summary(), summary({ id: "log_3", method: "GET", path: "/v1/catalogue/products", status: 200, outcome: "succeeded", error: null })], has_more: false });
    if (url.pathname === "/v1/developers/requests/log_1") return Response.json(detail);
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found.", request_id: "req_1" } }, { status: 404 });
  }) as typeof fetch;
});
afterEach(cleanup);

const wrap = (node: ReactNode) => render(<AdminProviders>{node}</AdminProviders>);

describe("the API logs", () => {
  it("lists calls with their status and error, filters failures and opens a call", async () => {
    wrap(<LogsPage />);
    expect((await screen.findAllByText("insufficient_funds")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("/v1/catalogue/products").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "failed" } });
    await vi.waitFor(() => expect(asked.some(url => url.searchParams.get("outcome") === "failed")).toBe(true));
    fireEvent.click(screen.getAllByText("/v1/orders")[0]);
    expect(push).toHaveBeenCalledWith("/developers/logs/log_1");
  });

  it("searches for what a link asked for, and says live calls are never kept", async () => {
    nav.search = new URLSearchParams("q=insufficient_funds");
    state.mode = "live";
    wrap(<LogsPage />);
    expect(screen.getByText("Only sandbox calls are recorded")).toBeTruthy();
    await vi.waitFor(() => expect(asked.some(url => url.searchParams.get("q") === "insufficient_funds")).toBe(true));
  });

  it("is closed to roles without the developer tools", () => {
    state.role = "support";
    wrap(<LogsPage />);
    expect(screen.getByText("Owners, admins and developers only")).toBeTruthy();
    expect(asked.length).toBe(0);
  });

  it("explains a failed call, shows its bodies, its retry and what followed", async () => {
    wrap(<LogPage />);
    expect(await screen.findByText("Payment needed: insufficient_funds")).toBeTruthy();
    expect(screen.getByText("Top up the sandbox wallet, then retry.")).toBeTruthy();
    expect(screen.getByText(/Fix the request first/)).toBeTruthy();
    expect(screen.getByText(/"quote_id": "q_1"/)).toBeTruthy();
    expect(screen.getByText("The network refused the top-up.")).toBeTruthy();
    expect(screen.getByText("order.failed")).toBeTruthy();
    expect(screen.getByText("https://example.com/hooks")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open order/ }).getAttribute("href")).toBe("/orders/ord_1");
    expect(screen.getAllByText("Replayed").length).toBeGreaterThan(1);
  });
});
