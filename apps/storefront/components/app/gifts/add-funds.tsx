"use client";

import { useActionState } from "react";
import { TriangleAlert } from "lucide-react";
import { Submit } from "@/components/store/account-forms";
import { type GiftFundsState, addGiftFunds } from "@/lib/gift-actions";
import { money } from "@/lib/money";

/**
 * A gift whose price went past what it locked (a gift card's rate rose): nobody can claim it until its sender adds the
 * difference, worked out again when they ask, then added exactly.
 */
export function AddGiftFunds({ id, needs, currency }: { id: string; needs: number; currency: string }) {
  const [state, action, pending] = useActionState<GiftFundsState, FormData>(addGiftFunds, {});
  const needed = state.needed ?? null;
  return (
    <form action={action} className="grid gap-3 rounded-2xl bg-amber-50 p-4 text-amber-950">
      <input type="hidden" name="id" value={id} />
      {needed ? <input type="hidden" name="expected" value={needed.amount} /> : null}
      <p className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <span>
          Its price has gone up since you sent it, so it cannot be claimed yet. Add <strong>{money(needed?.amount ?? needs, needed?.currency ?? currency)}</strong> from your wallet, or cancel it.
        </span>
      </p>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      <Submit pending={pending}>{needed ? `Add ${money(needed.amount, needed.currency)}` : "Check the amount"}</Submit>
    </form>
  );
}
