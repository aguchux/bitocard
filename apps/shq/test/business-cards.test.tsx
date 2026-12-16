// Wallet > Cards: the reseller business's own cards. Why they are closed, setting the business up, making a card
// (fee first), and one card's loads from earnings with the fee shown before confirming.
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

const params = { id: "card1" };
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => params, useSearchParams: () => new URLSearchParams(), usePathname: () => "/wallet/cards" }));
vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
const role = { value: "owner" };
vi.mock("@/components/reseller", () => ({
  useReseller: () => ({ membership: { role: role.value }, mode: "test" }),
  can: (membership: { role: string }, ...roles: string[]) => membership.role === "owner" || roles.includes(membership.role),
}));

const { default: BusinessCardsPage } = await import("@/app/(console)/wallet/cards/page");
const { default: BusinessCardPage } = await import("@/app/(console)/wallet/cards/[id]/page");

const now = new Date().toISOString();
const card = { object: "card", id: "card1", mode: "test", status: "active", status_reason: null, frozen_by: null, brand: "visa", last4: "4242", label: "Ads", currency: "USD", balance: 5_000, pending: 0, loading: 0, created_at: now, updated_at: now, terminated_at: null };
const terms = { object: "card_program", country: "NG", mode: "test", enabled: true, brand: "visa", currency: "USD", max_cards_per_holder: 5, min_load: 500, max_balance: 1_000_000, daily_load: 500_000, monthly_load: 2_000_000, fees: { creation: 300, funding_bps: 150, funding_min: 100, monthly: 0, unload: 0 }, decline_limit: 3, new_holders: { daily_load: 100_000, max_balance: 200_000 }, holder_daily_loads: 10, blocked_mccs: [] };
const holder = { object: "cardholder", id: "h1", mode: "test", status: "approved", status_reason: null, business_name: "Ada Digital Ltd", created_at: now, updated_at: now };
let program: unknown;
const sent: Array<{ path: string; body: unknown }> = [];

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  role.value = "owner";
  sent.length = 0;
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    const body = input.method === "POST" ? await input.json().catch(() => ({})) : null;
    if (body) sent.push({ path: url.pathname, body });
    if (url.pathname === "/v1/cards/program") return Response.json(program);
    if (url.pathname === "/v1/cards/cardholder") return Response.json({ ...holder, status: "pending" });
    if (url.pathname === "/v1/cards" && input.method === "GET") return Response.json({ object: "list", data: [card] });
    if (url.pathname === "/v1/cards" && (body as { preview?: boolean }).preview) return Response.json({ object: "card_quote", fee: 300, currency: "USD", wallet: { amount: 450_000, currency: "NGN" }, rate: "1500" });
    if (url.pathname === "/v1/cards") return Response.json({ ...card, id: "card2", status: "creating" }, { status: 201 });
    if (url.pathname === "/v1/cards/card1") return Response.json(card);
    if (url.pathname === "/v1/cards/card1/transactions") return Response.json({ object: "list", data: [{ object: "card_movement", id: "m1", card_id: "card1", kind: "fund", status: "succeeded", amount: 5_000, currency: "USD", fee: 100, wallet: { amount: 7_650_000, currency: "NGN" }, rate: "1500", failure_reason: null, created_at: now, completed_at: now }] });
    if (url.pathname === "/v1/cards/card1/fund") return Response.json({ object: "card_load_quote", card_id: "card1", amount: 2_000, fee: 100, total: 2_100, currency: "USD", wallet: { amount: 3_150_000, currency: "NGN" }, rate: "1500" });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found.", request_id: "req_1" } }, { status: 404 });
  }) as typeof fetch;
});

afterEach(cleanup);

const render$ = (node: ReactNode) => render(<AdminProviders>{node}</AdminProviders>);

describe("Wallet > Cards", () => {
  it("says why business cards are closed", async () => {
    program = { object: "business_card_program", mode: "test", available: false, reason: "kyb_required", reason_text: "Business cards are for business accounts whose business has passed its check (KYB).", program: null, cardholder: null, cards_left: 0 };
    render$(<BusinessCardsPage />);
    expect(await screen.findByText(/whose business has passed its check/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "See the fee" })).toBeNull();
  });

  it("sets the business up with consent", async () => {
    program = { object: "business_card_program", mode: "test", available: true, reason: null, reason_text: null, program: terms, cardholder: null, cards_left: 5 };
    render$(<BusinessCardsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "I agree, set up my business" }));
    await waitFor(() => expect(sent).toContainEqual({ path: "/v1/cards/cardholder", body: { consent: true } }));
  });

  it("shows the fee before making a card, then makes it at that price", async () => {
    program = { object: "business_card_program", mode: "test", available: true, reason: null, reason_text: null, program: terms, cardholder: holder, cards_left: 4 };
    render$(<BusinessCardsPage />);
    expect((await screen.findAllByText("Ads")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("1.5% (at least $1.00)").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Name for the card (only you see it)"), { target: { value: "Ads 2" } });
    fireEvent.click(screen.getByRole("button", { name: "See the fee" }));
    fireEvent.click(await screen.findByRole("button", { name: "Make the card", hidden: true }));
    await waitFor(() => expect(sent).toContainEqual({ path: "/v1/cards", body: { label: "Ads 2", expected_amount: 450_000 } }));
  });

  it("one card: loads from earnings with the fee first; support only reads", async () => {
    render$(<BusinessCardPage />);
    expect((await screen.findAllByText("Loaded")).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Amount (US dollars)"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Load card" }));
    expect(await screen.findByText(/\$20\.00 onto the card plus \$1\.00 fee/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load", hidden: true }));
    await waitFor(() => expect(sent).toContainEqual({ path: "/v1/cards/card1/fund", body: { amount: 2_000, currency: "NGN", expected_amount: 3_150_000 } }));
    cleanup();
    role.value = "support";
    render$(<BusinessCardPage />);
    expect((await screen.findAllByText("Loaded")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Load card" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show details" })).toBeNull();
  });
});
