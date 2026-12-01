import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { type GiftNetwork, SendGiftForm } from "@/components/app/gifts/send-form";
import { currentCustomer } from "@/lib/customer";
import { giftOptions } from "@/lib/gifts";
import { topUpProducts } from "@/lib/topup";
import { walletFor } from "@/lib/wallet";

export const metadata: Metadata = { title: "Send a gift", robots: { index: false, follow: false } };

/** Sending airtime as a gift: the networks on sale in the customer's country, and their wallet. */
export default async function SendGiftPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent("/account/gifts/new")}`);
  const country = customer.country ?? "NG";
  const [{ product }, options, products] = await Promise.all([searchParams, giftOptions(), topUpProducts("airtime", country, customer.currency ?? undefined)]);
  const currency = customer.currency ?? "NGN";
  const wallet = await walletFor(currency);
  const balance = wallet?.wallets.find(item => item.currency === currency)?.balance ?? null;
  const networks: GiftNetwork[] = products
    .filter(item => item.denomination_type === "range")
    .map(item => ({ product_id: item.id, brand: item.brand.slug, name: item.brand.name }));

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/account/gifts" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900">
        <ChevronLeft className="size-4" aria-hidden="true" /> Gifts
      </Link>
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Send airtime as a gift</h1>
        <p className="mt-1 text-slate-600">Paid from your wallet now. You get a link to share; whoever claims it gets the airtime on their phone.</p>
      </div>
      {!options?.available ? (
        <p className="rounded-3xl bg-white p-5 text-slate-600 ring-1 ring-slate-200/70">Gifts are not available here yet.</p>
      ) : (
        <SendGiftForm networks={networks} country={country} currency={currency} balance={balance} maxDays={options.max_expiry_days} defaultDays={options.default_expiry_days} initialProduct={product} />
      )}
    </div>
  );
}
