"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { CheckCircle2, Hourglass, LoaderCircle, TriangleAlert } from "lucide-react";
import { formatInternational } from "@bitocard/ui/phone";
import { PhoneInput } from "@bitocard/ui/phone-input";
import { FormMessage, Submit, TextField } from "@/components/store/account-forms";
import { RefreshWhile } from "@/components/store/order-status";
import { type GiftClaimState, claimGift, sendGiftClaimCode } from "@/lib/gift-actions";
import type { GiftClaimView } from "@/lib/gifts";

const networks = [
  { key: "mtn", name: "MTN" },
  { key: "airtel", name: "Airtel" },
  { key: "glo", name: "Glo" },
  { key: "9mobile", name: "9mobile" },
];

/**
 * Claiming a gift: airtime and data to a number (its network is found from it), a gift card to an email address (a
 * signed-in claimer's own by default). Claim, then the claim's progress, the page read again every few seconds while it
 * is on its way. Before claiming, the number or email is shown back to be confirmed, or changed (a gift sent to the
 * wrong one cannot be taken back).
 */
export function ClaimForm({ token, gift, signedIn = false }: { token: string; gift: GiftClaimView; signedIn?: boolean }) {
  const [state, action, pending] = useActionState<GiftClaimState, FormData>(claimGift, {});
  const [phone, setPhone] = useState<string | null>(null);
  // The number or email shown back before claiming; the form submits only once it is confirmed.
  const [confirming, setConfirming] = useState<string | null>(null);
  const confirmed = useRef(false);
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    setConfirming(null);
  }
  const ask = (target: string | null) => (event: React.FormEvent<HTMLFormElement>) => {
    if (confirmed.current) {
      confirmed.current = false;
      return;
    }
    event.preventDefault();
    if (target) setConfirming(target);
  };
  // The page is read again after the claim (and every few seconds while it is sent): its status is the truth.
  const status = gift.status;
  const card = gift.kind === "gift_card";
  const what = card ? "gift card" : gift.kind === "data" ? "data" : "airtime";
  const sentTo = card ? (state.claimed?.email ?? (gift.claimed_by_you ? gift.email : null)) : (state.claimed?.phone ?? (gift.claimed_by_you ? gift.phone : null));

  // A giveaway: many people claim one link, so the gift stays open while yours is sent; this claim's answer says how it went.
  if (gift.giveaway) {
    const yours = state.claimed?.your_claim ?? (gift.claimed_by_you ? "delivered" : null);
    const where = sentTo ? ` to ${sentTo}` : "";
    if (yours === "delivered") return <Done title={`Sent${where}`} body={card ? "Your gift card is in your email, with how to redeem it." : `Your ${what} has been delivered. Enjoy it.`} />;
    if (yours === "on_its_way") return <Done title={`Sending your ${what}${where}`} body="It usually arrives in under a minute." />;
    if (status !== "open" || gift.giveaway.left === 0) {
      return (
        <p className="flex items-start gap-2 rounded-2xl bg-slate-100 p-4 text-slate-700">
          <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          {status === "open" ? "Every place is taken for now. A place frees up if someone's claim fails." : status === "claimed" ? "Everyone this giveaway was for has claimed it." : "This giveaway has ended."}
        </p>
      );
    }
  }
  if (status === "claiming") {
    return (
      <div role="status" className="flex items-start gap-3 rounded-2xl bg-brand-50 p-4 text-navy-900">
        <LoaderCircle className="mt-0.5 size-5 shrink-0 animate-spin text-brand-500" aria-hidden="true" />
        <div>
          <p className="font-bold">Sending your {what}{sentTo ? ` to ${sentTo}` : ""}</p>
          <p className="text-sm text-slate-600">This page updates by itself. It usually takes under a minute.</p>
        </div>
        <RefreshWhile active everyMs={3000} />
      </div>
    );
  }
  if (status === "claimed") {
    return (
      <div role="status" className="flex items-start gap-3 rounded-2xl bg-emerald-50 p-4 text-emerald-900">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-bold">{sentTo ? `Sent to ${sentTo}` : "This gift has been claimed"}</p>
          <p className="text-sm">{sentTo ? (card ? "Your gift card is in your email, with how to redeem it." : `Your ${what} has been delivered. Enjoy it.`) : "Someone has already claimed it."}</p>
        </div>
      </div>
    );
  }
  if (status !== "open") {
    return (
      <p className="flex items-start gap-2 rounded-2xl bg-slate-100 p-4 text-slate-700">
        <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" /> This gift has ended and can no longer be claimed.
      </p>
    );
  }
  if (gift.needs_funds) {
    return (
      <p role="status" className="flex items-start gap-2 rounded-2xl bg-amber-50 p-4 text-amber-900">
        <Hourglass className="mt-0.5 size-5 shrink-0" aria-hidden="true" /> This gift is being updated by its sender. Try again a little later.
      </p>
    );
  }
  if (card) {
    return (
      <form
        action={action}
        onSubmit={event => {
          const typed = String(new FormData(event.currentTarget).get("email") ?? "").trim();
          ask(typed || (signedIn ? "your account's email" : null))(event);
        }}
        className="grid gap-4"
      >
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="signed_in" value={signedIn ? "1" : "0"} />
        {gift.confirm_number ? <input type="hidden" name="confirm_number" value="1" /> : null}
        {gift.failure_reason && !gift.giveaway ? <p className="rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-900">{gift.failure_reason}</p> : null}
        {state.claimed?.your_claim === "failed" ? <p className="rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-900">The gift card could not be sent. Try again.</p> : null}
        {gift.giveaway ? <GiveawayLeft left={gift.giveaway.left} claims={gift.giveaway.claims} /> : null}
        <div className={confirming ? "hidden" : "grid gap-4"}>
        <TextField
          label={signedIn ? "Send it to (optional)" : "Your email address"}
          name="email"
          type="email"
          autoComplete="email"
          state={state}
          hint={signedIn ? "Leave it empty to use your account's email." : "We email the gift card's code there. Only you will see it."}
          required={!signedIn}
        />
        <p className="text-sm text-slate-600">A gift card sent to this address cannot be taken back. Check it before you claim.</p>
        {gift.confirm_number ? <NumberCheck token={token} country={gift.number_country ?? gift.country} state={state} /> : null}
        </div>
        <FormMessage state={state} />
        {confirming ? (
          <Confirm target={confirming} what="gift card" pending={pending} onConfirm={() => (confirmed.current = true)} onChange={() => setConfirming(null)} />
        ) : (
          <Submit pending={pending}>Claim gift card</Submit>
        )}
      </form>
    );
  }
  return (
    <form action={action} onSubmit={ask(phone ? formatInternational(phone) : null)} className="grid gap-4">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="phone" value={phone ?? ""} />
      {gift.failure_reason && !gift.giveaway ? <p className="rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-900">{gift.failure_reason}</p> : null}
      {state.claimed?.your_claim === "failed" ? <p className="rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-900">That could not be sent to this number. Try another one.</p> : null}
      {gift.giveaway ? <GiveawayLeft left={gift.giveaway.left} claims={gift.giveaway.claims} /> : null}
      <div className={confirming ? "hidden" : "grid gap-4"}>
      <PhoneInput
        country={gift.country}
        name="phone_typed"
        label={gift.network ? `Your ${gift.network.toUpperCase()} number` : "Your mobile number"}
        onChange={setPhone}
        required
        className="[&>label]:text-base [&>label]:text-navy-900"
        prefixClassName="min-h-14 border-2 border-r-0 border-slate-200 bg-slate-50 px-3.5 text-base text-navy-900"
        inputClassName="min-h-14 border-2 border-slate-200 bg-white px-4 text-lg font-semibold tracking-wide text-navy-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15 aria-[invalid=true]:border-red-400"
        errorClassName="font-medium text-red-600"
      />
      {!gift.network && state.field === "network" ? (
        <label className="grid gap-1 text-sm font-semibold">
          Network
          <select name="network" required className="min-h-12 rounded-xl border border-slate-200 bg-white px-3">
            {networks.map(item => (
              <option key={item.key} value={item.key}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <p className="text-sm text-slate-600">{gift.kind === "data" ? "Data" : "Airtime"} sent to this number cannot be taken back. Check it before you claim.</p>
      </div>
      <FormMessage state={state} />
      {confirming ? (
        <Confirm target={confirming} what={gift.kind === "data" ? "data" : "airtime"} pending={pending} onConfirm={() => (confirmed.current = true)} onChange={() => setConfirming(null)} />
      ) : (
        <Submit pending={pending} disabled={!phone}>
          Claim gift
        </Submit>
      )}
    </form>
  );
}

/**
 * A gift card giveaway: each mobile number claims once, so the claimer gives theirs and the code texted to it. The
 * number and code go with the claim (`phone`, `code`); a new number needs a new code.
 */
function NumberCheck({ token, country, state }: { token: string; country: string; state: GiftClaimState }) {
  const [phone, setPhone] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const send = () => {
    if (!phone) return;
    setError(null);
    startSending(async () => {
      const result = await sendGiftClaimCode(token, phone);
      if (result.sent) setSentTo(phone);
      else setError(result.error ?? "The code could not be sent. Try again.");
    });
  };
  const sent = Boolean(sentTo && sentTo === phone);
  return (
    <div className="grid gap-3 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200">
      <p className="text-sm text-slate-700">One claim per mobile number. We text a code to yours to check it is yours.</p>
      <input type="hidden" name="phone" value={phone ?? ""} />
      <PhoneInput country={country} name="phone_typed" label="Your mobile number" onChange={setPhone} required />
      {error || state.field === "phone" ? (
        <p role="alert" className="text-sm font-medium text-red-600">
          {error ?? state.error}
        </p>
      ) : null}
      <button
        type="button"
        onClick={send}
        disabled={!phone || sending}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 font-semibold text-navy-900 ring-1 ring-slate-300 hover:bg-white disabled:opacity-60"
      >
        {sending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
        {sent ? "Send a new code" : "Text me a code"}
      </button>
      {sent ? (
        <TextField label="The code we texted you" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" state={state} hint={`Sent to ${formatInternational(sentTo!)}. It expires in 10 minutes.`} required />
      ) : null}
    </div>
  );
}

/** The number or email shown back before claiming: Yes, send it, or Change. */
function Confirm({ target, what, pending, onConfirm, onChange }: { target: string; what: string; pending: boolean; onConfirm: () => void; onChange: () => void }) {
  return (
    <div role="alertdialog" aria-labelledby="claim-confirm" className="grid gap-3 rounded-2xl bg-brand-50 p-4 ring-1 ring-brand-100">
      <p id="claim-confirm" className="text-navy-900">
        Send the {what} to <strong className="break-all text-lg">{target}</strong>?
      </p>
      <p className="text-sm text-slate-600">Check it carefully. Once sent it cannot be taken back.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="submit" onClick={onConfirm} disabled={pending} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-500 px-5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
          {pending ? <LoaderCircle className="size-5 animate-spin" aria-hidden="true" /> : null}
          Yes, claim it
        </button>
        <button type="button" onClick={onChange} disabled={pending} className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 font-semibold text-navy-900 ring-1 ring-slate-300 hover:bg-white">
          Change it
        </button>
      </div>
    </div>
  );
}

function Done({ title, body }: { title: string; body: string }) {
  return (
    <div role="status" className="flex items-start gap-3 rounded-2xl bg-emerald-50 p-4 text-emerald-900">
      <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-bold">{title}</p>
        <p className="text-sm">{body}</p>
      </div>
    </div>
  );
}

/** A giveaway's places: "12 of 100 left", one each. */
function GiveawayLeft({ left, claims }: { left: number; claims: number }) {
  return (
    <p className="rounded-xl bg-brand-50 px-3.5 py-3 text-sm font-semibold text-navy-900">
      A giveaway: {left} of {claims} left. One each.
    </p>
  );
}
