import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { CardFace } from "@/components/app/card-face";
import { CardActionButton, DisputePayment, MoveMoneyForm, RevealCard } from "@/components/app/card-forms";
import { card as readCard, cardActivity, cardSummary, simulateCard } from "@/lib/card-actions";
import { cardActivityLine, cardDisputeLabel, usd } from "@/lib/cards";
import { currentCustomer } from "@/lib/customer";
import { walletFor } from "@/lib/wallet";
import { withdrawals } from "@/lib/withdrawals";

export const metadata: Metadata = { title: "Your card", robots: { index: false, follow: false } };

const panel = "rounded-3xl bg-white p-5 ring-1 ring-slate-200/70";

/**
 * One virtual card: its face, Show card details (the transaction PIN, then the partner's view), the balance and what is
 * held, adding money and moving it to a wallet at the quoted price, freezing and closing, and what happened on it.
 */
export default async function CardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent(`/account/cards/${id}`)}`);
  const [card, activity, summary, wallet, ready] = await Promise.all([readCard(id), cardActivity(id), cardSummary(), walletFor(), withdrawals()]);
  if (!card) notFound();
  const wallets = [...(wallet?.wallets ?? [])].sort((a, b) => Number(b.currency === "USD") - Number(a.currency === "USD") || Number(b.primary) - Number(a.primary)).map(item => item.currency);
  const readyIn = Object.fromEntries((ready?.wallets ?? []).map(item => [item.currency, item.available]));
  const sandbox = summary?.program?.mode === "test";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {card.status === "creating" || card.status === "terminating" || card.loading > 0 ? <meta httpEquiv="refresh" content="5" /> : null}
      <Link href="/account/cards" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900">
        <ChevronLeft className="size-4" aria-hidden="true" /> Cards
      </Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <CardFace card={card} />
        <div className="flex-1 space-y-3">
          {card.can_reveal ? <RevealCard cardId={card.id} /> : null}
          <dl className={`${panel} space-y-1.5 text-sm`}>
            <div className="flex justify-between"><dt className="text-slate-500">Balance</dt><dd className="text-xl font-extrabold">{usd(card.balance)}</dd></div>
            {card.pending ? <div className="flex justify-between"><dt className="text-slate-500">Held for payments</dt><dd>{usd(card.pending)}</dd></div> : null}
            {card.loading ? <div className="flex justify-between"><dt className="text-slate-500">On its way to the card</dt><dd>{usd(card.loading)}</dd></div> : null}
          </dl>
        </div>
      </div>

      {card.status === "creating" ? <p role="status" className={`${panel} text-sm`}>Our card partner is making your card. This usually takes a few seconds.</p> : null}
      {card.status === "terminating" ? <p role="status" className={`${panel} text-sm`}>Your card is closing. What is left on it goes back to your US dollar wallet.</p> : null}
      {card.status === "failed" ? <p role="alert" className={`${panel} text-sm text-red-700`}>{card.status_reason ?? "The card could not be made."} Any fee you paid is back in your wallet.</p> : null}
      {card.frozen_by === "bitocard" ? <p role="alert" className={`${panel} text-sm text-red-700`}>BitoCard froze this card. Contact us through Help to find out why.</p> : null}

      {card.can_fund || card.can_unload ? (
        <div className="grid gap-4 md:grid-cols-2">
          {card.can_fund ? (
            <section className={panel} aria-label="Add money">
              <h2 className="mb-1 text-lg font-bold">Add money</h2>
              <p className="mb-3 text-xs text-slate-500">Only money you could withdraw can go on a card.</p>
              <MoveMoneyForm cardId={card.id} direction="fund" wallets={wallets} ready={readyIn} />
            </section>
          ) : null}
          {card.can_unload ? (
            <section className={panel} aria-label="Move to a wallet">
              <h2 className="mb-1 text-lg font-bold">Move to a wallet</h2>
              <p className="mb-3 text-xs text-slate-500">Spend or withdraw it from there straight away.</p>
              <MoveMoneyForm cardId={card.id} direction="unload" wallets={wallets} max={card.balance} />
            </section>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {card.can_freeze ? <CardActionButton cardId={card.id} action="freeze" /> : null}
        {card.can_unfreeze ? <CardActionButton cardId={card.id} action="unfreeze" /> : null}
        {card.can_terminate ? <CardActionButton cardId={card.id} action="terminate" balance={card.balance} /> : null}
        {card.can_archive ? <CardActionButton cardId={card.id} action="archive" /> : null}
      </div>

      <section className={panel} aria-label="Activity">
        <h2 className="text-lg font-bold">Activity</h2>
        {activity.length ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {activity.map(item => {
              const line = cardActivityLine(item);
              return (
                <li key={item.id} className="py-3 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold">{line.title}</p>
                      <p className="text-slate-500">{[new Date(item.created_at).toUTCString().replace(":00 GMT", " UTC"), line.note].filter(Boolean).join(" · ")}</p>
                    </div>
                    <span className={`font-bold ${line.tone === "good" ? "text-emerald-700" : line.tone === "bad" ? "text-red-700" : ""}`}>{line.amount}</span>
                  </div>
                  {item.object === "card_transaction" && item.dispute ? (
                    <Link href={`/account/disputes/${item.dispute.id}`} className="mt-1 inline-block text-xs font-semibold text-brand-700 hover:underline">
                      {`${cardDisputeLabel(item.dispute.status)} (${item.dispute.reference})`}
                    </Link>
                  ) : item.object === "card_transaction" && item.can_dispute ? (
                    <div className="mt-1">
                      <DisputePayment cardId={card.id} transactionId={item.id} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-slate-600">Nothing has happened on this card yet.</p>
        )}
      </section>

      {sandbox && card.status === "active" ? (
        <section className={panel} aria-label="Sandbox">
          <h2 className="text-lg font-bold">Sandbox: try the card</h2>
          <p className="text-xs text-slate-500">Test mode only. These act as if the card was used at a shop.</p>
          <form action={simulateCard} className="mt-3 flex flex-wrap gap-2">
            <input type="hidden" name="id" value={card.id} />
            {[["purchase", "A $5.00 purchase"], ["authorisation", "A payment held"], ["refund", "A refund"], ["decline", "A declined payment"]].map(([kind, label]) => (
              <button key={kind} type="submit" name="kind" value={kind} className="min-h-10 rounded-full px-4 text-sm font-semibold ring-1 ring-slate-200 hover:bg-slate-50">{label}</button>
            ))}
          </form>
        </section>
      ) : null}
    </div>
  );
}
