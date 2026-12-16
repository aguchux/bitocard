// Orders > Tremendous payouts: the live balance and figures, the list of customers' and resellers' payouts, and a
// payout's page where finance resends a bounced email or cancels the reward (the money returned), support only reads.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

const route = vi.hoisted(() => ({ params: {} as Record<string, string> }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => route.params,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/orders/tremendous",
}));

const { default: TremendousPage } = await import("@/app/(console)/orders/tremendous/page");
const { default: TremendousPayoutPage } = await import("@/app/(console)/orders/tremendous/[kind]/[id]/page");

const slow = { timeout: 10000 };
let sent: Array<{ method: string; path: string; body: unknown; search: string }>;
let roles = ["finance"];

const payout = {
  object: "tremendous_payout",
  kind: "customer",
  id: "11111111-1111-4111-8111-111111111111",
  mode: "live",
  status: "paid",
  amount: 2_000_000,
  fee: 0,
  currency: "NGN",
  reference: "bc_cwp_abc123",
  provider: "tremendous",
  order_id: "ORD1XXXXXXXX",
  reward_id: "RWD1XXXXXXXX",
  delivery_status: "FAILED",
  delivery_label: "Email not delivered",
  delivery_checked_at: "2026-12-16T10:00:00Z",
  cancelled_at: null,
  failure_reason: null,
  sent_to: "a•••@example.com",
  holder: { kind: "customer", id: "c1", name: "Ada Obi", email: "ada@example.com", store: "BitoCard" },
  unsettled: false,
  actions: { resend: true, cancel: true, check: true },
  created_at: "2026-12-16T09:00:00Z",
  completed_at: "2026-12-16T09:01:00Z",
};

const overview = {
  object: "tremendous_overview",
  mode: "live",
  days: 30,
  account: { configured: true, sandbox: false, campaign: true, products: false, webhook: true, balance: { available: 6000, pending: 125.5, currency: "USD" }, balance_error: null, read_at: "2026-12-16T10:00:00Z" },
  totals: { count: 3, paid_count: 2, paid_usd_cents: 2600, in_progress_usd_cents: 1300, success_rate: 0.67, average_usd_cents: 1300, unconverted: [] },
  currencies: [{ currency: "NGN", paid: 4_000_000, paid_count: 2, in_progress: 2_000_000, in_progress_count: 1, failed: 0, failed_count: 0, returned: 0, returned_count: 0, fees: 0, paid_usd_cents: 2600 }],
  holders: [
    { kind: "customer", count: 2, paid_count: 1, paid_usd_cents: 1300 },
    { kind: "reseller", count: 1, paid_count: 1, paid_usd_cents: 1300 },
  ],
  delivery: { delivered: 1, waiting: 0, bounced: 1, cancelled: 0 },
  attention: { bounced: 1, unsettled: 0 },
  daily: Array.from({ length: 30 }, (_, index) => ({ date: `2026-11-${String(index + 1).padStart(2, "0")}`, paid: index === 29 ? 2 : 0, failed: 0, paid_usd_cents: index === 29 ? 2600 : 0 })),
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  sent = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const body = input.method === "GET" ? null : await input.json().catch(() => null);
    sent.push({ method: input.method, path: url.pathname, body, search: url.search });
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles, authenticator: true, authenticator_required: false }, step_up_until: "2099-01-01T00:00:00Z" });
    if (url.pathname === "/v1/admin/tremendous/overview") return ok(overview);
    if (url.pathname === "/v1/admin/tremendous/payouts") return ok({ object: "list", data: [payout], has_more: false });
    if (url.pathname === `/v1/admin/tremendous/payouts/customer/${payout.id}`) return ok({ ...payout, entries: [{ id: "e1", type: "customer_wallet_payout", reference: `customer_wallet_payout:${payout.id}`, description: "Withdrawal to Tremendous", created_at: payout.created_at }], history: [] });
    if (url.pathname.endsWith("/cancel")) return ok({ ...payout, status: "failed", delivery_status: "CANCELED", cancelled_at: "2026-12-16T11:00:00Z", actions: { resend: false, cancel: false, check: false }, entries: [], history: [] });
    if (url.pathname.endsWith("/resend")) return ok({ ...payout, delivery_status: "PENDING", actions: { resend: false, cancel: false, check: true }, entries: [], history: [] });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const render_ = (node: React.ReactNode) =>
  render(
    <AdminProviders>
      <AdminGate>{node}</AdminGate>
    </AdminProviders>,
  );

describe("Tremendous payouts in the admin app", () => {
  test(
    "the live balance, the period's figures and the list with its filters",
    slow,
    async () => {
      roles = ["support"];
      render_(<TremendousPage />);
      expect(await screen.findByText("$6,000.00")).toBeTruthy();
      expect(screen.getByText(/\$125\.50 pending/)).toBeTruthy();
      expect(screen.getAllByText("$26").length).toBeGreaterThan(0);
      expect((await screen.findAllByText("bc_cwp_abc123")).length).toBeGreaterThan(0);
      expect(screen.getAllByText("Email bounced").length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("tab", { name: "Needs action" }));
      await waitFor(() => expect(sent.some(call => call.path === "/v1/admin/tremendous/payouts" && call.search.includes("delivery=attention"))).toBe(true));
      fireEvent.click(screen.getByRole("tab", { name: "Resellers" }));
      await waitFor(() => expect(sent.some(call => call.search.includes("holder=reseller"))).toBe(true));
    },
  );

  test(
    "finance cancels a bounced reward with a reason; support sees no actions",
    slow,
    async () => {
      route.params = { kind: "customer", id: payout.id };
      roles = ["finance"];
      render_(<TremendousPayoutPage />);
      expect(await screen.findByText(/reward email to a•••@example.com bounced/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Cancel and return/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Bounced twice" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel reward" }));
      await waitFor(() => expect(sent.find(call => call.path.endsWith("/cancel"))?.body).toEqual({ reason: "Bounced twice" }));
      cleanup();

      roles = ["support"];
      render_(<TremendousPayoutPage />);
      expect(await screen.findByText(/reward email to a•••@example.com bounced/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Cancel and return/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /Resend email/ })).toBeNull();
    },
  );
});
