import Link from "next/link";
import { ChevronRight, Gift, PackageCheck, ReceiptText, ShoppingBag, UserPlus, Wallet } from "lucide-react";
import { formatFace, type StoreCheckout, type StoreCustomerSummary, type StoreList, type StoreProduct, type StoreSpinRewards } from "@bitocard/api-client/storefront";
import { CategoryEntry, ProductLine, SectionTitle, StatCard } from "@/components/app/blocks";
import { giftCardGroup } from "@/components/app/gift-card-actions";
import { HomeActions } from "@/components/app/home-actions";
import { SpinDialog } from "@/components/app/spin-dialog";
import { showSpin } from "@/lib/spin";
import { StatsSlider } from "@/components/app/stats-slider";
import { StatusPill } from "@/components/store/order-status";
import { airtimePool } from "@/lib/airtime";
import { storeApi } from "@/lib/api";
import { currentCustomer, customerApi } from "@/lib/customer";
import { sellingOpenIn } from "@/lib/gift-card-sales";
import { inMarket } from "@/lib/market";
import { storeNavigation } from "@/lib/navigation";
import { walletFor } from "@/lib/wallet";
import { usd } from "@/lib/referral-links";
import { currentPromotions } from "@/lib/referrals";
import { giftOptions } from "@/lib/gifts";
import { storeSubdomain } from "@/lib/store";

const date = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(iso));

/** A figure with the currency's own sign (₦31,363.50, GH₵50, KSh 200), short enough for a stat card. */
const amount = (minor: number, currency: string) => formatFace(minor, currency);

/** What the customer spent: one currency as is, several as the largest with a note. */
function spent(summary: StoreCustomerSummary | null) {
  const [first, ...rest] = summary?.orders_total ?? [];
  if (!first) return { value: "—", note: "Nothing bought yet" };
  return { value: amount(first.amount, first.currency), note: rest.length ? `+ ${rest.length} other ${rest.length === 1 ? "currency" : "currencies"}` : "On delivered orders" };
}

/**
 * Home: the customer's figures, gift cards and airtime and data to start from, the product groups, popular products and their latest orders.
 */
