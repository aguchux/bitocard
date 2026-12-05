import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PhoneNumbers } from "@/components/store/phone-numbers";
import { currentCustomer, safeNext } from "@/lib/customer";
import { myPhones } from "@/lib/phones";

export const metadata: Metadata = { title: "Confirm your mobile number", robots: { index: false, follow: false } };

/**
 * Where a confirmed mobile number is required (`phone_verification_required`), the account app sends customers here
 * until they have one: a number from their country, confirmed with a texted code, then back to where they were going.
 */
export default async function VerifyPhonePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next, "/account");
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent(`/account/verify-phone?next=${next}`)}`);
  if (!customer.email_verified) redirect(`/account/verify?next=${encodeURIComponent(`/account/verify-phone?next=${next}`)}`);
  if (!customer.phone_verification_required) redirect(next);
  const phones = await myPhones();
  return (
    <div className="mx-auto grid max-w-xl gap-5 py-6 sm:py-12">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">Confirm your mobile number</h1>
        <p className="mt-2 text-slate-600">We text a code to a mobile number from your country. Your account opens once it is confirmed.</p>
      </div>
      <section className="rounded-3xl border border-slate-100 bg-white p-6 shadow-sm sm:p-8">
        {phones ? (
          <PhoneNumbers phones={phones} country={customer.country} available={customer.phone_verification_available} />
        ) : (
          <p className="text-slate-600">Your numbers could not be loaded. Reload the page to try again.</p>
        )}
      </section>
    </div>
  );
}
