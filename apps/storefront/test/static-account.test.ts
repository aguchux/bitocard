// Nigeria and Ghana: a local wallet is funded only by transfer to the customer's own account number. Add funds shows the
// bank card to transfer to, or the form that opens it (BVN or Ghanaian phone, and the date of birth); never a gateway.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { StoreWallet } from "@bitocard/api-client/storefront";
import { setRequest } from "./request";

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { AddFunds, adultBirthDateMax } = await import("@/components/app/wallet-forms");
const { openBankAccount } = await import("@/lib/wallet");

const wallet = (over: Partial<StoreWallet>) =>
  ({
    mode: "live",
    currency: "NGN",
    balance: 0,
    enabled: true,
    top_up_methods: [],
    reserved_accounts: [],
    reserved_accounts_available: true,
    reserved_account_needs_bvn: true,
    static_account_only: true,
    reserved_account_needs_birth_date: true,
    reserved_account_needs_phone: false,
    wallets: [{ currency: "NGN", primary: true, balance: 0, removable: false }],
    ...over,
  }) as unknown as StoreWallet;

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("static-account funding", () => {
  test("no account yet: the BVN and date of birth open one, and no gateway or payment button is offered", () => {
    const html = renderToStaticMarkup(createElement(AddFunds, { wallet: wallet({}) }));
    expect(html).toContain("Get your own account number");
    expect(html).toContain('name="bvn"');
    expect(html).toContain('name="date_of_birth"');
    expect(html).toContain(`max="${adultBirthDateMax()}"`);
    expect(html).not.toContain("Continue to payment");
    expect(html).not.toContain('name="method"');
  });

  test("Ghana: a Ghanaian phone instead of a BVN", () => {
    const html = renderToStaticMarkup(createElement(AddFunds, { wallet: wallet({ currency: "GHS", reserved_account_needs_bvn: false, reserved_account_needs_phone: true }) }));
    expect(html).not.toContain('name="bvn"');
    expect(html).toContain("Ghanaian phone number");
  });

  test("with an account: the bank card to transfer to, with its number to copy and its name", () => {
    const html = renderToStaticMarkup(
      createElement(AddFunds, { wallet: wallet({ reserved_accounts: [{ object: "reserved_account", id: "a1", currency: "NGN", bank_name: "Wema Bank", account_number: "7812345678", account_name: "Chi Okafor FLW" }] }) }),
    );
    expect(html).toContain("Transfer to your account");
    expect(html).toContain("7812345678");
    expect(html).toContain("Chi Okafor FLW");
    expect(html).toContain("Copy account number");
    expect(html).not.toContain('name="bvn"');
  });

  test("the date of birth goes to the API with the BVN and phone", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ object: "list", data: [] })));
    vi.stubGlobal("fetch", fetch);
    const data = new FormData();
    data.set("bvn", "22222222222");
    data.set("date_of_birth", "1990-04-21");
    expect((await openBankAccount({}, data)).notice).toMatch(/account number is ready/);
    expect(JSON.parse(String((fetch.mock.calls as unknown as Array<[string, RequestInit]>)[0][1].body))).toEqual({ bvn: "22222222222", date_of_birth: "1990-04-21" });
  });
  test("Nigeria through Paystack: the bank and number of an account linked to the BVN go with it", async () => {
    const html = renderToStaticMarkup(createElement(AddFunds, { wallet: wallet({ reserved_account_needs_bank_account: true }) }));
    expect(html).toContain('name="bank_code"');
    expect(html).toContain('name="account_number"');
    const fetch = vi.fn(async () => new Response(JSON.stringify({ object: "list", data: [] })));
    vi.stubGlobal("fetch", fetch);
    const data = new FormData();
    data.set("bvn", "22222222222");
    data.set("date_of_birth", "1990-04-21");
    data.set("bank_code", "058");
    data.set("account_number", "0123456789");
    await openBankAccount({}, data);
    expect(JSON.parse(String((fetch.mock.calls as unknown as Array<[string, RequestInit]>)[0][1].body))).toEqual({ bvn: "22222222222", date_of_birth: "1990-04-21", bank_code: "058", account_number: "0123456789" });
  });

  test("while Paystack checks the details the form waits, and a refusal says why above it", async () => {
    const checking = renderToStaticMarkup(createElement(AddFunds, { wallet: wallet({ reserved_account_needs_bank_account: true, reserved_account_validation: { status: "checking" } }) }));
    expect(checking).toContain("Paystack is checking your details");
    expect(checking).not.toContain('name="bvn"');
    const failed = renderToStaticMarkup(createElement(AddFunds, { wallet: wallet({ reserved_account_needs_bank_account: true, reserved_account_validation: { status: "failed", reason: "Account number or BVN is incorrect." } }) }));
    expect(failed).toContain("Account number or BVN is incorrect.");
    expect(failed).toContain('name="bvn"');
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { type: "conflict_error", code: "reserved_account_validating", message: "Paystack is checking the BVN and bank account." } }), { status: 409 })));
    const state = await openBankAccount({}, new FormData());
    expect([state.notice, state.error]).toEqual(["Paystack is checking the BVN and bank account.", undefined]);
  });
});

describe("Nigeria with Paystack beside the account number", () => {
  const paystack = { object: "payment_method", id: "paystack", label: "Paystack", description: "Cards, bank transfer, USSD", networks: [] };
  const nigeria = (over: Partial<StoreWallet>) => wallet({ static_account_only: false, static_account_funding: true, top_up_methods: [paystack], ...over } as Partial<StoreWallet>);

  test("the account number's form comes first in Add funds, then Paystack beneath it", () => {
    const html = renderToStaticMarkup(createElement(AddFunds, { wallet: nigeria({}) }));
    expect(html).toContain('name="bvn"');
    expect(html).toContain("Or pay now with Paystack");
    expect(html).toContain("Continue to payment");
    expect(html.indexOf('name="bvn"')).toBeLessThan(html.indexOf("Continue to payment"));
    expect(html).not.toContain("Get a free account number");
  });

  test("with an account: its number first, then Paystack", () => {
    const html = renderToStaticMarkup(
      createElement(AddFunds, { wallet: nigeria({ reserved_accounts: [{ object: "reserved_account", id: "a1", currency: "NGN", bank_name: "Paystack-Titan", account_number: "9641009495", account_name: "GOLOJAN/ADA OBI" }] } as Partial<StoreWallet>) }),
    );
    expect(html.indexOf("9641009495")).toBeLessThan(html.indexOf("Continue to payment"));
    expect(html).toContain("Copy account number");
  });
});
