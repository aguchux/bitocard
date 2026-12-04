"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Gift, Globe2, LockKeyhole } from "lucide-react";
import { FormMessage, Submit, TextField } from "@/components/store/account-forms";
import { Sheet } from "@/components/store/sheet";
import { NetworkMark } from "@/components/app/airtime/network-mark";
import { BannerField } from "./banner-field";
import { type GiftSendState, sendGift } from "@/lib/gift-actions";
import type { GiftKind } from "@/lib/gifts";
import { money } from "@/lib/money";

export type GiftNetwork = { product_id: string; brand: string; name: string };
/** A data plan: one network's, one value. */
export type GiftPlan = { product_id: string; brand: string; network: string; name: string; value: number; currency: string };
/** The gift card being sent: its values (fixed) or the range it takes, in its own currency. */
export type GiftCardChoice = { product_id: string; name: string; currency: string; values: number[] | null; range: { min: number; max: number } | null };

const quickAmounts = [500, 1_000, 2_000, 5_000];
const choice = (on: boolean) => `flex min-h-14 items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold ring-1 ${on ? "bg-brand-50 ring-2 ring-brand-500" : "bg-white ring-slate-200 hover:ring-slate-300"}`;

/**
 * Sending a gift: airtime (a network, or any network, and the amount), data (the network, then its plan) or a gift card
 * (its value); public or private, a message; then what it locks from the wallet, the terms, and Send. Every choice is
 * sent from state as a hidden field.
 */
