// Virtual cards on bitocard.com: Wallet > Cards lists the cards and Get a card; Get a card asks the holder's details
// before the fee; the card's page shows the balance, the forms and the activity; the actions quote first, then send
// at the quoted price with a kept Idempotency-Key, and never keep the revealed details. A card payment can be disputed
// from its row (phase 6).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";

const redirect = vi.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});
const revalidatePath = vi.fn();
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url), notFound: () => { throw new Error("not-found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidatePath(path) }));

const { cardAction, createCard, disputeCardPayment, enrolCardholder, moveCardMoney, revealCard } = await import("@/lib/card-actions");
const { cardActivityLine, fundingFeeText } = await import("@/lib/cards");
const { default: CardsPage } = await import("@/app/(app)/account/cards/page");
const { default: NewCardPage } = await import("@/app/(app)/account/cards/new/page");
const { default: CardPage } = await import("@/app/(app)/account/cards/[id]/page");

const id = "0b0c4d6e-1111-4222-8333-444455556666";
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const customer = { object: "customer", id: "c1", email: "ada@example.com", name: "Ada Obi", email_verified: true, transaction_pin_set: true, country: "NG", currency: "NGN" };
const program = { object: "card_program", mode: "test", brand: "visa", max_cards_per_holder: 3, min_load: 500, max_balance: 100_000, fees: { creation: 200, funding_bps: 150, funding_min: 100, monthly: 0, unload: 0 } };
const card = {
  object: "card", id, status: "active", status_reason: null, brand: "visa", last4: "4242", exp_month: 3, exp_year: 2029, label: "Netflix", currency: "USD",
  balance: 2_000, pending: 300, loading: 0, frozen_by: null, can_freeze: true, can_unfreeze: false, can_reveal: true, can_terminate: false, can_fund: true, can_unload: true, can_archive: false, archived: false,
  created_at: "2026-12-16T09:00:00.000Z", terminated_at: null,
};
const holder = (status: string, reason: string | null = null) => ({ object: "cardholder", id: "h1", status, status_reason: reason, can_retry: status === "rejected" });
const summary = (over: Record<string, unknown> = {}) => ({ object: "card_summary", available: true, reason: null, reason_text: null, program, cardholder: holder("approved"), cards: [card], cards_left: 2, archived_count: 0, ...over });
const wallet = { object: "customer_wallet", currency: "NGN", balance: 1_250_000, wallets: [{ currency: "NGN", primary: true, balance: 1_250_000 }, { currency: "USD", primary: false, balance: 4_200 }] };

function api(routes: Record<string, unknown>) {
  const fetch = vi.fn(async (url: string) => {
    const parsed = new URL(url);
    const key = `${parsed.pathname}${parsed.search}`;
    const value = key in routes ? routes[key] : parsed.pathname in routes ? routes[parsed.pathname] : undefined;
    if (value === undefined) return reply({ error: { code: "resource_missing", message: "Not found" } }, 404);
    return value instanceof Response ? value : reply(value);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const bodyOf = (fetch: ReturnType<typeof api>, index = 0) => JSON.parse(String((fetch.mock.calls[index] as unknown as [string, RequestInit])[1].body));
const headerOf = (fetch: ReturnType<typeof api>, name: string, index = 0) => new Headers((fetch.mock.calls[index] as unknown as [string, RequestInit])[1].headers).get(name);

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  vi.stubEnv("STOREFRONT_URL", "https://bitocard.com");
  setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session" });
  redirect.mockClear();
  revalidatePath.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the pages", () => {
  test("Wallet > Cards: each card's face (never the full number), Get a card while there is room", async () => {
    api({ "/v1/store/account": customer, "/v1/store/cards": summary() });
    const html = renderToStaticMarkup(await CardsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Netflix ending 4242, $20.00, Active");
    expect(html).toContain(`href="/account/cards/${id}"`);
    expect(html).toContain('href="/account/cards/new"');
    expect(html).toContain("Only money you could withdraw can go on a card");
  });

  test("where cards are not offered it says why and where to fix it", async () => {
    api({ "/v1/store/account": customer, "/v1/store/cards": summary({ available: false, reason: "customer_verification_required", reason_text: "Verify your identity before getting a card.", cards: [] }) });
    const html = renderToStaticMarkup(await CardsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Verify your identity before getting a card.");
    expect(html).toContain('href="/account/verification"');
    expect(html).not.toContain('href="/account/cards/new"');
  });

  test("Get a card: the fees, then the holder's details until approved, then paying from a wallet", async () => {
    api({ "/v1/store/account": customer, "/v1/store/cards": summary({ cardholder: holder("rejected", "The ID number did not match."), cards: [] }), "/v1/store/wallet": wallet });
    let html = renderToStaticMarkup(await NewCardPage());
    expect(html).toContain("1.5% (at least $1.00)");
    expect(html).toContain("The ID number did not match.");
    expect(html).toContain('aria-label="Your details for the card"');
    expect(html).toContain(">BVN<");
    api({ "/v1/store/account": customer, "/v1/store/cards": summary({ cards: [] }), "/v1/store/wallet": wallet });
    html = renderToStaticMarkup(await NewCardPage());
    expect(html).toContain('aria-label="Get a card"');
    // US dollars first.
    expect(html.indexOf("US dollar wallet")).toBeLessThan(html.indexOf("NGN wallet"));
  });

  test("a card's page: the balance and what is held, both money forms, activity, and the sandbox tools", async () => {
    api({
      "/v1/store/account": customer,
      [`/v1/store/cards/${id}`]: card,
      [`/v1/store/cards/${id}/activity`]: { object: "list", data: [{ object: "card_transaction", id: "t1", kind: "decline", status: "declined", amount: 100_000, merchant: { name: "Sandbox Shop", amount: null, currency: null }, decline_reason: "Insufficient balance on the card.", created_at: "2026-12-16T10:00:00.000Z" }] },
      "/v1/store/cards": summary(),
      "/v1/store/wallet": wallet,
      "/v1/store/wallet/withdrawals": { object: "wallet_withdrawals", mode: "test", hold_days: 15, tremendous_available: true, blocked: null, wallets: [{ currency: "USD", balance: 4_200, available: 3_000, waiting: 0, minimum: 1000, tremendous: true }] },
    });
    const html = renderToStaticMarkup(await CardPage({ params: Promise.resolve({ id }) }));
    expect(html).toContain("Held for payments");
    expect(html).toContain('aria-label="Add money to the card"');
    expect(html).toContain('aria-label="Move to a wallet"');
    expect(html).toContain("$30.00 can go on a card");
    expect(html).toContain("Declined: Insufficient balance on the card");
    expect(html).toContain("Sandbox: try the card");
    expect(html).toContain("Show card details");
    expect(html).not.toContain("4242 4242");
  });

  test("a payment can be disputed from its row; a disputed one links to its dispute", async () => {
    const payment = { object: "card_transaction", kind: "authorisation", status: "settled", amount: 1_500, merchant: { name: "Unknown Shop", amount: null, currency: null }, decline_reason: null, created_at: "2026-12-16T10:00:00.000Z" };
    api({
      "/v1/store/account": customer,
      [`/v1/store/cards/${id}`]: card,
      [`/v1/store/cards/${id}/activity`]: {
        object: "list",
        data: [
          { ...payment, id: "t1", can_dispute: true, dispute: null },
          { ...payment, id: "t2", can_dispute: false, dispute: { id: "d2", reference: "D-000042", status: "filed" } },
        ],
      },
      "/v1/store/cards": summary(),
      "/v1/store/wallet": wallet,
      "/v1/store/wallet/withdrawals": { object: "wallet_withdrawals", mode: "test", hold_days: 15, tremendous_available: true, blocked: null, wallets: [] },
    });
    const html = renderToStaticMarkup(await CardPage({ params: Promise.resolve({ id }) }));
    expect(html.match(/Report a problem/g)?.length).toBe(1);
    expect(html).toContain('href="/account/disputes/d2"');
    expect(html).toContain("Disputed: with our card partner (D-000042)");
  });
});

describe("the actions", () => {
  test("enrolling sends the details once agreed, and says what the partner answered", async () => {
    expect((await enrolCardholder({}, form({ id_type: "bvn", id_number: "22233344455", address_line1: "1 Marina", city: "Lagos" }))).field).toBe("consent");
    const fetch = api({ "/v1/store/cards/cardholder": holder("approved") });
    const state = await enrolCardholder({}, form({ consent: "on", id_type: "bvn", id_number: "22233344455", address_line1: "1 Marina", city: "Lagos" }));
    expect(state.notice).toContain("approved");
    expect(bodyOf(fetch)).toEqual({ consent: true, id_type: "bvn", id_number: "22233344455", address_line1: "1 Marina", city: "Lagos" });
    // The card partner's questions about work and use go straight through.
    const asked = api({ "/v1/store/cards/cardholder": holder("pending") });
    await enrolCardholder({}, form({ consent: "on", id_type: "nin", id_number: "12345678901", address_line1: "1 Marina", city: "Lagos", occupation: "Engineer", employment_status: "employed", account_purpose: "Subscriptions", annual_income: "5000000", expected_monthly_volume: "200" }));
    expect(bodyOf(asked)).toMatchObject({ occupation: "Engineer", employment_status: "employed", account_purpose: "Subscriptions", annual_income: "5000000", expected_monthly_volume: "200" });
  });

  test("getting a card: priced first, then paid at that price with the form's key, and opened", async () => {
    const quote = { object: "card_quote", fee: 200, currency: "USD", wallet: { amount: 300_000, currency: "NGN" }, rate: "1500" };
    let fetch = api({ "/v1/store/cards": quote });
    const priced = await createCard({}, form({ intent: "price", currency: "NGN" }));
    expect(priced.price?.wallet.amount).toBe(300_000);
    expect(bodyOf(fetch)).toEqual({ currency: "NGN", preview: true });
    fetch = api({ "/v1/store/cards": { ...card, id, status: "creating" } });
    await expect(createCard({}, form({ currency: "NGN", expected_amount: "300000", key: "key-12345678" }))).rejects.toThrow(`redirect:/account/cards/${id}`);
    expect(bodyOf(fetch)).toEqual({ currency: "NGN", expected_amount: 300_000 });
    expect(headerOf(fetch, "idempotency-key")).toBe("key-12345678");
  });

  test("adding money: the amount in cents, priced, then sent at the quoted wallet amount; refusals shown", async () => {
    let fetch = api({ [`/v1/store/cards/${id}/fund`]: { object: "card_load_quote", amount: 1_000, fee: 100, total: 1_100, wallet: { amount: 1_100, currency: "USD" }, rate: null } });
    expect((await moveCardMoney({}, form({ id, direction: "fund", currency: "USD", amount: "10", intent: "price" }))).price?.fee).toBe(100);
    expect(bodyOf(fetch)).toEqual({ amount: 1_000, currency: "USD", preview: true });
    fetch = api({ [`/v1/store/cards/${id}/fund`]: { object: "card_load", card } });
    expect((await moveCardMoney({}, form({ id, direction: "fund", currency: "USD", amount: "10", expected_amount: "1100", key: "key-abcdefgh" }))).notice).toContain("on its way");
    expect(bodyOf(fetch)).toEqual({ amount: 1_000, currency: "USD", expected_amount: 1_100 });
    api({ [`/v1/store/cards/${id}/fund`]: reply({ error: { type: "invalid_request_error", code: "insufficient_funds", message: "Only money you can withdraw can go on a card.", param: "amount" } }, 402) });
    const refused = await moveCardMoney({}, form({ id, direction: "fund", currency: "USD", amount: "10", expected_amount: "1100" }));
    expect([refused.error, refused.field]).toEqual(["Only money you can withdraw can go on a card.", "amount"]);
  });

  test("closing asks the API with the PIN guard's route; a PIN refusal reads as the prompt expects", async () => {
    api({ [`/v1/store/cards/${id}/terminate`]: reply({ error: { type: "permission_error", code: "transaction_pin_required", message: "x" } }, 403) });
    expect((await cardAction({}, form({ id, action: "terminate" }))).error).toBe("Enter your transaction PIN to continue.");
    expect((await cardAction({}, form({ id, action: "delete" }))).error).toBe("That cannot be done.");
  });

  test("disputing a payment: the reason and what happened are checked, then sent; a frozen card is said", async () => {
    const transaction = "1b0c4d6e-1111-4222-8333-444455556666";
    expect((await disputeCardPayment({}, form({ id, transaction, reason: "made_up", message: "Something happened here." }))).field).toBe("reason");
    expect((await disputeCardPayment({}, form({ id, transaction, reason: "duplicate", message: "short" }))).field).toBe("message");
    const fetch = api({ [`/v1/store/cards/${id}/transactions/${transaction}/dispute`]: { object: "card_dispute", dispute_id: "d1", card_frozen: true } });
    const state = await disputeCardPayment({}, form({ id, transaction, reason: "unrecognised", message: "I never shopped at this merchant." }));
    expect(state.notice).toContain("card is frozen");
    expect(bodyOf(fetch)).toEqual({ reason: "unrecognised", message: "I never shopped at this merchant." });
    api({ [`/v1/store/cards/${id}/transactions/${transaction}/dispute`]: reply({ error: { type: "conflict_error", code: "dispute_exists", message: "You have already disputed this payment." } }, 409) });
    expect((await disputeCardPayment({}, form({ id, transaction, reason: "duplicate", message: "Charged twice for it." }))).error).toBe("You have already disputed this payment.");
  });

  test("revealing passes the partner's details straight to the page and nothing else", async () => {
    api({ [`/v1/store/cards/${id}/reveal`]: { object: "card_reveal", card_id: id, kind: "details", number: "4242424242424242", cvv: "123", exp_month: 3, exp_year: 2029, expires_at: "x" } });
    expect(await revealCard({}, form({ id }))).toEqual({ details: { kind: "details", number: "4242424242424242", cvv: "123", exp_month: 3, exp_year: 2029 } });
  });

  test("activity lines and the funding fee in words", () => {
    expect(fundingFeeText(program as never)).toBe("1.5% (at least $1.00)");
    expect(cardActivityLine({ object: "card_movement", id: "m", kind: "fund", status: "succeeded", amount: 5_000, fee: 100, wallet: { amount: 5_100, currency: "USD" }, failure_reason: null, created_at: "" })).toEqual({ title: "Added from USD wallet", amount: "+$50.00", note: null, tone: "good" });
  });
});
