import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, Plus, ShieldCheck } from "lucide-react";
import { CardFace } from "@/components/app/card-face";
import { cardSummary } from "@/lib/card-actions";
import { cardsFix } from "@/lib/cards";
import { currentCustomer } from "@/lib/customer";

export const metadata: Metadata = { title: "Cards", robots: { index: false, follow: false } };

const panel = "rounded-3xl bg-white p-5 ring-1 ring-slate-200/70";

/**
 * Wallet > Cards: the customer's US dollar virtual cards for paying online, loaded only from money they could withdraw,
 * closed ones on request, and Get a card while there is room.
 */
export default async function CardsPage({ searchParams }: { searchParams: Promise<{ closed?: string }> }) {
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent("/account/cards")}`);
  const { closed } = await searchParams;
  const archived = closed === "1";
  const summary = await cardSummary(archived);
  const fix = cardsFix(summary?.reason ?? null);
  const cards = summary ? (archived ? summary.cards : summary.cards.filter(card => !card.archived)) : [];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/account/wallet" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900 lg:hidden">
          <ChevronLeft className="size-4" aria-hidden="true" /> Wallet
        </Link>
        <h1 className="text-2xl font-extrabold">Virtual cards</h1>
        <p className="mt-1 text-sm text-slate-600">US dollar cards for paying online, loaded from your wallet. Move what is left back to your wallet any time.</p>
      </div>

      {!summary ? (
        <section className={panel}>
          <p role="alert" className="text-slate-600">Your cards cannot be shown right now. Try again shortly.</p>
        </section>
      ) : (
        <>
          {!summary.available && summary.reason_text ? (
            <section className={panel} aria-label="Before you get a card">
              <p className="text-sm text-slate-700">{summary.reason_text}</p>
              {fix ? <Link href={fix.href} className="mt-2 inline-block text-sm font-semibold text-brand-600 underline">{fix.label}</Link> : null}
            </section>
          ) : null}

          <section className="grid gap-4 sm:grid-cols-2" aria-label="Your cards">
            {cards.map(card => (
              <Link key={card.id} href={`/account/cards/${card.id}`} className="block rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-2">
                <CardFace card={card} />
              </Link>
            ))}
            {summary.available && summary.cards_left > 0 ? (
              <Link href="/account/cards/new" className="flex aspect-[1.586] w-full max-w-sm flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-slate-300 bg-white p-5 text-center hover:border-brand-400">
                <span className="grid size-12 place-items-center rounded-full bg-pink-50 text-brand-500"><Plus className="size-6" aria-hidden="true" /></span>
                <span className="font-bold">Get a card</span>
                <span className="text-xs text-slate-500">A US dollar virtual card for paying online, loaded from your wallet</span>
              </Link>
            ) : null}
          </section>
          {!cards.length && summary.available ? <p className="text-sm text-slate-600">You have no cards yet.</p> : null}
          {summary.available && summary.cards_left === 0 && summary.program ? (
            <p className="text-sm text-slate-600">You can hold {summary.program.max_cards_per_holder} cards at a time. Close one to get another.</p>
          ) : null}
          {summary.archived_count > 0 || archived ? (
            <Link href={archived ? "/account/cards" : "/account/cards?closed=1"} className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold ring-1 ring-slate-200 hover:bg-slate-50">
              {archived ? "Hide closed cards" : `Show closed cards (${summary.archived_count})`}
            </Link>
          ) : null}
          <p className="flex items-start gap-2 text-xs text-slate-500">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Only money you could withdraw can go on a card: top-ups and sales once their hold has passed. Bonuses, spin rewards and refunds stay in your wallet to spend on BitoCard.
          </p>
        </>
      )}
    </div>
  );
}
