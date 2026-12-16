// Orders > Virtual cards: the figures, the float with each issuer, the cards and programmes; a card's page where
// operations freeze or close it and finance or operations check it with the issuer; support only reads.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

const route = vi.hoisted(() => ({ params: {} as Record<string, string> }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => route.params,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/orders/cards",
}));

const { default: CardsPage } = await import("@/app/(console)/orders/cards/page");
const { default: CardPage } = await import("@/app/(console)/orders/cards/[id]/page");

const slow = { timeout: 10000 };
let sent: Array<{ method: string; path: string; body: unknown; search: string }>;
let roles = ["operations"];

const card = {
  object: "card",
  id: "22222222-2222-4222-8222-222222222222",
  mode: "live",
  status: "active",
  status_reason: null,
  brand: "visa",
  last4: "4242",
  exp_month: 12,
  exp_year: 2029,
  label: "Shopping",
  currency: "USD",
  balance: 2500,
  pending: 0,
  loading: 0,
  frozen_by: null,
  issuer: "bitnob",
  issuer_card_id: "bn_card_1",
  reference: "bc_card_abc",
  decline_count: 0,
  holder: { id: "h1", status: "approved", reference: "bc_ch_1", customer: { id: "c1", name: "Ada Obi", email: "ada@example.com", phone: null, country: "NG" }, customer_reference: null },
  store: { id: "s1", name: "BitoCard", subdomain: "bitocard" },
  reseller: { id: "r1", name: "BitoCard NG", house: true },
  created_at: "2026-12-16T09:00:00Z",
  terminated_at: null,
  updated_at: "2026-12-16T09:00:00Z",
};

const detail = {
  object: "admin_card",
  card,
  movements: [
    { id: "m1", kind: "fund", status: "pending", raw_status: "unclear", amount: 1000, fee: 15, wallet: { amount: 1015, currency: "USD" }, rate: null, reference: "bc_cm_1", attempts: 1, last_error: "Timed out", issuer_movement_id: null, failure_reason: null, can_check: true, created_at: "2026-12-16T09:05:00Z", completed_at: null },
  ],
  transactions: [{ id: "t1", kind: "authorisation", status: "settled", amount: 500, merchant: { name: "Netflix", country: "US", amount: null, currency: null }, decline_reason: null, issuer_transaction_id: "tx1", mcc: "4899", parent_id: null, created_at: "2026-12-16T09:10:00Z", settled_at: null }],
  ledger: [],
  reveals: { total: 2, last_24_hours: 1, latest: [] },
  disputes: [
    { object: "card_dispute", id: "33333333-3333-4333-8333-333333333333", dispute_id: "d1", dispute_reference: "D-000042", transaction_id: "t1", reason: "unrecognised", reason_label: "I don’t recognise this payment", amount: 500, currency: "USD", status: "filed", reference: "bc_vcd_1", issuer_dispute_id: "sbx_dsp_1", fee: 0, holder_at_fault: false, note: null, filed_at: "2026-12-16T09:11:00Z", decided_at: null, created_at: "2026-12-16T09:11:00Z" },
  ],
  activity: [],
  can: { freeze: true, unfreeze: false, terminate: true },
};

