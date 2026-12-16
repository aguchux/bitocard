// Withdrawing wallet money as a Tremendous reward: the page shows what each wallet can withdraw now and what waits for
// the hold, asks for Tremendous first (or the identity check), and withdrawing sends the amount in the wallet's
// currency with the account; the API's answers read as the customer should.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";

const redirect = vi.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});
const revalidatePath = vi.fn();
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url) }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidatePath(path) }));

const { addTremendous, resendWithdrawal, withdraw } = await import("@/lib/withdrawals");
const { default: WithdrawPage } = await import("@/app/(app)/account/wallet/withdraw/page");

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const customer = { object: "customer", id: "c1", email: "ada@example.com", name: "Ada Obi", email_verified: true, transaction_pin_set: true, country: "NG", currency: "NGN" };
const summary = (blocked: string | null = null) => ({
  object: "wallet_withdrawals",
  mode: "live",
  hold_days: 15,
  tremendous_available: true,
  blocked,
  wallets: [
    { currency: "NGN", balance: 3_800_000, available: 3_000_000, waiting: 300_000, minimum: 1_500_000, tremendous: true },
    { currency: "USD", balance: 0, available: 0, waiting: 0, minimum: 1000, tremendous: true },
  ],
});
const account = { object: "wallet_payout_account", id: "a1", mode: "live", kind: "tremendous", name: "Tremendous", detail: "a•••@example.com", account_name: "ADA OBI", payouts_available_from: "2026-12-15T10:00:00.000Z", ready: true, created_at: "2026-12-14T10:00:00.000Z" };

function api(routes: Record<string, unknown>) {
  const fetch = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    return path in routes ? reply(routes[path]) : reply({ error: { code: "resource_missing", message: "Not found" } }, 404);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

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

describe("the withdraw page", () => {
  test("what can go now and what waits for the hold, with the form once Tremendous is ready", async () => {
    api({ "/v1/store/account": customer, "/v1/store/wallet/withdrawals": summary(), "/v1/store/wallet/withdrawals/accounts": { object: "list", data: [account] }, "/v1/store/wallet/withdrawals/payouts": { object: "list", data: [] } });
    const html = renderToStaticMarkup(await WithdrawPage());
    expect(html).toContain("₦30,000");
    expect(html).toContain("₦3,000");
    expect(html).toContain("Waiting for the 15-day hold");
    expect(html).toContain("a•••@example.com");
    expect(html).toContain('aria-label="Withdraw from your NGN wallet"');
    expect(html).not.toContain('aria-label="Withdraw from your USD wallet"');
    expect(html).toContain("Bonuses, spin rewards and refunds can only be spent");
  });

  test("a reward whose email bounced says so and can be sent again", async () => {
    const bounced = { object: "wallet_payout", id: "p1", mode: "live", status: "paid", amount: 2_000_000, currency: "NGN", account: { kind: "tremendous", name: "Tremendous", detail: "a•••@example.com" }, failure_reason: null, delivery_status: "FAILED", delivery_label: "Email not delivered", can_resend: true, created_at: "2026-12-16T09:00:00.000Z", completed_at: "2026-12-16T09:01:00.000Z" };
    const fetch = api({ "/v1/store/account": customer, "/v1/store/wallet/withdrawals": summary(), "/v1/store/wallet/withdrawals/accounts": { object: "list", data: [account] }, "/v1/store/wallet/withdrawals/payouts": { object: "list", data: [bounced] }, "/v1/store/wallet/withdrawals/payouts/p1/resend": { ...bounced, delivery_status: "PENDING", can_resend: false } });
    const html = renderToStaticMarkup(await WithdrawPage());
    expect(html).toContain("Email not delivered");
    expect(html).toContain("Send the email again");
    await resendWithdrawal(form({ id: "p1" }));
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/v1/store/wallet/withdrawals/payouts/p1/resend"))).toBe(true);
    expect(revalidatePath).toHaveBeenCalledWith("/account/wallet/withdraw");
  });

  test("without the identity check: it says so and offers no Tremendous yet", async () => {
    api({ "/v1/store/account": customer, "/v1/store/wallet/withdrawals": summary("customer_verification_required"), "/v1/store/wallet/withdrawals/accounts": { object: "list", data: [] }, "/v1/store/wallet/withdrawals/payouts": { object: "list", data: [] } });
    const html = renderToStaticMarkup(await WithdrawPage());
    expect(html).toContain('href="/account/verification"');
    expect(html).not.toContain("Get paid through Tremendous");
  });
});

describe("withdrawing", () => {
  test("sends the amount in minor units with the currency and account, and says what happens next", async () => {
    const fetch = api({ "/v1/store/wallet/withdrawals/payouts": { object: "wallet_payout", id: "p1", status: "processing", amount: 2_000_000, currency: "NGN" } });
    const state = await withdraw({}, form({ amount: "20,000", currency: "NGN", account_id: "a1" }));
    expect(state.notice).toContain("on its way");
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ amount: 2_000_000, currency: "NGN", account_id: "a1" });
  });

  test("an empty amount is refused before asking; the API's refusal is shown", async () => {
    expect((await withdraw({}, form({ amount: "", currency: "NGN", account_id: "a1" }))).field).toBe("amount");
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: { type: "invalid_request_error", code: "insufficient_funds", message: "You can withdraw up to ₦30,000.00 now.", param: "amount" } }, 402)));
    const state = await withdraw({}, form({ amount: "50,000", currency: "NGN", account_id: "a1" }));
    expect([state.error, state.field]).toEqual(["You can withdraw up to ₦30,000.00 now.", "amount"]);
  });

  test("adding Tremendous says when withdrawals can start", async () => {
    api({ "/v1/store/wallet/withdrawals/accounts/tremendous": { ...account, ready: false, payouts_available_from: "2026-12-17T10:00:00.000Z" } });
    expect((await addTremendous()).notice).toContain("withdrawals to it start");
  });
});
