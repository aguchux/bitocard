import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Gift, LockKeyhole } from "lucide-react";
import { brand } from "@bitocard/ui/site";
import { ClaimForm } from "@/components/app/gifts/claim-form";
import { currentCustomer } from "@/lib/customer";
import { giftTitle, giftView } from "@/lib/gifts";
import { money } from "@/lib/money";

type Props = { params: Promise<{ token: string }> };

/**
 * A gift's link preview: its own drawn card (amount, network, who sent it). Never indexed, and no Referer to other
 * sites (the link is the gift's value for a public gift).
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const gift = await giftView(token);
  const title = gift ? `${gift.sender_name} sent you ${money(gift.face_value, gift.face_currency)} ${giftTitle(gift)}` : "A gift";
  const description = gift ? "Claim it in seconds: enter your number and it is sent to your phone." : undefined;
  const image = { url: `/g/${token}/card.png`, width: 1200, height: 630, alt: title };
  return {
    title,
    description,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    openGraph: gift ? { title, description, images: [image] } : undefined,
    twitter: gift ? { card: "summary_large_image", title, description, images: [image.url] } : undefined,
  };
}

function Shell({ store, children }: { store: string | null; children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-canvas text-navy-900">
      <header className="border-b border-slate-100 bg-white">
        <div className="mx-auto flex h-16 max-w-2xl items-center px-4 sm:px-6">
          <Link href="/" className="truncate text-lg font-extrabold">
            {store ?? brand.name}
          </Link>
        </div>
      </header>
      <main id="main" className="mx-auto grid max-w-2xl gap-5 px-4 py-6 sm:px-6 sm:py-10">
        {children}
      </main>
      <footer className="px-4 pb-8 text-center text-xs text-slate-500">{store ?? `${brand.name} · ${brand.credit}`}</footer>
    </div>
  );
}

/**
 * A gift's page (`/g/<token>`): its card, who sent it and their message, and claiming it. A public gift is claimed by
 * anyone with the link; a private one signed in at this store. Once claimed, the page follows the airtime until it
 * arrives.
 */
export default async function GiftPage({ params }: Props) {
  const { token } = await params;
  const gift = await giftView(token);
  if (!gift) notFound();
  const customer = gift.visibility === "private" ? await currentCustomer() : null;
  const signIn = gift.visibility === "private" && !customer && gift.status === "open";
  const amount = money(gift.face_value, gift.face_currency);

  return (
    <Shell store={gift.store.name}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the gift's own drawn card */}
      <img src={`/g/${token}/card.png`} alt={`${amount} ${giftTitle(gift)} gift card`} width={1200} height={630} className="w-full rounded-3xl shadow-sm ring-1 ring-slate-200" />
      <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
          <Gift className="size-6 text-brand-500" aria-hidden="true" /> {gift.giveaway ? `${gift.sender_name} is giving away ${amount} ${giftTitle(gift)}` : `${gift.sender_name} sent you ${amount} ${giftTitle(gift)}`}
        </h1>
        {gift.message ? <blockquote className="mt-3 rounded-2xl bg-slate-50 p-4 text-slate-700">“{gift.message}”</blockquote> : null}
        <div className="mt-5">
          {signIn ? (
            <div className="grid gap-3">
              <p className="flex items-start gap-2 text-slate-600">
                <LockKeyhole className="mt-0.5 size-5 shrink-0 text-brand-500" aria-hidden="true" /> This is a private gift. Sign in, or create a free account, to claim it.
              </p>
              <Link href={`/signin?next=${encodeURIComponent(`/g/${token}`)}`} className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-500 px-5 font-semibold text-white hover:bg-brand-600">
                Sign in to claim
              </Link>
              <Link href={`/signup?next=${encodeURIComponent(`/g/${token}`)}`} className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 font-semibold text-brand-600 ring-1 ring-slate-200 hover:bg-slate-50">
                Create a free account
              </Link>
            </div>
          ) : (
            <ClaimForm token={token} gift={gift} signedIn={Boolean(customer)} />
          )}
        </div>
      </section>
      <p className="text-center text-sm text-slate-500">
        Want to send one too? <Link href="/gifts" className="font-semibold text-brand-600 hover:underline">Send a gift</Link>
      </p>
    </Shell>
  );
}
