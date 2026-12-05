import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignUpForm } from "@/components/store/account-forms";
import { humanCheckState } from "@/lib/human";
import { markets } from "@/lib/countries";
import { currentCustomer, safeNext } from "@/lib/customer";
import { currentMarket } from "@/lib/market";
import { currentStore } from "@/lib/store";
import { cleanReferralCode, usd } from "@/lib/referral-links";
import { currentPromotions, savedReferralCode } from "@/lib/referrals";

export const metadata: Metadata = {
  title: "Create an account",
  description: "Create a free account to buy gift cards, top-ups and more.",
  alternates: { canonical: "/signup" },
  robots: { index: false, follow: true },
};

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ next?: string; ref?: string }> }) {
  const query = await searchParams;
  const next = safeNext(query.next);
  if (await currentCustomer()) redirect(next);
  // bitocard.com asks for the customer's country (the shopper's market first); a reseller's store is theirs.
  const [{ store }, shopperMarket] = await Promise.all([currentStore(), currentMarket()]);
  const countries = store ? [] : await markets();
  // On any store (a reseller's, or BitoCard's own country store), the country is fixed to the store's own: `currentMarket()`
  // answers "global" there (it already scopes the catalogue), so the phone field locks to the store's real country instead.
  const market = store ? store.country : shopperMarket;
  // bitocard.com only: the referral code from a link (the address, else the cookie the link left) and the welcome bonus.
  const [promotions, saved] = store ? [null, null] : await Promise.all([currentPromotions(), savedReferralCode()]);
  const referralCode = store ? undefined : (cleanReferralCode(query.ref) ?? cleanReferralCode(saved));
  const welcome = promotions?.welcome?.web ? promotions.welcome.web : 0;
  return (
    <div className="mx-auto grid max-w-xl gap-5 py-6 sm:py-12">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">Create an account</h1>
        <p className="mt-2 text-slate-600">Free. Your codes, receipts and orders stay in your account.</p>
        {welcome > 0 ? (
          <p className="mt-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-100">
            Get {usd(welcome)} in your wallet when you confirm your email.
          </p>
        ) : null}
      </div>
      <section className="rounded-3xl border border-slate-100 bg-white p-6 shadow-sm sm:p-8">
        <SignUpForm next={next} markets={countries} market={market} referralCode={referralCode} humanCheck={(await humanCheckState()).customer_signup} />
        <p className="mt-6 text-sm text-slate-600">
          Already have an account?{" "}
          <Link href={`/signin?next=${encodeURIComponent(next)}`} className="font-semibold text-azure-500 hover:underline">
            Sign in
          </Link>
        </p>
      </section>
      <p className="text-xs text-slate-500">
        By creating an account you agree to BitoCard&apos;s terms (BitoCard sells and delivers every order), and we use your details as the privacy notice explains. Your account is with this store only.
      </p>
    </div>
  );
}