export function SendGiftForm({
  kind = "airtime",
  networks = [],
  plans = [],
  card = null,
  country,
  currency,
  balance,
  maxDays,
  defaultDays,
  initialProduct,
}: {
  kind?: GiftKind;
  networks?: GiftNetwork[];
  plans?: GiftPlan[];
  card?: GiftCardChoice | null;
  country: string;
  currency: string;
  balance: number | null;
  maxDays: number;
  defaultDays: number;
  initialProduct?: string;
}) {
  const [state, action, pending] = useActionState<GiftSendState, FormData>(sendGift, {});
  const known = (id?: string) => (kind === "data" ? plans : networks).some(item => item.product_id === id);
  const [product, setProduct] = useState(kind === "gift_card" ? (card?.product_id ?? "") : initialProduct && known(initialProduct) ? initialProduct : "");
  const planNetworks = [...new Map(plans.map(plan => [plan.brand, plan.network])).entries()];
  const [network, setNetwork] = useState(plans.find(plan => plan.product_id === product)?.brand ?? planNetworks[0]?.[0] ?? "");
  const [amount, setAmount] = useState(kind === "gift_card" && card?.values?.length ? String(card.values[0]! / 100) : "");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  // Every field the price depends on is held here: React resets a form's own fields after its action, and a claims
  // count reset to 1 under a giveaway's preview sent a price for many with a claim for one (`price_changed`).
  const [claimsText, setClaimsText] = useState("1");
  const claims = Math.max(1, Math.floor(Number(claimsText) || 1));
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [from, setFrom] = useState("");
  const [days, setDays] = useState(String(defaultDays));
  const [edited, setEdited] = useState(0);
  // A preview is for what was asked: any change asks for the price again.
  const preview = state.estimate && edited === 0 ? state.estimate : null;
  const changed = () => setEdited(value => value + 1);
  const what = kind === "gift_card" ? "the gift card" : kind === "data" ? "the data" : "the airtime";

  return (
    <form action={formData => { setEdited(0); return action(formData); }} className="grid gap-5">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="product_id" value={product} />
      <input type="hidden" name="country" value={country} />
      <input type="hidden" name="visibility" value={visibility} />
      {preview ? <input type="hidden" name="expected" value={preview.amount} /> : null}
      {preview ? <input type="hidden" name="terms_version" value={preview.terms_version} /> : null}

      {kind === "airtime" ? (
        <fieldset>
          <legend className="text-sm font-semibold">Network</legend>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <button type="button" aria-pressed={product === ""} onClick={() => { setProduct(""); changed(); }} className={choice(product === "")}>
              <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-xl bg-navy-900 text-white">
                <Globe2 className="size-4" />
              </span>
              Any network
            </button>
            {networks.map(item => (
              <button key={item.product_id} type="button" aria-pressed={product === item.product_id} onClick={() => { setProduct(item.product_id); changed(); }} className={choice(product === item.product_id)}>
                <NetworkMark network={item.brand} name={item.name} className="size-8" />
                {item.name}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Any network: whoever claims it gets airtime on their own network.</p>
        </fieldset>
      ) : null}

      {kind === "data" ? (
        <>
          <fieldset>
            <legend className="text-sm font-semibold">Network</legend>
            <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {planNetworks.map(([brand, name]) => (
                <button key={brand} type="button" aria-pressed={network === brand} onClick={() => { setNetwork(brand); setProduct(""); changed(); }} className={choice(network === brand)}>
                  <NetworkMark network={brand} name={name} className="size-8" />
                  {name}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">Data plans belong to one network: only a number on it can claim the gift.</p>
          </fieldset>
          <label className="grid gap-1 text-sm font-semibold">
            Data plan
            <select value={product} onChange={event => { setProduct(event.target.value); changed(); }} required className="min-h-12 rounded-xl border border-slate-200 bg-white px-3 font-normal">
              <option value="">Choose a plan</option>
              {plans.filter(plan => plan.brand === network).map(plan => (
                <option key={plan.product_id} value={plan.product_id}>
                  {plan.name} · {money(plan.value, plan.currency)}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : null}

      {kind === "gift_card" && card ? (
        <div className="grid gap-2">
          <p className="text-sm font-semibold">{card.name}</p>
          {card.values ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Value">
              {card.values.map(value => (
                <button key={value} type="button" aria-pressed={amount === String(value / 100)} onClick={() => { setAmount(String(value / 100)); changed(); }} className={`min-h-10 rounded-full px-4 text-sm font-semibold ${amount === String(value / 100) ? "bg-navy-900 text-white" : "bg-slate-100 hover:bg-slate-200"}`}>
                  {money(value, card.currency)}
                </button>
              ))}
              <input type="hidden" name="amount" value={amount} />
            </div>
          ) : (
            <TextField
              label={`Value (${card.currency})`}
              name="amount"
              state={state}
              inputMode="decimal"
              value={amount}
              onChange={event => { setAmount(event.target.value); changed(); }}
              hint={card.range ? `From ${money(card.range.min, card.currency)} to ${money(card.range.max, card.currency)}.` : undefined}
              required
            />
          )}
          <p className="text-xs text-slate-500">Gift cards are priced by a rate that moves: a little more is set aside, and anything not used comes back.</p>
        </div>
      ) : null}

      {kind === "airtime" ? (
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
      ) : null}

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
      <TextField
        label="How many people can claim it"
        name="claims"
        type="number"
        inputMode="numeric"
        min={1}
        max={10000}
        value={claimsText}
        state={state}
        onChange={event => { setClaimsText(event.target.value); changed(); }}
        hint="1 for one person. More makes it a giveaway: one link, and each number or account claims once."
      />
      {visibility === "private" && claims === 1 ? <TextField label="Only for this email (optional)" name="recipient_email" type="email" state={state} value={email} onChange={event => { setEmail(event.target.value); changed(); }} /> : null}
      <TextField
        label="From (optional)"
        name="from_name"
        state={state}
        maxLength={40}
        value={from}
        onChange={event => { setFrom(event.target.value); changed(); }}
        autoComplete="organization"
        placeholder="Your name or your brand"
        hint="Shown large on the gift's card in place of your name. Leave it empty to use your own first name and initial."
      />
      <TextField label="Message (optional)" name="message" state={state} maxLength={140} value={message} onChange={event => { setMessage(event.target.value); changed(); }} hint="Up to 140 characters. No links or phone numbers." />
      <BannerField />
      <label className="grid gap-1 text-sm font-semibold">
        Unclaimed gifts end after
        <select name="expires_in_days" value={days} onChange={event => { setDays(event.target.value); changed(); }} className="min-h-12 rounded-xl border border-slate-200 bg-white px-3 font-normal">
          {[1, 3, 7, 14, 30, 60, 90].filter(days => days <= maxDays).map(days => (
            <option key={days} value={days}>
              {days === 1 ? "1 day" : `${days} days`}
            </option>
          ))}
        </select>
      </label>

      <FormMessage state={edited ? {} : state} />
      <Submit pending={pending}>{`See the price of ${what}`}</Submit>

      {/* The price, once asked for: confirmed and sent from a sheet over the form, which stays as it was. */}
      <Sheet open={Boolean(preview)} onClose={() => preview && changed()} title={claims > 1 ? "Confirm your giveaway" : "Confirm your gift"} icon={<Gift className="size-6" aria-hidden="true" />}>
        {preview ? (
          <div className="grid gap-4">
            <p className="font-display text-3xl font-extrabold text-navy-900">{money(preview.amount, preview.currency)}</p>
            <p className="text-sm text-slate-600">
              {preview.claims && preview.claims > 1 && preview.per_claim ? (
                <>
                  We set aside <strong className="text-navy-900">{money(preview.amount, preview.currency)}</strong> from your wallet now: up to {money(preview.per_claim, preview.currency)} for each of {preview.claims} people. Each claim pays only its price. Whatever is not claimed comes back when it ends.
                </>
              ) : (
                <>
                  We set aside <strong className="text-navy-900">{money(preview.amount, preview.currency)}</strong> from your wallet now{kind === "gift_card" ? ", the most it can cost" : ""}. Once it is claimed you pay only its price, and anything left comes back. Unclaimed, all of it comes back when it ends.
                </>
              )}
            </p>
            {balance !== null && balance < preview.amount ? (
              <p className="text-sm text-amber-800">
                Your wallet has {money(balance, currency)}. <Link href="/account/wallet?add=1" className="font-semibold underline">Add funds</Link> first.
              </p>
            ) : null}
            <label className="flex items-start gap-2 rounded-2xl bg-slate-50 p-4 text-sm">
              <input type="checkbox" name="terms" className="mt-1 size-4" required />
              <span>
                I accept the gift terms: a claimed gift is not refunded, even if the wrong person claimed it{visibility === "public" ? ", and anyone with the link can claim it" : ""}.
              </span>
            </label>
            <div className="grid gap-2 sm:flex sm:flex-wrap sm:gap-3">
              <Submit pending={pending} className="w-full sm:w-auto">{`Send ${claims > 1 ? "giveaway" : "gift"} for ${money(preview.amount, preview.currency)}`}</Submit>
              <button type="button" onClick={changed} className="inline-flex min-h-12 items-center justify-center rounded-xl px-4 font-semibold text-slate-600 hover:text-navy-900">
                Change
              </button>
            </div>
          </div>
        ) : null}
      </Sheet>
    </form>
  );
}
