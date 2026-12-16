import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminProviders } from "@bitocard/admin-ui/shell";
import { payoutAccountLabel } from "@bitocard/api-client/reseller";
import BankAccountsPage from "@/app/(console)/wallet/bank-accounts/page";

type Account = { id: string; kind: string; bank_name: string; account_number_last4: string; account_name: string; payouts_available_from: string; created_at: string };
let accounts: Account[];
let added: number;

vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/reseller", () => ({
  useReseller: () => ({ membership: { role: "owner", reseller: { country: "NG", status: "active" } }, mode: "live" }),
  can: () => true,
}));

beforeEach(() => {
  accounts = [];
  added = 0;
  vi.stubEnv("NEXT_PUBLIC_API_URL", "http://api.test");
  vi.stubGlobal("fetch", vi.fn(async (request: Request) => {
    switch (new URL(request.url).pathname) {
      case "/v1/bank-accounts":
        return Response.json({ object: "list", data: accounts });
      case "/v1/tremendous-accounts": {
        added += 1;
        const account = { id: "t1", kind: "tremendous", bank_name: "Tremendous", account_number_last4: "a•••@example.com", account_name: "Ada Okafor", payouts_available_from: "2026-12-17T10:00:00.000Z", created_at: "2026-12-16T10:00:00.000Z" };
        accounts = [account];
        return Response.json(account, { status: 201 });
      }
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

it("labels Tremendous accounts by their masked email and others by the last four digits", () => {
  expect(payoutAccountLabel({ kind: "tremendous", bank_name: "Tremendous", account_number_last4: "a•••@example.com" })).toBe("Tremendous · a•••@example.com");
  expect(payoutAccountLabel({ kind: "bank", bank_name: "Access Bank", account_number_last4: "4821" })).toBe("Access Bank ····4821");
});

it("adds Tremendous payouts for the owner in one step and lists them", async () => {
  render(
    <AdminProviders>
      <BankAccountsPage />
    </AdminProviders>,
  );
  const open = await screen.findByRole("button", { name: "Add Tremendous" });
  await waitFor(() => expect((open as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(open);
  expect(screen.getByText(/the one you sign in with/)).toBeTruthy();
  const buttons = screen.getAllByRole("button", { name: "Add Tremendous", hidden: true });
  fireEvent.click(buttons[buttons.length - 1]);
  expect(await screen.findByText(/Withdrawals will be emailed to a•••@example.com/)).toBeTruthy();
  expect(added).toBe(1);
  expect(await screen.findAllByText("Tremendous · a•••@example.com")).not.toHaveLength(0);
});