const zero = { created: 0, terminated: 0, funded: 0, loads: 0, funding_fees: 0, unloaded: 0, returned_on_close: 0, failed_movements: 0, spent: 0, refunds: 0, declines: 0, decline_rate: 0, fees_earned: 0, issuer_costs: 0, margin: 0 };
const overview = {
  object: "card_overview",
  mode: "live",
  days: 30,
  from: "2026-11-16T00:00:00Z",
  to: "2026-12-16T10:00:00Z",
  cards: { creating: 0, active: 3, frozen: 1, terminating: 0, terminated: 2, failed: 0 },
  cardholders: { pending: 0, approved: 4, rejected: 0, suspended: 0 },
  period: { ...zero, created: 4, funded: 12_000, loads: 5, spent: 4_550, declines: 1, decline_rate: 0.1, fees_earned: 900, issuer_costs: 300, margin: 600 },
  channels: { bitocard: 3, stores: 1 },
  markets: [{ country: "NG", cards: 4 }],
  attention: { unclear_movements: 1, frozen_by_bitocard: 0, stuck: 0, holders_pending: 0, reconciliation_mismatches: 0 },
  floats: [{ object: "card_float", issuer: "bitnob", mode: "live", currency: "USD", float: 50_000, on_cards: 9_000, company: 41_000, floor: 100_000, below_floor: true, reconciliations: [] }],
  daily: Array.from({ length: 30 }, (_, index) => ({ day: `2026-11-${String(index + 1).padStart(2, "0")}`, created: 0, funded: 0, spent: 0, declines: 0 })),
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
    if (url.pathname === "/v1/admin/cards/overview") return ok(overview);
    if (url.pathname === "/v1/admin/cards/list") return ok({ object: "list", data: [card], total: 1, has_more: false });
    if (url.pathname === "/v1/admin/cards/cardholders") return ok({ object: "list", data: [], total: 0, has_more: false });
    if (url.pathname === "/v1/admin/cards/programs") return ok({ object: "list", data: [], defaults: null });
    if (url.pathname === "/v1/admin/cards/float") return ok({ id: "f1" });
    if (url.pathname === "/v1/admin/cards/issuer-key") {
      const registered = input.method === "POST";
      return ok({ object: "card_issuer_key", issuer: "bitnob", environment: "sandbox", configured: true, program: "prepaid", secure_view: false, registered, registered_at: registered ? "2026-12-16T10:00:00Z" : null, registered_by: registered ? "a1" : null, fingerprint: registered ? "ab".repeat(32) : null, ready_for_live: false, problems: registered ? ["Choose Bitnob’s prepaid_platinum or prepaid_premium programme."] : ["Register the card details key.", "Choose Bitnob’s prepaid_platinum or prepaid_premium programme."] });
    }
    if (url.pathname === `/v1/admin/cards/${card.id}`) return ok(detail);
    if (url.pathname === `/v1/admin/cards/${card.id}/freeze`) return ok({ ...detail, card: { ...card, status: "frozen", frozen_by: "bitocard" }, can: { freeze: false, unfreeze: true, terminate: true } });
    if (url.pathname === `/v1/admin/cards/${card.id}/check`) return ok({ object: "card_check", status_before: "active", status: "active", transactions_posted: 2, movements_settled: 1, balance_returned: 0, detail });
    if (url.pathname.endsWith("/decide")) return ok({ ...detail.disputes[0], status: "won" });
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

describe("Virtual cards in the admin app", () => {
  test(
    "the card details key: super admins register it with a reason; others only see where it stands",
    slow,
    async () => {
      roles = ["super_admin"];
      render_(<CardsPage />);
      expect(await screen.findByText("No key registered")).toBeTruthy();
      expect(screen.getByText("No secure page")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Register key/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "Sandbox first" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Register key" }));
      await waitFor(() => expect(sent.find(call => call.method === "POST" && call.path === "/v1/admin/cards/issuer-key")?.body).toEqual({ reason: "Sandbox first" }));
      cleanup();
      roles = ["support"];
      render_(<CardsPage />);
      expect(await screen.findByText("Card details key")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Register key|Replace key/ })).toBeNull();
    },
  );

  test(
    "the figures, the float below its floor, the list with its filters, and finance recording money sent",
    slow,
    async () => {
      roles = ["finance"];
      render_(<CardsPage />);
      expect(await screen.findByText(/float with Bitnob is below its floor/)).toBeTruthy();
      expect(screen.getByText("$120")).toBeTruthy();
      expect((await screen.findAllByText("Visa •••• 4242")).length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("tab", { name: "Needs action" }));
      await waitFor(() => expect(sent.some(call => call.path === "/v1/admin/cards/list" && call.search.includes("status=attention"))).toBe(true));

      fireEvent.click(screen.getByRole("button", { name: /Record money sent/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText("Issuer"), { target: { value: "bitnob" } });
      fireEvent.change(within(dialog).getByLabelText("Amount sent (US$)"), { target: { value: "5,000.50" } });
      fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "Wire to Bitnob 16 Dec" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Record it" }));
      await waitFor(() => expect(sent.find(call => call.path === "/v1/admin/cards/float")?.body).toEqual({ mode: "live", issuer: "bitnob", amount: 500_050, reason: "Wire to Bitnob 16 Dec" }));
    },
  );

  test(
    "operations check a card with the issuer and freeze it with a reason; support sees no actions",
    slow,
    async () => {
      route.params = { id: card.id };
      roles = ["operations"];
      render_(<CardPage />);
      expect((await screen.findAllByText("Netflix")).length).toBeGreaterThan(0);
      expect(screen.getAllByText("Timed out").length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: /Check with issuer/ }));
      expect(await screen.findByText(/2 transactions posted, 1 loads settled/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /^Freeze$/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Fraud report from holder's bank" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Freeze" }));
      await waitFor(() => expect(sent.find(call => call.path.endsWith("/freeze"))?.body).toEqual({ reason: "Fraud report from holder's bank" }));
      cleanup();

      roles = ["support"];
      render_(<CardPage />);
      expect((await screen.findAllByText("Netflix")).length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: /Check with issuer/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Freeze$/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /Close card/ })).toBeNull();
    },
  );

  test(
    "finance records the card partner's decision on a dispute; operations cannot",
    slow,
    async () => {
      route.params = { id: card.id };
      roles = ["finance"];
      render_(<CardPage />);
      expect((await screen.findAllByText("D-000042: $5")).length).toBeGreaterThan(0);
      fireEvent.click(screen.getAllByRole("button", { name: "Decide" })[0]);
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "Partner ruled for the holder" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Record decision" }));
      await waitFor(() => expect(sent.find(call => call.path.endsWith("/decide"))?.body).toEqual({ outcome: "won", holder_at_fault: false, note: "Partner ruled for the holder" }));
      cleanup();

      roles = ["operations"];
      render_(<CardPage />);
      expect((await screen.findAllByText("D-000042: $5")).length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: "Decide" })).toBeNull();
    },
  );
});
