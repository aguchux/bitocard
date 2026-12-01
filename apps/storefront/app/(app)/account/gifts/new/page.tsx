import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { type GiftCardChoice, type GiftNetwork, type GiftPlan, SendGiftForm } from "@/components/app/gifts/send-form";
import { loadProduct } from "@/components/store/product-detail";
import { currentCustomer } from "@/lib/customer";
import { type GiftKind, giftOptions } from "@/lib/gifts";
import { topUpProducts } from "@/lib/topup";
import { walletFor } from "@/lib/wallet";

export const metadata: Metadata = { title: "Send a gift", robots: { index: false, follow: false } };

const tabs: { kind: GiftKind; label: string }[] = [
  { kind: "airtime", label: "Airtime" },
  { kind: "data", label: "Data" },
  { kind: "gift_card", label: "Gift card" },
];
const headings: Record<GiftKind, { title: string; lead: string }> = {
  airtime: { title: "Send airtime as a gift", lead: "Paid from your wallet now. You get a link to share; whoever claims it gets the airtime on their phone." },
  data: { title: "Send data as a gift", lead: "Choose the network and plan. Whoever claims it gets the data on their number on that network." },
  gift_card: { title: "Send a gift card", lead: "Whoever claims it gets the code by email. You never see it, and neither does anyone else with the link." },
};

/**
 * Sending a gift: airtime (the networks on sale in the customer's country), data (their plans) or a gift card (the one
 * whose page said Send as a gift, `?card=<key>`), and the customer's wallet.
 */
export default async function SendGiftPage({ searchParams }: { searchParams: Promise<{ product?: string; kind?: string; card?: string }> }) {
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent("/account/gifts/new")}`);
  const { product, kind: asked, card: cardKey } = await searchParams;
  const kind: GiftKind = tabs.some(tab => tab.kind === asked) ? (asked as GiftKind) : cardKey ? "gift_card" : "airtime";
  const country = customer.country ?? "NG";
  const currency = customer.currency ?? "NGN";
  const [options, wallet] = await Promise.all([giftOptions(), walletFor(currency)]);
  const balance = wallet?.wallets.find(item => item.currency === currency)?.balance ?? null;

  let networks: GiftNetwork[] = [];
  let plans: GiftPlan[] = [];
  let card: GiftCardChoice | null = null;
  if (kind === "airtime") {
    networks = (await topUpProducts("airtime", country, currency))
      .filter(item => item.denomination_type === "range")
      .map(item => ({ product_id: item.id, brand: item.brand.slug, name: item.brand.name }));
  } else if (kind === "data") {
    plans = (await topUpProducts("data", country, currency))
      .filter(item => item.denomination_type === "fixed" && item.from === item.to)
      .map(item => ({ product_id: item.id, brand: item.brand.slug, network: item.brand.name, name: item.name, value: item.from, currency: item.face_currency }));
  } else if (cardKey && /^[a-z0-9_:.-]{3,200}$/i.test(cardKey)) {
    const result = await loadProduct(cardKey);
    if (result.ok && result.data.category === "gift_cards") {
      card = { product_id: result.data.id, name: result.data.name, currency: result.data.face_currency, values: result.data.denominations, range: result.data.range };
    }
  }
  const heading = headings[kind];

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/account/gifts" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900">
        <ChevronLeft className="size-4" aria-hidden="true" /> Gifts
      </Link>
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">{heading.title}</h1>
        <p className="mt-1 text-slate-600">{heading.lead}</p>
      </div>
      {!options?.available ? (
        <p className="rounded-3xl bg-white p-5 text-slate-600 ring-1 ring-slate-200/70">Gifts are not available here yet.</p>
      ) : (
        <>
          <nav aria-label="What to send" className="flex gap-2">
            {tabs.map(tab => (
              <Link
                key={tab.kind}
                href={`/account/gifts/new?kind=${tab.kind}`}
                aria-current={tab.kind === kind ? "page" : undefined}
                className={`min-h-10 rounded-full px-4 py-2 text-sm font-semibold ${tab.kind === kind ? "bg-navy-900 text-white" : "bg-white ring-1 ring-slate-200 hover:ring-slate-300"}`}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
          {kind === "gift_card" && !card ? (
            <p className="rounded-3xl bg-white p-5 text-slate-600 ring-1 ring-slate-200/70">
              Open the gift card you want to send and choose <strong>Send as a gift</strong>.{" "}
              <Link href="/account/catalog" className="font-semibold text-azure-500 hover:underline">
                Browse gift cards
              </Link>
            </p>
          ) : kind === "data" && !plans.length ? (
            <p className="rounded-3xl bg-white p-5 text-slate-600 ring-1 ring-slate-200/70">No data plans can be sent from here right now.</p>
          ) : (
            <SendGiftForm
              key={kind}
              kind={kind}
              networks={networks}
              plans={plans}
              card={card}
              country={country}
              currency={currency}
              balance={balance}
              maxDays={options.max_expiry_days}
              defaultDays={options.default_expiry_days}
              initialProduct={product}
            />
          )}
        </>
      )}
    </div>
  );
}
