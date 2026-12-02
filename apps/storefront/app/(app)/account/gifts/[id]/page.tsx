import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CheckCircle2, ChevronLeft } from "lucide-react";
import { AddGiftFunds } from "@/components/app/gifts/add-funds";
import { GiftShare } from "@/components/app/gifts/share";
import { RefreshWhile } from "@/components/store/order-status";
import { currentCustomer } from "@/lib/customer";
import { cancelGift } from "@/lib/gift-actions";
import { giftTitle, myGift, statusLabels } from "@/lib/gifts";
import { money } from "@/lib/money";

export const metadata: Metadata = { title: "Your gift", robots: { index: false, follow: false }, referrer: "no-referrer" };

const dateTime = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** One gift the customer sent: its link to share while it waits, then who claimed it, or what became of it. */
export default async function GiftPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sent?: string }> }) {
  const customer = await currentCustomer();
  const { id } = await params;
  if (!customer) redirect(`/signin?next=${encodeURIComponent(`/account/gifts/${id}`)}`);
  const [{ sent }, gift] = await Promise.all([searchParams, myGift(id)]);
  if (!gift) notFound();
  const title = `${money(gift.face_value, gift.face_currency)} ${giftTitle(gift)}`;
  const cancel = cancelGift.bind(null, gift.id);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <RefreshWhile active={gift.status === "claiming"} />
      <Link href="/account/gifts" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900">
        <ChevronLeft className="size-4" aria-hidden="true" /> Gifts
      </Link>
      {sent ? (
        <p role="status" className="flex items-start gap-2 rounded-2xl bg-emerald-50 p-4 text-emerald-900">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden="true" /> Your gift is ready. Share its link with the person it is for.
        </p>
      ) : null}
      <div>
        <p className="text-sm font-semibold text-slate-500">
          {gift.number} · {statusLabels[gift.status]}
        </p>
        <h1 className="text-3xl font-extrabold tracking-tight">{title}</h1>
        {gift.message ? <p className="mt-2 text-slate-600">“{gift.message}”</p> : null}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- the gift's own drawn card */}
      <img src={`${new URL(gift.url).pathname}/card.png`} alt={`${title} gift card`} width={1200} height={630} className="w-full rounded-3xl ring-1 ring-slate-200" />
      <section className="grid gap-3 rounded-3xl bg-white p-5 ring-1 ring-slate-200/70">
        {gift.giveaway ? (
          <p className="rounded-xl bg-brand-50 px-3.5 py-3 text-sm font-semibold">
            A giveaway: {gift.giveaway.delivered} of {gift.giveaway.claims} claims delivered{gift.status === "open" ? `, ${gift.giveaway.left} left` : ""}.
          </p>
        ) : null}
        {gift.status === "open" ? (
          <>
            {gift.needs ? <AddGiftFunds id={gift.id} needs={gift.needs} currency={gift.currency} /> : null}
            <h2 className="text-lg font-bold">Share it</h2>
            <p className="text-sm text-slate-600">
              {gift.visibility === "public" ? "Anyone with this link can claim it, so send it only to them." : "They sign in, or create an account, to claim it."} {gift.giveaway ? `Each number and account claims once. It ends ${dateTime(gift.expires_at)}, and whatever is not claimed comes back to your wallet.` : `It ends ${dateTime(gift.expires_at)} if nobody claims it, and ${money(gift.locked, gift.currency)} comes back to your wallet.`}
            </p>
            <GiftShare url={gift.url} text={`I sent you ${title}! Claim it here:`} />
            <form action={cancel}>
              <button type="submit" className="min-h-11 text-sm font-semibold text-red-700 hover:underline">
                Cancel this gift and get {money(gift.locked, gift.currency)} back
              </button>
            </form>
          </>
        ) : gift.status === "claimed" ? (
          <p>
            Claimed {gift.claimed_at ? dateTime(gift.claimed_at) : ""}
            {gift.claimed_by ? ` by ${gift.claimed_by.phone ?? gift.claimed_by.email}` : ""}.
          </p>
        ) : gift.status === "claiming" ? (
          <p>Someone has claimed it and the {gift.kind === "gift_card" ? "gift card" : gift.kind === "data" ? "data" : "airtime"} is on its way.</p>
        ) : (
          <p>{gift.status === "failed" ? "It could not be delivered, so" : "It was not claimed, so"} the money is back in your wallet.</p>
        )}
      </section>
    </div>
  );
}
