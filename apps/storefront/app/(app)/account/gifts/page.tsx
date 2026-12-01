import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Gift, Plus } from "lucide-react";
import { currentCustomer } from "@/lib/customer";
import { giftTitle, myGifts, statusLabels } from "@/lib/gifts";
import { money } from "@/lib/money";

export const metadata: Metadata = { title: "Gifts", robots: { index: false, follow: false } };

const tone = { open: "bg-pink-50 text-brand-600", claiming: "bg-amber-50 text-amber-800", claimed: "bg-emerald-50 text-emerald-700", failed: "bg-red-50 text-red-700", expired: "bg-slate-100 text-slate-600", cancelled: "bg-slate-100 text-slate-600" } as const;
const date = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(iso));

/** The gifts the customer sent: each with what became of it, newest first. */
export default async function GiftsPage() {
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent("/account/gifts")}`);
  const gifts = await myGifts();
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Gifts</h1>
          <p className="mt-1 text-slate-600">Send airtime by link. Whoever claims it gets it on their phone.</p>
        </div>
        <Link href="/account/gifts/new" className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-brand-500 px-5 font-semibold text-white hover:bg-brand-600">
          <Plus className="size-4" aria-hidden="true" /> Send a gift
        </Link>
      </div>
      {gifts === null ? (
        <p role="alert" className="rounded-3xl bg-white p-5 text-slate-600 ring-1 ring-slate-200/70">We could not load your gifts. Try again shortly.</p>
      ) : gifts.length === 0 ? (
        <div className="rounded-3xl bg-white p-8 text-center ring-1 ring-slate-200/70">
          <Gift className="mx-auto size-10 text-brand-500" aria-hidden="true" />
          <p className="mt-3 font-semibold">No gifts yet</p>
          <p className="text-sm text-slate-600">Send airtime to a friend: they claim it with just the link.</p>
        </div>
      ) : (
        <ul className="grid gap-2">
          {gifts.map(gift => (
            <li key={gift.id}>
              <Link href={`/account/gifts/${gift.id}`} className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200/70 hover:ring-slate-300">
                <span className="min-w-0">
                  <span className="block font-semibold">
                    {money(gift.face_value, gift.face_currency)} {giftTitle(gift)}
                  </span>
                  <span className="block text-sm text-slate-500">
                    {gift.number} · {gift.visibility === "public" ? "Anyone with the link" : "Signed-in only"} · {date(gift.created_at)}
                  </span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${tone[gift.status]}`}>{statusLabels[gift.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
