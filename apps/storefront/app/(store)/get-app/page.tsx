import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Globe, Smartphone } from "lucide-react";
import { currentCustomer } from "@/lib/customer";
import { androidPackage, cleanReferralCode, playInstallUrl, usd } from "@/lib/referral-links";
import { currentPromotions, savedReferralCode } from "@/lib/referrals";
import { storeSubdomain } from "@/lib/store";

export const metadata: Metadata = {
  title: "You're invited to BitoCard",
  description: "Get the BitoCard app, or sign up on the web, to buy airtime, data and gift cards and pay bills.",
  robots: { index: false, follow: false },
};

/**
 * Where a referral link takes Android phones without the app (bitocard.com only): Get the app opens the Play listing
 * with the code as Play's install referrer, so the app fills it in at sign-up; Continue on the web is sign-up with it.
 */
export default async function GetAppPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const appPackage = androidPackage();
  if ((await storeSubdomain()) || !appPackage) notFound();
  if (await currentCustomer()) redirect("/account");
  const query = await searchParams;
  const code = cleanReferralCode(query.ref) ?? cleanReferralCode(await savedReferralCode());
  if (!code) redirect("/signup");
  const promotions = await currentPromotions();
  const appBonus = promotions?.welcome?.app ?? 0;
  const webBonus = promotions?.welcome?.web ?? 0;
  return (
    <div className="mx-auto grid max-w-md gap-5 py-8 text-center sm:py-14">
      <div className="mx-auto grid size-16 place-items-center rounded-2xl bg-pink-50 text-brand-500">
        <Smartphone className="size-8" aria-hidden />
      </div>
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-navy-900">You&apos;re invited to BitoCard</h1>
        <p className="mt-2 text-slate-600">Buy airtime, data and gift cards, and pay bills, in minutes. Your invitation is saved either way.</p>
      </div>
      {appBonus > 0 ? (
        <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-100">
          Get {usd(appBonus)} in your wallet when you sign up in the app and confirm your email.
        </p>
      ) : null}
      <div className="grid gap-3">
        <a href={playInstallUrl(appPackage, code)} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-500 px-5 font-bold text-white hover:bg-brand-600">
          <Smartphone className="size-5" aria-hidden />
          Get the app
        </a>
        <Link href={`/signup?ref=${encodeURIComponent(code)}`} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 font-semibold text-navy-900 hover:bg-slate-50">
          <Globe className="size-5" aria-hidden />
          Continue on the web{webBonus > 0 && webBonus !== appBonus ? ` (${usd(webBonus)} bonus)` : ""}
        </Link>
      </div>
      <p className="text-xs text-slate-500">Invitation code {code}. Already have the app? Open it and sign up there; enter this code if it is not filled in.</p>
    </div>
  );
}
