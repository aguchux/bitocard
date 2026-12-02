import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { StorePaymentMethods } from "@bitocard/api-client/storefront";
import { SellPicker } from "@/components/store/sell-picker";
import { query, storeApi } from "@/lib/api";
import { currentCustomer } from "@/lib/customer";
import { allSellOptions } from "@/lib/gift-card-sales";
import { currentStore } from "@/lib/store";

export const metadata: Metadata = { title: "Sell a gift card", robots: { index: false, follow: false } };

/**
 * Sell a gift card: only the cards the store buys (never the catalogue's cards on sale), chosen by category, form,
 * country and card, then the card's value, its photos or code, the exact payout and Sell.
 */
export default async function SellPage() {
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent("/account/sell")}`);
  const { store } = await currentStore();
  const country = store?.country ?? customer.country ?? null;
  const [options, methods] = await Promise.all([allSellOptions(country), country ? storeApi<StorePaymentMethods>(`/v1/store/payment-methods${query({ country })}`, { fresh: true }) : null]);
  const sandbox = methods?.ok ? methods.data.mode === "test" : false;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Sell a gift card</h1>
          <p className="mt-1 text-slate-600">Choose your card, add its value and its photos or code, and see exactly what you get. Paid into your wallet once the card is checked and accepted.</p>
        </div>
        <Link href="/account/sold" className="text-sm font-semibold text-azure-500 hover:underline">
          Cards you sold
        </Link>
      </div>
      <section className="rounded-3xl bg-white p-5 ring-1 ring-slate-200/70 sm:p-6">
        {options?.available ? (
          <SellPicker offers={options.offers} signedIn sandbox={sandbox} />
        ) : (
          <p className="text-slate-600">{options ? "Selling gift cards is not open for your account yet. Check back soon." : "We could not load the cards we buy. Try again shortly."}</p>
        )}
      </section>
    </div>
  );
}
