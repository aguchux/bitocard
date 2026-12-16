// Virtual cards on a reseller's stores: their customers' cards (never numbers or expiry dates), what each earned them,
// their markup on BitoCard's card fees with what customers pay, why cards are closed when they are, and one card's story.
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

const params = { id: "card1" };
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => params, useSearchParams: () => new URLSearchParams(), usePathname: () => "/virtual-cards" }));
vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
const role = { value: "owner" };
vi.mock("@/components/reseller", () => ({
  useReseller: () => ({ membership: { role: role.value }, mode: "live" }),
  can: (membership: { role: string }, ...roles: string[]) => membership.role === "owner" || roles.includes(membership.role),
}));

const { default: VirtualCardsPage } = await import("@/app/(console)/virtual-cards/page");
const { default: VirtualCardPage } = await import("@/app/(console)/virtual-cards/[id]/page");

const now = new Date().toISOString();
const card = {
  object: "reseller_card",
  id: "card1",
  status: "active",
  status_reason: null,
  frozen_by: null,
  brand: "visa",
  last4: "4242",
  label: "Shopping",
  currency: "USD",
  balance: 5_000,
  pending: 0,
  loading: 0,
  markup_earned: 200,
  open_disputes: 1,
  customer: { id: "c1", name: "Chi Store", email: "chi@example.com" },
  store: { id: "s1", name: "Ada Cards" },
  created_at: now,
  terminated_at: null,
};
const fees = { creation: 300, funding_bps: 150, funding_min: 100, monthly: 0, unload: 0 };
const overview = (over: object = {}) => ({
  object: "reseller_cards",
  mode: "live",
  available: true,
  reason: null,
  stores: [{ id: "s1", name: "Ada Cards", subdomain: "ada", offered: true, reason: null }],
  markup: { markup_bps: 5_000, cap_bps: 10_000, effective_bps: 5_000 },
  fees: { bitocard: fees, customers: { ...fees, creation: 450, funding_bps: 225, funding_min: 150 } },
  totals: { open_cards: 1, cardholders: 1, on_cards: 5_000 },
  earned: [{ currency: "NGN", held: 30_000, released: 0 }],
  cards: [card],
  ...over,
});
let answer: unknown;
let saved: unknown = null;

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  role.value = "owner";
  saved = null;
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/v1/hosted-cards/markup" && input.method === "PUT") {
      saved = await input.json();
      return Response.json({ markup_bps: 2_000, cap_bps: 10_000, effective_bps: 2_000 });
    }
    if (url.pathname === "/v1/hosted-cards") return Response.json(answer);
    if (url.pathname === "/v1/hosted-cards/card1") {
      return Response.json({
        ...card,
        activity: [{ object: "card_movement", id: "m1", kind: "fund", status: "succeeded", amount: 5_000, currency: "USD", fee: 150, created_at: now }],
        disputes: [{ id: "d1", dispute_id: "dsp1", dispute_reference: "D-000042", transaction_id: "t1", reason: "unrecognised", reason_label: "I don’t recognise it", amount: 1_200, currency: "USD", status: "filed", decided_at: null, created_at: now }],
      });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found.", request_id: "req_1" } }, { status: 404 });
  }) as typeof fetch;
});

afterEach(cleanup);

const render$ = (node: ReactNode) => render(<AdminProviders>{node}</AdminProviders>);

describe("virtual cards on a reseller's stores", () => {
  it("lists their customers' cards with what each earned, and the fees with their markup", async () => {
    answer = overview();
    render$(<VirtualCardsPage />);
    expect((await screen.findAllByText("•••• 4242 · Shopping")).length).toBeGreaterThan(0);
    expect(screen.getByText("Your markup: 50% on BitoCard’s card fees")).toBeTruthy();
    expect(screen.getAllByText("$4.50").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2.25% (at least $1.50)").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$2.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("1 open").length).toBeGreaterThan(0);
    expect(screen.queryByText(/exp/i)).toBeNull();

    // Owners change their markup, within their market's cap.
    const field = screen.getByLabelText("Markup (%)");
    fireEvent.change(field, { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save markup" }));
    expect(await screen.findByText("At most 100%.")).toBeTruthy();
    fireEvent.change(field, { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save markup" }));
    await waitFor(() => expect(saved).toEqual({ markup_bps: 2_000 }));
  });

  it("says why their stores do not offer cards; support reads without changing the markup", async () => {
    role.value = "support";
    answer = overview({ available: false, reason: "not_enabled", cards: [] });
    render$(<VirtualCardsPage />);
    expect(await screen.findByText("BitoCard has not opened virtual cards for your stores yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save markup" })).toBeNull();
  });

  it("shows one card's loads and its customer's disputes", async () => {
    render$(<VirtualCardPage />);
    expect((await screen.findAllByText("Loaded")).length).toBeGreaterThan(0);
    const link = screen.getAllByRole("link", { name: "D-000042" })[0];
    expect(link.getAttribute("href")).toBe("/disputes/dsp1");
    expect(screen.getAllByText("$1.50").length).toBeGreaterThan(0);
  });

  it("members without access are told so", () => {
    role.value = "developer";
    render$(<VirtualCardsPage />);
    expect(screen.getByText("No access")).toBeTruthy();
  });
});
