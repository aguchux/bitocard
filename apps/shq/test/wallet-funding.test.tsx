import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminProviders } from "@bitocard/admin-ui/shell";
import ReservedAccountsPage from "@/app/(console)/wallet/reserved-accounts/page";
import TopUpsPage from "@/app/(console)/wallet/top-ups/page";

let currency: string | null;
let hasAccount: boolean;
let submitted: unknown;
let staticOnly: boolean;
let mode: "test" | "live";
let country: string;
let opened: unknown;
let bvnRequired: boolean;
let bankAccount: boolean;
let validation: unknown;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(currency ? { currency } : {}),
}));
vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/reseller", () => ({
  useReseller: () => ({ membership: { role: "owner", reseller: { country, status: "active" } }, mode }),
  can: () => true,
}));

beforeEach(() => {
  currency = null;
  hasAccount = false;
  submitted = undefined;
  staticOnly = false;
  mode = "test";
  country = "NG";
  opened = undefined;
  bvnRequired = true;
  bankAccount = false;
  validation = null;
  vi.stubEnv("NEXT_PUBLIC_API_URL", "http://api.test");
  vi.stubGlobal("fetch", vi.fn(async (request: Request) => {
    switch (new URL(request.url).pathname) {
      case "/v1/wallet":
        return Response.json({ currency: country === "GH" ? "GHS" : "NGN", static_account_only: staticOnly, wallets: [{ currency: country === "GH" ? "GHS" : "NGN", primary: true, available: 0 }, { currency: "USD", primary: false, available: 0 }] });
      case "/v1/countries/NG":
        return Response.json({ reserved_accounts: true });
      case "/v1/account/bvn":
        return Response.json({ object: "bvn_check", bank_account: bankAccount, required: bvnRequired, verified: false, verified_at: null, status: "not_started", url: null, reason: null, started_at: null });
      case "/v1/countries/GH":
        return Response.json({ reserved_accounts: false });
      case "/v1/wallet/reserved-accounts/banks":
        return Response.json({ object: "list", data: [{ code: "058", name: "Guaranty Trust Bank" }] });
      case "/v1/wallet/reserved-accounts":
        if (request.method === "POST") {
          hasAccount = true;
          opened = await request.json().catch(() => null);
        }
        return Response.json({ data: hasAccount ? [{ id: "dva", bank_name: "Test Bank", account_number: "1000000000", account_name: "Demo Store", currency: "NGN" }] : [], validation });
      case "/v1/wallet/payment-methods":
        return Response.json({ data: [
          { id: "stripe", label: "Card", description: "Visa and Mastercard" },
          { id: "paystack", label: "Card, bank or USSD", description: "Card and bank transfers" },
          { id: "paypal", label: "PayPal", description: "PayPal balance or a card" },
        ] });
      case "/v1/wallet/top-ups":
        if (request.method === "POST") {
          submitted = await request.json();
          return Response.json({ id: "top-up", currency: "NGN", amount: 500000, status: "pending" });
        }
        return Response.json({ data: [], has_more: false });
      default:
        return Response.json({}, { status: 404 });
    }
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const page = () => render(<AdminProviders><TopUpsPage /></AdminProviders>);

it("shows branded gateways and sends the chosen gateway with the top-up", async () => {
  page();
  expect(await screen.findByRole("radio", { name: /Stripe/ })).toBeTruthy();
  expect(document.querySelector('img[src="/payment-gateways/paystack.svg"]')).toBeTruthy();
  expect(document.querySelector('img[src="/payment-gateways/paypal.svg"]')).toBeTruthy();
  expect(screen.getByRole("radio", { name: /PayPal/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: /Paystack/ }));
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5000" } });
  fireEvent.click(screen.getByRole("button", { name: "Create test top-up" }));
  expect(await screen.findByText("Sandbox top-up created")).toBeTruthy();
  expect(submitted).toMatchObject({ amount: 500000, method: "paystack" });
  expect((await screen.findByRole("link", { name: "Get a virtual account" })).getAttribute("href")).toBe("/wallet/reserved-accounts");
});

it("opens existing accounts from the country wallet funding page", async () => {
  hasAccount = true;
  page();
  expect((await screen.findByRole("link", { name: "View virtual account" })).getAttribute("href")).toBe("/wallet/reserved-accounts");
});

it("keeps virtual accounts off the USD funding page", async () => {
  currency = "USD";
  hasAccount = true;
  page();
  expect(await screen.findByRole("radio", { name: /Paystack/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /virtual account/i })).toBeNull();
});

it("requests a virtual account and displays the new bank account number", async () => {
  render(<AdminProviders><ReservedAccountsPage /></AdminProviders>);
  fireEvent.click(await screen.findByRole("button", { name: "Get my account number" }));
  expect(await screen.findByText("1000000000")).toBeTruthy();
});

it("Nigeria and Ghana: the country wallet offers no payment page, only the account number", async () => {
  staticOnly = true;
  page();
  expect(await screen.findByText(/funded only by bank transfer to your own account number/)).toBeTruthy();
  expect(screen.queryByRole("radio")).toBeNull();
  expect((await screen.findByRole("link", { name: "Get a virtual account" })).getAttribute("href")).toBe("/wallet/reserved-accounts");
});

it("Ghana live: the owner's date of birth opens the account, with no switch per reseller", async () => {
  staticOnly = true;
  mode = "live";
  country = "GH";
  render(<AdminProviders><ReservedAccountsPage /></AdminProviders>);
  const button = await screen.findByRole("button", { name: "Get my account number" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Owner's date of birth"), { target: { value: "1985-07-14" } });
  fireEvent.change(screen.getByLabelText("Ghanaian phone number"), { target: { value: "+233241234567" } });
  fireEvent.click(button);
  expect(await screen.findByText("1000000000")).toBeTruthy();
  expect(opened).toEqual({ phone: "+233241234567", date_of_birth: "1985-07-14" });
  expect(screen.queryByText(/Prefer to pay by card/)).toBeNull();
});

it("Nigeria live with Paystack first: the owner types the BVN and date of birth, with no BVN check; with Flutterwave first the check comes first", async () => {
  staticOnly = true;
  mode = "live";
  bvnRequired = false;
  const { unmount } = render(<AdminProviders><ReservedAccountsPage /></AdminProviders>);
  const button = (await screen.findByRole("button", { name: "Get my account number" })) as HTMLButtonElement;
  expect(screen.queryByRole("button", { name: "Check my BVN" })).toBeNull();
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Business owner's BVN"), { target: { value: "2222 2222 222" } });
  fireEvent.change(screen.getByLabelText("Owner's date of birth"), { target: { value: "1985-07-14" } });
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  expect(await screen.findByText("1000000000")).toBeTruthy();
  expect(opened).toEqual({ date_of_birth: "1985-07-14", bvn: "22222222222" });
  unmount();
  hasAccount = false;
  bvnRequired = true;
  render(<AdminProviders><ReservedAccountsPage /></AdminProviders>);
  expect(await screen.findByRole("button", { name: "Check my BVN" })).toBeTruthy();
  expect(screen.queryByLabelText("Business owner's BVN")).toBeNull();
});

it("Nigeria live through Paystack: the bank account linked to the BVN goes with the request; while Paystack checks it says so, and a refusal says why", async () => {
  staticOnly = true;
  mode = "live";
  bvnRequired = false;
  bankAccount = true;
  const { unmount } = render(<AdminProviders><ReservedAccountsPage /></AdminProviders>);
  const button = (await screen.findByRole("button", { name: "Get my account number" })) as HTMLButtonElement;
  fireEvent.change(screen.getByLabelText("Business owner's BVN"), { target: { value: "22222222222" } });
  fireEvent.change(screen.getByLabelText("Owner's date of birth"), { target: { value: "1985-07-14" } });
  expect(button.disabled).toBe(true);
  await screen.findByRole("option", { name: "Guaranty Trust Bank" });
  fireEvent.change(screen.getByLabelText("Bank of an account linked to the BVN"), { target: { value: "058" } });
  fireEvent.change(screen.getByLabelText("Account number"), { target: { value: "0123456789" } });
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  expect(await screen.findByText("1000000000")).toBeTruthy();
  expect(opened).toEqual({ date_of_birth: "1985-07-14", bvn: "22222222222", bank_code: "058", account_number: "0123456789" });
  unmount();
  hasAccount = false;
  validation = { status: "checking" };
  const checking = render(<AdminProviders><ReservedAccountsPage /></AdminProviders>);
  expect(await screen.findByText("Paystack is checking your details")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Get my account number" })).toBeNull();
  checking.unmount();
  validation = { status: "failed", reason: "Account number or BVN is incorrect." };
  render(<AdminProviders><ReservedAccountsPage /></AdminProviders>);
  expect(await screen.findByText("Paystack could not validate your details")).toBeTruthy();
  expect(screen.getByText(/Account number or BVN is incorrect/)).toBeTruthy();
});
