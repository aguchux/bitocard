"use client";

import { useActionState, useEffect, useState } from "react";
import { Copy, CreditCard, Eye, Snowflake, Sun, Trash2, X } from "lucide-react";
import { formatCurrency } from "@bitocard/api-client/money";
import { FormMessage, Submit, TextField } from "@/components/store/account-forms";
import type { FormState } from "@/lib/account-actions";
import { type CardFormState, cardAction, createCard, disputeCardPayment, enrolCardholder, moveCardMoney, revealCard } from "@/lib/card-actions";
import { type CardDetails, type CardPrice, cardDisputeReasons, cardIdTypes, groupNumber, usd } from "@/lib/cards";

const asForm = (state: CardFormState): FormState => ({ error: state.error, field: state.field, notice: state.notice });
const select = "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const employmentChoices = [
  { key: "employed", label: "Employed" },
  { key: "self_employed", label: "Self-employed" },
  { key: "unemployed", label: "Not working" },
  { key: "retired", label: "Retired" },
  { key: "student", label: "Student" },
] as const;

/**
 * The holder's details for the card partner: an ID, the date of birth if the profile has none, the address, and what
 * the card partner asks about their work and use of the card.
 */
export function EnrolForm({ country }: { country: string | null }) {
  const [state, action, pending] = useActionState<CardFormState, FormData>(enrolCardholder, {});
  const types = cardIdTypes(country);
  return (
    <form action={action} className="space-y-4" aria-label="Your details for the card">
      <FormMessage state={asForm(state)} />
      <label className="block space-y-1.5 text-sm font-semibold text-navy-900">
        ID document
        <select name="id_type" className={select} defaultValue={types[0]!.key}>
          {types.map(type => (
            <option key={type.key} value={type.key}>
              {type.label}
            </option>
          ))}
        </select>
      </label>
      <TextField label="ID number" name="id_number" required pattern="[A-Za-z0-9-]{5,30}" autoComplete="off" state={asForm(state)} />
      <TextField label="Date of birth" name="date_of_birth" type="date" hint="Leave empty if it is on your profile." state={asForm(state)} />
      <TextField label="Home address" name="address_line1" required minLength={3} autoComplete="street-address" state={asForm(state)} />
      <TextField label="Town or city" name="city" required minLength={2} state={asForm(state)} />
      <TextField label="State or region (optional)" name="state" state={asForm(state)} />
      <TextField label="Occupation" name="occupation" required minLength={2} maxLength={50} autoComplete="organization-title" state={asForm(state)} />
      <label className="block space-y-1.5 text-sm font-semibold text-navy-900">
        Employment
        <select name="employment_status" className={select} defaultValue="employed">
          {employmentChoices.map(choice => (
            <option key={choice.key} value={choice.key}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      <TextField label="What you will use the card for" name="account_purpose" required minLength={2} maxLength={100} hint="For example online subscriptions or shopping abroad." state={asForm(state)} />
      <TextField label="Yearly income" name="annual_income" required inputMode="numeric" pattern="[0-9]{1,12}" hint="A whole number in your own currency." state={asForm(state)} />
      <TextField label="Expected spending a month (US dollars)" name="expected_monthly_volume" required inputMode="numeric" pattern="[0-9]{1,12}" state={asForm(state)} />
      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input type="checkbox" name="consent" required className="mt-1 size-4 accent-brand-500" />
        I agree to my identity details being shared with BitoCard’s card partner to check who I am and issue my card. BitoCard does not keep them.
      </label>
      <Submit pending={pending}>Send my details</Submit>
    </form>
  );
}

function PriceLines({ price, kind }: { price: CardPrice; kind: "create" | "fund" | "unload" }) {
  const wallet = formatCurrency(price.wallet.amount, price.wallet.currency);
  return (
    <dl className="space-y-1.5 rounded-2xl bg-slate-50 p-4 text-sm">
      {kind === "create" ? (
        <div className="flex justify-between"><dt>Card fee</dt><dd>{price.fee ? usd(price.fee) : "Free"}</dd></div>
      ) : (
        <>
          <div className="flex justify-between"><dt>{kind === "fund" ? "Onto the card" : "Off the card"}</dt><dd>{usd(price.amount ?? 0)}</dd></div>
          {kind === "fund" || price.fee ? <div className="flex justify-between"><dt>Fee</dt><dd>{price.fee ? usd(price.fee) : "Free"}</dd></div> : null}
        </>
      )}
      <div className="flex justify-between font-bold"><dt>{kind === "unload" ? `Into your ${price.wallet.currency} wallet` : `From your ${price.wallet.currency} wallet`}</dt><dd>{wallet}</dd></div>
      {price.rate && price.wallet.currency !== "USD" ? <div className="flex justify-between text-slate-500"><dt>Rate</dt><dd>$1 = {price.rate} {price.wallet.currency}</dd></div> : null}
    </dl>
  );
}

/** Getting a card: the wallet (US dollars first), an optional name, the fee quoted, then Pay with the PIN. */
export function CreateCardForm({ wallets }: { wallets: string[] }) {
  const [state, action, pending] = useActionState<CardFormState, FormData>(createCard, {});
  const [key] = useState(newKey);
  const [currency, setCurrency] = useState(wallets[0] ?? "USD");
  const [label, setLabel] = useState("");
  const price = state.price && state.price.wallet.currency === currency ? state.price : null;
  return (
    <form action={action} className="space-y-4" aria-label="Get a card">
      <FormMessage state={asForm(state)} />
      <input type="hidden" name="key" value={key} />
      <label className="block space-y-1.5 text-sm font-semibold text-navy-900">
        Pay from
        <select name="currency" className={select} value={currency} onChange={event => setCurrency(event.target.value)}>
          {wallets.map(code => (
            <option key={code} value={code}>
              {code === "USD" ? "US dollar wallet" : `${code} wallet`}
            </option>
          ))}
        </select>
      </label>
      <TextField label="Name the card (optional)" name="label" maxLength={30} value={label} onChange={event => setLabel(event.target.value)} hint="For you only, for example Netflix." />
      {price ? (
        <>
          <PriceLines price={price} kind="create" />
          <input type="hidden" name="expected_amount" value={price.wallet.amount} />
          <Submit pending={pending}>
            <CreditCard className="size-4" aria-hidden="true" /> {price.fee ? `Get my card for ${formatCurrency(price.wallet.amount, price.wallet.currency)}` : "Get my card"}
          </Submit>
        </>
      ) : (
        <button type="submit" name="intent" value="price" disabled={pending} className="min-h-11 w-full rounded-full bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
          See the price
        </button>
      )}
    </form>
  );
}

/** Adding money to the card or moving it to a wallet: the wallet and amount, the price, then confirm with the PIN. */
export function MoveMoneyForm({ cardId, direction, wallets, ready, max }: { cardId: string; direction: "fund" | "unload"; wallets: string[]; ready?: Record<string, number>; max?: number }) {
  const [state, action, pending] = useActionState<CardFormState, FormData>(moveCardMoney, {});
  const [key, setKey] = useState(newKey);
  const [currency, setCurrency] = useState(wallets[0] ?? "USD");
  const [amount, setAmount] = useState("");
  const [priced, setPriced] = useState<string | null>(null);
  const [seen, setSeen] = useState(state);
  // Done: a new key and a clean form for the next one (adjusted while rendering, as a new answer arrives).
  if (state !== seen) {
    setSeen(state);
    if (state.notice) {
      setKey(newKey());
      setAmount("");
      setPriced(null);
    }
  }
  const price = state.price && priced === `${currency}:${amount}` ? state.price : null;
  return (
    <form action={action} onSubmit={() => setPriced(`${currency}:${amount}`)} className="space-y-3" aria-label={direction === "fund" ? "Add money to the card" : "Move money to a wallet"}>
      <FormMessage state={asForm(state)} />
      <input type="hidden" name="id" value={cardId} />
      <input type="hidden" name="direction" value={direction} />
      <input type="hidden" name="key" value={key} />
      <label className="block space-y-1.5 text-sm font-semibold text-navy-900">
        {direction === "fund" ? "From" : "To"}
        <select name="currency" className={select} value={currency} onChange={event => setCurrency(event.target.value)}>
          {wallets.map(code => (
            <option key={code} value={code}>
              {code === "USD" ? "US dollar wallet" : `${code} wallet`}
              {ready?.[code] !== undefined ? `: ${formatCurrency(ready[code]!, code)} can go on a card` : ""}
            </option>
          ))}
        </select>
      </label>
      <TextField
        label="Amount"
        name="amount"
        currency="USD"
        required
        value={amount}
        onValueChange={text => setAmount(text)}
        state={asForm(state)}
        hint={max !== undefined ? `The card holds ${usd(max)}.` : undefined}
      />
      {price ? (
        <>
          <PriceLines price={price} kind={direction} />
          <input type="hidden" name="expected_amount" value={price.wallet.amount} />
          <Submit pending={pending}>{direction === "fund" ? `Add ${usd(price.amount ?? 0)}` : `Move ${usd(price.amount ?? 0)} to my wallet`}</Submit>
        </>
      ) : (
        <button type="submit" name="intent" value="price" disabled={pending} className="min-h-11 w-full rounded-full bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
          See the price
        </button>
      )}
    </form>
  );
}

const actionLabels = { freeze: "Freeze card", unfreeze: "Unfreeze card", terminate: "Close card", archive: "Remove from my cards" } as const;
const actionIcons = { freeze: Snowflake, unfreeze: Sun, terminate: X, archive: Trash2 } as const;

/** One press for freezing, unfreezing or removing; closing asks first. */
export function CardActionButton({ cardId, action, balance }: { cardId: string; action: keyof typeof actionLabels; balance?: number }) {
  const [state, run, pending] = useActionState<CardFormState, FormData>(cardAction, {});
  const [asking, setAsking] = useState(false);
  const Icon = actionIcons[action];
  if (action === "terminate" && !asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50">
        <Icon className="size-4" aria-hidden="true" /> {actionLabels[action]}
      </button>
    );
  }
  return (
    <form action={run} className={action === "terminate" ? "w-full space-y-3 rounded-2xl bg-slate-50 p-4" : undefined}>
      <FormMessage state={asForm(state)} />
      <input type="hidden" name="id" value={cardId} />
      <input type="hidden" name="action" value={action} />
      {action === "terminate" ? (
        <>
          <p className="text-sm text-slate-700">The card stops working for good.{balance ? ` ${usd(balance)} on it goes back to your US dollar wallet.` : ""}</p>
          <div className="flex flex-wrap gap-2">
            <Submit pending={pending}>Yes, close the card</Submit>
            <button type="button" onClick={() => setAsking(false)} className="min-h-11 rounded-full px-4 text-sm font-semibold ring-1 ring-slate-200">Keep it</button>
          </div>
        </>
      ) : (
        <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-60">
          <Icon className="size-4" aria-hidden="true" /> {actionLabels[action]}
        </button>
      )}
    </form>
  );
}

const revealSeconds = 60;

/** Show card details: after the transaction PIN, the partner's view or the details, hidden again after a minute. */
export function RevealCard({ cardId }: { cardId: string }) {
  const [state, action, pending] = useActionState<{ error?: string; details?: CardDetails }, FormData>(revealCard, {});
  const [hidden, setHidden] = useState(false);
  const [left, setLeft] = useState(revealSeconds);
  const [seen, setSeen] = useState(state);
  // Each new reveal shows again for the full minute.
  if (state !== seen) {
    setSeen(state);
    setHidden(false);
    setLeft(revealSeconds);
  }
  const details = !hidden && left > 0 ? state.details : undefined;
  useEffect(() => {
    if (!state.details) return;
    const timer = window.setInterval(() => setLeft(value => value - 1), 1000);
    return () => window.clearInterval(timer);
  }, [state]);

  if (details?.kind === "secure_view_url") {
    return (
      <div className="space-y-2">
        <iframe src={details.url} title="Your card details" className="h-64 w-full max-w-sm rounded-2xl border border-slate-200" sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" />
        <button type="button" onClick={() => setHidden(true)} className="text-sm font-semibold text-slate-600 underline">Hide details</button>
      </div>
    );
  }
  if (details?.kind === "details") {
    const exp = `${String(details.exp_month).padStart(2, "0")}/${String(details.exp_year % 100).padStart(2, "0")}`;
    const rows: [string, string, string][] = [
      ["Card number", groupNumber(details.number), details.number],
      ["Expiry", exp, exp],
      ["CVV", details.cvv, details.cvv],
    ];
    return (
      <section aria-label="Card details" className="w-full max-w-sm space-y-3 rounded-2xl p-4 ring-1 ring-slate-200">
        <p className="text-xs text-slate-500">Hides in {left} seconds. Never share these: anyone with them can pay with your card.</p>
        {rows.map(([label, shown, value]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-500">{label}</p>
              <p className="font-mono text-lg font-bold tracking-wider">{shown}</p>
            </div>
            <button type="button" onClick={() => void navigator.clipboard?.writeText(value)} className="inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-xs font-semibold ring-1 ring-slate-200" aria-label={`Copy ${label === "CVV" ? "CVV" : label.toLowerCase()}`}>
              <Copy className="size-3.5" aria-hidden="true" /> Copy
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setHidden(true)} className="text-sm font-semibold text-slate-600 underline">Hide details</button>
      </section>
    );
  }
  return (
    <form action={action} className="space-y-2">
      {state.error ? <FormMessage state={{ error: state.error }} /> : null}
      <input type="hidden" name="id" value={cardId} />
      <Submit pending={pending}>
        <Eye className="size-4" aria-hidden="true" /> Show card details
      </Submit>
    </form>
  );
}

/**
 * Report a problem with a card payment: what went wrong and what happened. Opens a dispute that BitoCard files with
 * the card partner; "I don't recognise this payment" also freezes the card.
 */
export function DisputePayment({ cardId, transactionId }: { cardId: string; transactionId: string }) {
  const [state, action, pending] = useActionState<CardFormState, FormData>(disputeCardPayment, {});
  const [open, setOpen] = useState(false);
  if (state.notice) return <FormMessage state={asForm(state)} />;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-brand-700 hover:underline">
        Report a problem
      </button>
    );
  }
  return (
    <form action={action} className="mt-2 w-full space-y-3 rounded-2xl bg-slate-50 p-4">
      <FormMessage state={asForm(state)} />
      <input type="hidden" name="id" value={cardId} />
      <input type="hidden" name="transaction" value={transactionId} />
      <label className="block text-sm font-semibold">
        What went wrong?
        <select name="reason" required defaultValue="" className={`${select} mt-1 font-normal`}>
          <option value="" disabled>
            Choose one
          </option>
          {cardDisputeReasons.map(item => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm font-semibold">
        What happened?
        <textarea name="message" required minLength={10} maxLength={2000} rows={3} className={`${select} mt-1 min-h-20 py-2 font-normal`} placeholder="For example: I never shopped there, or the order never arrived." />
      </label>
      <p className="text-xs text-slate-500">We file it with our card partner, who decides after hearing from the merchant. If you don&apos;t recognise the payment, we freeze the card to keep it safe.</p>
      <div className="flex flex-wrap gap-2">
        <Submit pending={pending}>Open a dispute</Submit>
        <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-full px-4 text-sm font-semibold ring-1 ring-slate-200">
          Cancel
        </button>
      </div>
    </form>
  );
}
