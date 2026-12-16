"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { StoreList, StoreWithdrawal, StoreWithdrawalAccount, StoreWithdrawals } from "@bitocard/api-client/storefront";
import { parseMoney } from "@bitocard/api-client/storefront";
import type { FormState } from "@/lib/account-actions";
import { customerApi } from "@/lib/customer";

const page = "/account/wallet/withdraw";
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** What each wallet can withdraw now, the hold, and why the customer cannot withdraw yet (null when it cannot be read). */
export async function withdrawals(): Promise<StoreWithdrawals | null> {
  const result = await customerApi<StoreWithdrawals>("GET", "/v1/store/wallet/withdrawals");
  return result.ok ? result.data : null;
}

export async function withdrawalAccounts(): Promise<StoreWithdrawalAccount[]> {
  const result = await customerApi<StoreList<StoreWithdrawalAccount>>("GET", "/v1/store/wallet/withdrawals/accounts");
  return result.ok ? result.data.data : [];
}

export async function myWithdrawals(): Promise<StoreWithdrawal[]> {
  const result = await customerApi<StoreList<StoreWithdrawal>>("GET", "/v1/store/wallet/withdrawals/payouts");
  return result.ok ? result.data.data : [];
}

/** Tremendous payouts to the customer's own confirmed email (nothing to type). */
export async function addTremendous(): Promise<FormState> {
  const result = await customerApi<StoreWithdrawalAccount>("POST", "/v1/store/wallet/withdrawals/accounts/tremendous", {});
  if (!result.ok) {
    if (result.status === 401) redirect(`/signin?next=${encodeURIComponent(page)}`);
    return { error: result.message };
  }
  revalidatePath(page);
  return { notice: result.data.ready ? "Tremendous added. You can withdraw to it now." : `Tremendous added. For your security, withdrawals to it start ${new Date(result.data.payouts_available_from).toUTCString().replace(":00 GMT", " UTC")}.` };
}

export async function removeWithdrawalAccount(form: FormData) {
  await customerApi("DELETE", `/v1/store/wallet/withdrawals/accounts/${encodeURIComponent(text(form, "id"))}`);
  revalidatePath(page);
}

/** Withdraws an amount from one wallet to the Tremendous account; the API asks for the transaction PIN. */
export async function withdraw(_state: FormState, form: FormData): Promise<FormState> {
  const currency = text(form, "currency");
  const amount = parseMoney(text(form, "amount"), currency || "USD");
  if (amount === null || amount < 1) return { error: "Enter the amount to withdraw.", field: "amount" };
  const result = await customerApi<StoreWithdrawal>("POST", "/v1/store/wallet/withdrawals/payouts", { amount, currency, account_id: text(form, "account_id") });
  if (!result.ok) {
    if (result.status === 401) redirect(`/signin?next=${encodeURIComponent(page)}`);
    return { error: result.message, field: result.param === "amount" ? "amount" : undefined };
  }
  revalidatePath("/account", "layout");
  if (result.data.status === "failed") return { error: result.data.failure_reason ?? "The withdrawal did not go through. The money is back in your wallet." };
  return {
    notice:
      result.data.status === "paid"
        ? "Sent. Check your email for the Tremendous reward and choose how to take it: a Visa card, a gift card or another option."
        : "Your withdrawal is on its way. We will tell you as soon as Tremendous sends the reward.",
  };
}

/** The reward's email bounced: Tremendous sends it again to the same address. */
export async function resendWithdrawal(form: FormData) {
  await customerApi("POST", `/v1/store/wallet/withdrawals/payouts/${encodeURIComponent(text(form, "id"))}/resend`, {});
  revalidatePath(page);
}

/** Sandbox stores only: settle a withdrawal as paid or failed. */
export async function simulateWithdrawal(form: FormData) {
  await customerApi("POST", `/v1/store/wallet/withdrawals/payouts/${encodeURIComponent(text(form, "id"))}/simulate`, { outcome: text(form, "outcome") === "failed" ? "failed" : "paid" });
  revalidatePath(page);
}
