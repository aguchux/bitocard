"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Globe2, LockKeyhole } from "lucide-react";
import { FormMessage, Submit, TextField } from "@/components/store/account-forms";
import { NetworkMark } from "@/components/app/airtime/network-mark";
import { type GiftSendState, sendGift } from "@/lib/gift-actions";
import { money } from "@/lib/money";

export type GiftNetwork = { product_id: string; brand: string; name: string };

const quickAmounts = [500, 1_000, 2_000, 5_000];
const choice = (on: boolean) => `flex min-h-14 items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold ring-1 ${on ? "bg-brand-50 ring-2 ring-brand-500" : "bg-white ring-slate-200 hover:ring-slate-300"}`;

/**
 * Sending airtime as a gift: the network (or any network), the amount, public or private, a message; then what it
 * locks from the wallet, the terms, and Send. Every choice is sent from state as a hidden field.
 */
export function SendGiftForm({ networks, country, currency, balance, maxDays, defaultDays, initialProduct }: { networks: GiftNetwork[]; country: string; currency: string; balance: number | null; maxDays: number; defaultDays: number; initialProduct?: string }) {
  const [state, action, pending] = useActionState<GiftSendState, FormData>(sendGift, {});
  const [product, setProduct] = useState(initialProduct && networks.some(item => item.product_id === initialProduct) ? initialProduct : "");
  const [amount, setAmount] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [edited, setEdited] = useState(0);
  // A preview is for what was asked: any change asks for the price again.
  const preview = state.estimate && edited === 0 ? state.estimate : null;
  const changed = () => setEdited(value => value + 1);

  return (
    <form action={formData => { setEdited(0); return action(formData); }} className="grid gap-5">
      <input type="hidden" name="product_id" value={product} />
      <input type="hidden" name="country" value={country} />
      <input type="hidden" name="visibility" value={visibility} />
      {preview ? <input type="hidden" name="expected" value={preview.amount} /> : null}
      {preview ? <input type="hidden" name="terms_version" value={preview.terms_version} /> : null}

      <fieldset>
        <legend className="text-sm font-semibold">Network</legend>
        <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button type="button" aria-pressed={product === ""} onClick={() => { setProduct(""); changed(); }} className={choice(product === "")}>
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-xl bg-navy-900 text-white">
              <Globe2 className="size-4" />
            </span>
            Any network
          </button>
          {networks.map(network => (
            <button key={network.product_id} type="button" aria-pressed={product === network.product_id} onClick={() => { setProduct(network.product_id); changed(); }} className={choice(product === network.product_id)}>
              <NetworkMark network={network.brand} name={network.name} className="size-8" />
              {network.name}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">Any network: whoever claims it gets airtime on their own network.</p>
      </fieldset>

      <div>
        <TextField label="Amount" name="amount" state={state} inputMode="numeric" value={amount} onChange={event => { setAmount(event.target.value); changed(); }} required />
        <div className="mt-2 flex flex-wrap gap-2">
          {quickAmounts.map(value => (
            <button key={value} type="button" onClick={() => { setAmount(String(value)); changed(); }} className="min-h-10 rounded-full bg-slate-100 px-3 text-sm font-semibold hover:bg-slate-200">
              {money(value * 100, currency)}
            </button>
          ))}
        </div>
      </div>

      <fieldset>
        <legend className="text-sm font-semibold">Who can claim it</legend>
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          <button type="button" aria-pressed={visibility === "public"} onClick={() => { setVisibility("public"); changed(); }} className={choice(visibility === "public")}>
            <Globe2 className="size-5 shrink-0 text-brand-500" aria-hidden="true" />
            <span>
              Anyone with the link
              <span className="block text-xs font-medium text-slate-500">No account needed. Share it only with them.</span>
            </span>
          </button>
          <button type="button" aria-pressed={visibility === "private"} onClick={() => { setVisibility("private"); changed(); }} className={choice(visibility === "private")}>
            <LockKeyhole className="size-5 shrink-0 text-brand-500" aria-hidden="true" />
            <span>
              Signed-in people only
              <span className="block text-xs font-medium text-slate-500">They sign in or create an account to claim it.</span>
            </span>
          </button>
        </div>
      </fieldset>
      {visibility === "private" ? <TextField label="Only for this email (optional)" name="recipient_email" type="email" state={state} onChange={changed} /> : null}
      <TextField label="Message (optional)" name="message" state={state} maxLength={140} onChange={changed} hint="Up to 140 characters. No links or phone numbers." />
      <label className="grid gap-1 text-sm font-semibold">
        Unclaimed gifts end after
        <select name="expires_in_days" defaultValue={String(defaultDays)} onChange={changed} className="min-h-12 rounded-xl border border-slate-200 bg-white px-3 font-normal">
          {[1, 3, 7, 14, 30, 60, 90].filter(days => days <= maxDays).map(days => (
            <option key={days} value={days}>
              {days === 1 ? "1 day" : `${days} days`}
            </option>
          ))}
        </select>
      </label>

      {preview ? (
        <div className="grid gap-3 rounded-2xl bg-slate-50 p-4">
          <p className="text-sm text-slate-600">
            We set aside <strong className="text-navy-900">{money(preview.amount, preview.currency)}</strong> from your wallet now. Once it is claimed you pay only its price, and anything left comes back. Unclaimed, all of it comes back when it ends.
          </p>
          {balance !== null && balance < preview.amount ? (
            <p className="text-sm text-amber-800">
              Your wallet has {money(balance, currency)}. <Link href="/account/wallet?add=1" className="font-semibold underline">Add funds</Link> first.
            </p>
          ) : null}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="terms" className="mt-1 size-4" required />
            <span>
              I accept the gift terms: a claimed gift is not refunded, even if the wrong person claimed it{visibility === "public" ? ", and anyone with the link can claim it" : ""}.
            </span>
          </label>
        </div>
      ) : null}
      <FormMessage state={edited ? {} : state} />
      <Submit pending={pending}>{preview ? `Send gift for ${money(preview.amount, preview.currency)}` : "See the price"}</Submit>
    </form>
  );
}