export default async function AccountHome({ searchParams }: { searchParams: Promise<{ spin?: string }> }) {
  const { spin } = await searchParams;
  const [navigation, summary, popular, recent, wallet, spins] = await Promise.all([
    storeNavigation(),
    customerApi<StoreCustomerSummary>("GET", "/v1/store/account/summary"),
    inMarket("/v1/store/products?sort=popular&limit=8").then(path => storeApi<StoreList<StoreProduct>>(path)),
    customerApi<StoreList<StoreCheckout>>("GET", "/v1/store/checkouts?limit=3"),
    walletFor(),
    customerApi<StoreSpinRewards>("GET", "/v1/store/spins"),
  ]);
  const customer = await currentCustomer();
  const [sellOpen, promotions, gifts, subdomain] = await Promise.all([sellingOpenIn(customer?.country), currentPromotions(customer?.country), giftOptions(), storeSubdomain()]);
  // bitocard.com only (currentPromotions is null on a reseller's store): invite friends while referrals pay.
  const referral = promotions?.referral ?? null;
  const giftsOpen = Boolean(gifts?.available);
  // bitocard.com's own gifts are Bitocard Gifts; a reseller's store never shows BitoCard's name.
  const bitoGift = !subdomain || subdomain === "bitocard";
  const giftName = bitoGift ? "Bitocard Gift" : "Send a gift";
  // The airtime exchange is bitocard.com's own, never a reseller's store.
  const exchangeOpen = Boolean((await airtimePool())?.open);
  const topUpOpen = Boolean(navigation.groups.find(group => group.key === "mobile")?.on_sale);
  const rewards = spins.ok ? spins.data : null;
  const figures = summary.ok ? summary.data : null;
  // Card widths: the next one peeks at every width; on desktops three and a quarter show (exactly three without a wallet).
  const statItem = wallet
    ? "w-[82%] shrink-0 snap-start sm:w-[60%] md:w-[calc((100%-1rem)/2.25)] lg:w-[calc((100%-3rem)/3.25)]"
    : "w-[82%] shrink-0 snap-start sm:w-[60%] md:w-[calc((100%-1rem)/2.25)] lg:w-[calc((100%-2rem)/3)]";
  const total = spent(figures);
  const products = popular.ok ? popular.data.data : [];
  const orders = recent.ok ? recent.data.data : [];

  return (
    <div className="space-y-8 sm:space-y-10">
      <h1 className="sr-only">Home</h1>

      {/* A sideways slider at every width with the next card peeking: one on phones, two on tablets, three on desktops
          (with arrows). Without a wallet the three figures fit across a desktop exactly. */}
      <section aria-label="Your figures">
        <StatsSlider>
          {wallet ? (
            <li className={statItem}>
              <Link href="/account/wallet" className="block h-full rounded-3xl">
                <StatCard icon={Wallet} tone="navy" label="Wallet balance" value={amount(wallet.balance, wallet.currency)} note={`${wallet.mode === "test" ? "Test money · " : ""}${wallet.enabled ? "Add funds" : "Spend what is left"}`} />
              </Link>
            </li>
          ) : null}
          <li className={statItem}>
            <Link href="/account/report" className="block h-full rounded-3xl">
              <StatCard icon={ShoppingBag} tone="pink" label="Orders total" value={total.value} note={total.note === "On delivered orders" ? "See your report" : total.note} />
            </Link>
          </li>
          <li className={statItem}>
            <Link href="/account/report" className="block h-full rounded-3xl">
              <StatCard icon={ReceiptText} tone="blue" label="Orders" value={String(figures?.orders.total ?? 0)} note={figures?.orders.in_progress ? `${figures.orders.in_progress} on the way` : "None on the way"} />
            </Link>
          </li>
          <li className={statItem}>
            <Link href="/account/report" className="block h-full rounded-3xl">
              <StatCard icon={PackageCheck} tone="green" label="Delivered this month" value={String(figures?.delivered_this_month ?? 0)} />
            </Link>
          </li>
        </StatsSlider>
      </section>

      {/* Spin and win, Invite friends and Bitocard Gift: one row of three on desktops, stacked on phones and tablets. */}
      {showSpin(rewards) || referral || giftsOpen ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {showSpin(rewards) ? (
            <section aria-label="Spin and win" className="min-w-0">
              <SpinDialog rewards={rewards} open={spin === "1"} />
            </section>
          ) : null}
          {referral ? (
            <section aria-label="Invite friends" className="min-w-0">
              <Link href="/account/profile/referrals" className="flex h-full items-center gap-4 rounded-3xl bg-pink-50 p-4 ring-1 ring-pink-100 hover:ring-pink-200 sm:p-5">
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white text-brand-500">
                  <UserPlus className="size-6" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-navy-900">Invite friends, earn {usd(referral.amount)} each</span>
                  <span className="block text-sm text-slate-600">You get it when they join and confirm their email.</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-slate-400" aria-hidden="true" />
              </Link>
            </section>
          ) : null}
          {giftsOpen ? (
            <section aria-label={giftName} className="min-w-0">
              <Link href="/account/gifts/new" className="flex h-full items-center gap-4 rounded-3xl bg-gradient-to-r from-navy-900 to-brand-600 p-4 text-white hover:shadow-md sm:p-5">
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/15">
                  <Gift className="size-6" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{giftName}</span>
                  <span className="block text-sm text-white/80">Send airtime, data or a gift card as a link.</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-white/70" aria-hidden="true" />
              </Link>
            </section>
          ) : null}
        </div>
      ) : null}

      <HomeActions giftCards={navigation.groups.find(group => group.key === giftCardGroup)} groups={navigation.groups} sellOpen={sellOpen} topUpOpen={topUpOpen} exchangeOpen={exchangeOpen} giftsOpen={giftsOpen} bitoGift={bitoGift} />

      <section aria-labelledby="shop">
        <SectionTitle id="shop" title="Shop by category" href="/account/catalog" />
        <ul className="grid gap-3 md:grid-cols-3 md:gap-4">
          {[...navigation.groups].sort((a, b) => Number(b.on_sale) - Number(a.on_sale)).map(group => (
            <li key={group.key}>
              <CategoryEntry group={group} />
            </li>
          ))}
        </ul>
      </section>

      {products.length ? (
        <section aria-labelledby="popular">
          <SectionTitle id="popular" title="Popular now" href="/account/catalog" />
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {products.map(product => (
              <li key={product.id}>
                <ProductLine product={product} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="recent">
        <SectionTitle id="recent" title="Recent orders" href={orders.length ? "/account/orders" : undefined} />
        {orders.length ? (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-3xl bg-white ring-1 ring-slate-200/70">
            {orders.map(order => (
              <li key={order.id}>
                <Link href={`/account/orders/${order.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{order.product.name}</span>
                    <span className="block text-sm text-slate-500">
                      {date(order.created_at)} · {amount(order.amount, order.currency)}
                    </span>
                  </span>
                  <StatusPill status={order.status} />
                  <ChevronRight className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-3xl bg-white p-5 text-slate-600 ring-1 ring-slate-200/70">
            Your orders show here.{" "}
            <Link href="/account/catalog" className="font-semibold text-azure-500 hover:underline">
              Find something to buy
            </Link>
          </p>
        )}
      </section>
    </div>
  );
}
