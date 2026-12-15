import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Gift, LockKeyhole, Send } from "lucide-react";
import { brand } from "@bitocard/ui/site";
import { currentSendGiftHref } from "@/lib/app-download";
import { ClaimForm } from "@/components/app/gifts/claim-form";
import { currentCustomer, siteOrigin } from "@/lib/customer";
import { giftCardColor } from "@/lib/gift-card";
import { giftTitle, giftView } from "@/lib/gifts";
import { money } from "@/lib/money";

type Props = { params: Promise<{ token: string }> };

/**
 * A gift's link preview: its own drawn card (amount, network, who sent it, the sender's banner), small enough for
 * WhatsApp (`card.png`: the PNG, or a baseline JPEG past 290 KB; resized on request with `?w=`) and nothing else, at absolute addresses on this store's own host (a
 * reseller's gift is read on its store), with the full Open Graph and X tags previews read. Never indexed, and no
 * Referer to other sites (the link is the gift's value for a public gift).
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const gift = await giftView(token);
  if (!gift) return { title: "A gift", robots: { index: false, follow: false }, referrer: "no-referrer" };
  const origin = await siteOrigin();
  const url = `${origin}/g/${token}`;
  const amount = money(gift.face_value, gift.face_currency);
  const what = giftTitle(gift);
  const title = gift.giveaway ? `${gift.sender_name} is giving away ${amount} ${what}` : `${gift.sender_name} sent you ${amount} ${what}`;
  const action = gift.kind === "gift_card" ? "enter your email and the code is sent to you" : `enter your number and the ${gift.kind === "data" ? "data" : "airtime"} is sent to your phone`;
  const lead = gift.status === "open" ? `Claim it in seconds: ${action}.` : gift.status === "claimed" ? "This gift has been claimed." : "This gift has ended.";
  const description = `${gift.message ? `“${gift.message}” ` : ""}${lead}`.slice(0, 200);
  const alt = `${amount} ${what} gift from ${gift.sender_name}`;
  // One image only (some apps take the last `og:image` listed): `card.png`, a PNG or, when a photo makes it too heavy for
  // WhatsApp, a baseline JPEG, so no type is named. WhatsApp drew progressive JPEGs as a small square, not the full card.
  const images = [{ url: `${url}/card.png`, secureUrl: `${url}/card.png`, width: 1200, height: 630, alt }];
  const siteName = gift.store.subdomain === "bitocard" ? "Bitocard Gift" : gift.store.name;
  return {
    title: { absolute: `${title} · ${siteName}` },
    description,
    applicationName: siteName,
    alternates: { canonical: url },
    robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false, noimageindex: true } },
    referrer: "no-referrer",
    openGraph: { type: "website", url, siteName, locale: "en_GB", title, description, images },
    twitter: { card: "summary_large_image", title, description, images: [{ url: images[0]!.url, alt }] },
    other: { "theme-color": giftCardColor(gift.store.color) },
  };
}

/**
 * The page's frame. On bitocard.com its footer leads claimers back to us: "You too can send gifts on BitoCard", into the
 * app's Send a gift where we can (`sendGift`, from `currentSendGiftHref`).
 */
function Shell({ store, sendGift, children }: { store: string | null; sendGift?: string | null; children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-canvas text-navy-900">
      <main id="main" className="mx-auto grid max-w-2xl gap-5 px-4 py-6 sm:px-6 sm:py-10">
        {children}
      </main>
      <footer className="grid justify-items-center gap-3 px-4 pb-8 text-center text-xs text-slate-500">
        {sendGift ? (
          <a href={sendGift} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-brand-600 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">
            <Send className="size-4" aria-hidden="true" /> You too can send gifts on {brand.name}
          </a>
        ) : null}
        <span>{store ?? `${brand.name} · ${brand.credit}`}</span>
      </footer>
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
  const sendGift = gift.store.subdomain === "bitocard" ? await currentSendGiftHref() : null;

  return (
    <Shell store={gift.store.name} sendGift={sendGift}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the gift's own drawn card */}
      <img src={`/g/${token}/card.png`} alt={`${amount} ${giftTitle(gift)} gift card`} width={1200} height={630} className="w-full rounded-3xl shadow-sm ring-1 ring-slate-200" />
      <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
          <Gift className="size-6 text-brand-500" aria-hidden="true" /> <span>
            <span className="text-brand-500">{gift.sender_name}</span> {gift.giveaway ? "is giving away" : "sent you"} {amount} {giftTitle(gift)}
          </span>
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
      {sendGift ? null : (
        <p className="text-center text-sm text-slate-500">
          Want to send one too? <Link href="/gifts" className="font-semibold text-brand-600 hover:underline">Send a gift</Link>
        </p>
      )}
    </Shell>
  );
}
