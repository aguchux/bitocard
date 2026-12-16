"use client";

import { useActionState } from "react";
import { ArrowUpRight, Gift } from "lucide-react";
import { formatCurrency } from "@bitocard/api-client/money";
import type { StoreWithdrawableWallet } from "@bitocard/api-client/storefront";
import { FormMessage, Submit, TextField } from "@/components/store/account-forms";
import type { FormState } from "@/lib/account-actions";
import { addTremendous, withdraw } from "@/lib/withdrawals";

/** Adds Tremendous payouts to the customer's own confirmed email: one press, nothing to type. */
export function AddTremendousForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(addTremendous, {});
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      {state.notice ? null : (
        <Submit pending={pending}>
          <Gift className="size-4" aria-hidden="true" /> Get paid through Tremendous
        </Submit>
      )}
    </form>
  );
}

/** Withdraws from one wallet: the amount, at most what can go now; the transaction PIN is asked by the API. */
export function WithdrawForm({ wallet, accountId }: { wallet: StoreWithdrawableWallet; accountId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(withdraw, {});
  const max = formatCurrency(wallet.available, wallet.currency);
  return (
    <form action={action} className="space-y-3" aria-label={`Withdraw from your ${wallet.currency} wallet`}>
      <FormMessage state={state} />
      <input type="hidden" name="currency" value={wallet.currency} />
      <input type="hidden" name="account_id" value={accountId} />
      <TextField
        label="Amount"
        name="amount"
        currency={wallet.currency}
        state={state}
        required
        hint={`Up to ${max} now${wallet.minimum ? `; at least ${formatCurrency(wallet.minimum, wallet.currency)}` : ""}.`}
      />
      <Submit pending={pending}>
        <ArrowUpRight className="size-4" aria-hidden="true" /> Withdraw
      </Submit>
    </form>
  );
}
