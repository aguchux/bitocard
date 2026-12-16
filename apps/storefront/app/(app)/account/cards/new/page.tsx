import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { CreateCardForm, EnrolForm } from "@/components/app/card-forms";
import { cardSummary } from "@/lib/card-actions";
import { cardsFix, fundingFeeText, usd } from "@/lib/cards";
import { currentCustomer } from "@/lib/customer";
import { walletFor } from "@/lib/wallet";

export const metadata: Metadata = { title: "Get a card", robots: { index: false, follow: false } };

const panel = "rounded-3xl bg-white p-5 ring-1 ring-slate-200/70";

/**
 * Get a card: what it costs, then the holder's details for the card partner (passed on, never kept) unless they are
 * already approved, then the wallet that pays the fee, quoted first and paid with the transaction PIN.
 */
export default async function NewCardPage() {
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent("/account/cards/new")}`);
  const [summary, wallet] = await Promise.all([cardSummary(), walletFor()]);
  const holder = summary?.cardholder ?? null;
  const program = summary?.program ?? null;
  const fix = cardsFix(summary?.reason ?? null);
  const wallets = [...(wallet?.wallets ?? [])].sort((a, b) => Number(b.currency === "USD") - Number(a.currency === "USD") || Number(b.primary) - Number(a.primary)).map(item => item.currency);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link href="/account/cards" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900">
          <ChevronLeft className="size-4" aria-hidden="true" /> Cards
        </Link>
        <h1 className="text-2xl font-extrabold">Get a card</h1>
        <p className="mt-1 text-sm text-slate-600">Pay for subscriptions, apps and shopping anywhere cards are taken online.</p>
      </div>

      {!summary ? (
        <section className={panel}><p role="alert" className="text-slate-600">Cards cannot be shown right now. Try again shortly.</p></section>
      ) : !summary.available || !program ? (
        <section className={panel}>
          <p className="text-sm text-slate-700">{summary.reason_text ?? "Virtual cards are not available yet."}</p>
          {fix ? <Link href={fix.href} className="mt-2 inline-block text-sm font-semibold text-brand-600 underline">{fix.label}</Link> : null}
        </section>
      ) : summary.cards_left <= 0 ? (
        <section className={panel}><p className="text-sm text-slate-700">You can hold {program.max_cards_per_holder} cards at a time. Close one to get another.</p></section>
      ) : (
        <>
          <section className={panel} aria-label="What it costs">
            <h2 className="text-lg font-bold">What it costs</h2>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt>Getting the card</dt><dd>{program.fees.creation ? usd(program.fees.creation) : "Free"}</dd></div>
              <div className="flex justify-between"><dt>Each time you add money</dt><dd>{fundingFeeText(program)}</dd></div>
              <div className="flex justify-between"><dt>Moving money back to a wallet</dt><dd>{program.fees.unload ? usd(program.fees.unload) : "Free"}</dd></div>
              {program.fees.monthly ? <div className="flex justify-between"><dt>Each month</dt><dd>{usd(program.fees.monthly)}</dd></div> : null}
              <div className="flex justify-between"><dt>Smallest load</dt><dd>{usd(program.min_load)}</dd></div>
              <div className="flex justify-between"><dt>Most it can hold</dt><dd>{usd(program.max_balance)}</dd></div>
            </dl>
          </section>

          {holder?.status === "approved" ? (
            <section className={panel} aria-label="Pay for the card">
              <h2 className="mb-3 text-lg font-bold">Pay for the card</h2>
              <CreateCardForm wallets={wallets.length ? wallets : ["USD"]} />
              <p className="mt-3 text-xs text-slate-500">The card starts empty: add money once it is ready. It can only be spent, and you can move what is left back to your wallet any time.</p>
            </section>
          ) : holder?.status === "pending" && !holder.can_retry ? (
            <section className={panel}>
              <h2 className="text-lg font-bold">We are checking your details</h2>
              <p className="mt-1 text-sm text-slate-600">Our card partner is checking them. This usually takes a minute or two; we will tell you when it is done.</p>
              <Link href="/account/cards/new" className="mt-3 inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold ring-1 ring-slate-200">Check again</Link>
            </section>
          ) : holder?.status === "suspended" ? (
            <section className={panel}><p className="text-sm text-red-700">Cards are paused on your account. Contact us through Help.</p></section>
          ) : (
            <section className={panel} aria-label="Your details for the card">
              <h2 className="text-lg font-bold">Your details for the card</h2>
              <p className="mb-4 mt-1 text-sm text-slate-600">Our card partner checks who holds each card. These go straight to them: BitoCard does not keep them. The card is in your verified name.</p>
              {holder?.status_reason ? <p role="alert" className="mb-4 rounded-xl bg-red-50 px-3.5 py-3 text-sm text-red-800">{holder.status_reason}</p> : null}
              <EnrolForm country={customer.country} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
