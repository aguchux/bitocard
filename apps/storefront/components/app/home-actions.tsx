import Link from "next/link";
import { ArrowDownToLine, ArrowUpFromLine, ChevronRight, Gift, HandCoins, KeyRound, LayoutGrid, type LucideIcon, Server, ShieldCheck, Smartphone, Tv, Wifi, Zap } from "lucide-react";
import type { StoreNavigationGroup } from "@bitocard/api-client/storefront";
import { giftCardCount, giftCardGroup, sellCatalogHref } from "./gift-card-actions";

type Tint = "pink" | "blue" | "amber" | "violet" | "green" | "sky";
type Tile = { key: string; label: string; hint: string; href: string; icon: LucideIcon; tint: Tint; open: boolean };

/** Each tile's icon colours, as the app's Home has them. */
const tints: Record<Tint, string> = {
  pink: "bg-pink-100 text-pink-700",
  blue: "bg-blue-100 text-blue-700",
  amber: "bg-amber-100 text-amber-700",
  violet: "bg-violet-100 text-violet-700",
  green: "bg-emerald-100 text-emerald-700",
  sky: "bg-sky-100 text-sky-700",
};

/**
 * Home's "I want to", as the app's Home has it: Bito-Gift first (a wide tile: send airtime, data or a gift card as a
 * link to claim; "Send a gift" on a reseller's store, which never shows BitoCard's name), then a tile for every product:
 * buying airtime and data, selling and buying unused airtime, buying and selling gift cards, bills, TV, software, VPN,
 * RDP and all products. Three across on phones, four on tablets, six on desktops. An action not offered on the store is
 * left out; buying gift cards and All products always show.
 */
export function HomeActions({
  giftCards,
  groups = [],
  sellOpen,
  topUpOpen,
  exchangeOpen,
  giftsOpen = false,
  bitoGift = true,
}: {
  giftCards: StoreNavigationGroup | undefined;
  groups?: StoreNavigationGroup[];
  sellOpen: boolean;
  topUpOpen: boolean;
  exchangeOpen: boolean;
  giftsOpen?: boolean;
  bitoGift?: boolean;
}) {
  const count = giftCardCount(giftCards);
  const onSale = (key: string) => Boolean(groups.find(group => group.key === key)?.on_sale);
  const tiles: Tile[] = [
    { key: "airtime", label: "Buy airtime", hint: "Any number", href: "/account/topup", icon: Smartphone, tint: "pink", open: topUpOpen },
    { key: "data", label: "Buy data", hint: "Bundles for any number", href: "/account/topup?kind=data", icon: Wifi, tint: "blue", open: topUpOpen },
    { key: "sell-airtime", label: "Sell airtime", hint: "For wallet money", href: "/account/airtime/sell", icon: ArrowUpFromLine, tint: "amber", open: exchangeOpen },
    { key: "buy-gift-cards", label: "Buy gift cards", hint: count > 0 ? `${count.toLocaleString("en-GB")} cards` : "Local and international", href: `/account/catalog?group=${giftCardGroup}`, icon: Gift, tint: "violet", open: true },
    { key: "sell-gift-cards", label: "Sell gift cards", hint: "Paid once accepted", href: sellCatalogHref, icon: HandCoins, tint: "green", open: sellOpen },
    { key: "buy-unused-airtime", label: "Buy unused airtime", hint: "For less than its value", href: "/account/airtime/buy", icon: ArrowDownToLine, tint: "sky", open: exchangeOpen },
    { key: "bills", label: "Pay bills", hint: "Electricity and more", href: "/account/catalog?group=bills", icon: Zap, tint: "amber", open: onSale("bills") },
    { key: "tv", label: "Pay TV", hint: "Renew or change", href: "/account/catalog?group=bills&q=tv", icon: Tv, tint: "pink", open: onSale("bills") },
    { key: "software", label: "Software", hint: "Licences and keys", href: "/account/catalog?group=software", icon: KeyRound, tint: "violet", open: onSale("software") },
    { key: "vpn", label: "VPN", hint: "30 days, 10 devices", href: "/account/catalog?group=vpn", icon: ShieldCheck, tint: "blue", open: onSale("vpn") },
    { key: "rdp", label: "RDP", hint: "Remote desktops", href: "/account/catalog?group=rdp", icon: Server, tint: "green", open: onSale("rdp") },
    { key: "all", label: "All products", hint: "The whole catalogue", href: "/account/catalog", icon: LayoutGrid, tint: "sky", open: true },
  ];
  const giftName = bitoGift ? "Bito-Gift" : "Send a gift";

  return (
    <section aria-labelledby="home-actions">
      <h2 id="home-actions" className="mb-3 text-xl font-extrabold tracking-tight text-navy-900">
        I want to
      </h2>
      {giftsOpen ? (
        <Link href="/account/gifts/new" className="mb-3 flex items-center gap-4 rounded-3xl bg-gradient-to-r from-navy-900 to-brand-600 p-4 text-white transition hover:-translate-y-0.5 hover:shadow-md sm:p-5">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/15">
            <Gift className="size-6" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-lg font-extrabold">{giftName}</span>
            <span className="block text-sm text-white/80">Send airtime, data or a gift card as a link. They claim it in seconds.</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-white/70" aria-hidden="true" />
        </Link>
      ) : null}
      <ul aria-label="What you can do" className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-3 lg:grid-cols-6">
        {tiles
          .filter(tile => tile.open)
          .map(tile => (
            <li key={tile.key}>
              <Link href={tile.href} className="flex h-full min-h-28 flex-col items-center justify-center gap-2 rounded-2xl bg-white p-3 text-center ring-1 ring-slate-200/70 transition hover:-translate-y-0.5 hover:shadow-md">
                <span className={`grid size-11 place-items-center rounded-xl ${tints[tile.tint]}`}>
                  <tile.icon className="size-5" aria-hidden="true" />
                </span>
                <span className="text-sm font-semibold leading-tight text-navy-900">{tile.label}</span>
                <span className="hidden text-xs text-slate-500 sm:block">{tile.hint}</span>
              </Link>
            </li>
          ))}
      </ul>
    </section>
  );
}
