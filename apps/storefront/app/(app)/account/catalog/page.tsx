import type { Metadata } from "next";
import Link from "next/link";
import { HandCoins, SlidersHorizontal, X } from "lucide-react";
import { giftCardCategories, giftCardRedemptionChannels, type GiftCardCategory, type GiftCardFacets, type GiftCardRedemptionChannel, type ProductCountry, type StoreBrand, type StoreList, type StoreProduct } from "@bitocard/api-client/storefront";
import { colors } from "@bitocard/ui/tokens";
import { appProductBase, Carousel, CarouselItem, SectionTitle } from "@/components/app/blocks";
import { giftCardGroup, sellCatalogHref } from "@/components/app/gift-card-actions";
import { MobileActions } from "@/components/app/mobile-actions";
import { BrandImage } from "@/components/store/brand-image";
import { ProductCard } from "@/components/store/product-card";
import { SubmitOnChange } from "@/components/store/submit-on-change";
import { airtimePool } from "@/lib/airtime";
import { query, storeApi } from "@/lib/api";
import { currentCustomer } from "@/lib/customer";
import { sellingOpenIn } from "@/lib/gift-card-sales";
import { inMarket } from "@/lib/market";
import { storeNavigation } from "@/lib/navigation";

export const metadata: Metadata = { title: "Catalog" };

type Search = { q?: string; group?: string; brand?: string; country?: string; gift_category?: string; redeemable?: string; rating_min?: string; sell?: string };

const products = async (params: Record<string, string | number | undefined>) => {
  const result = await storeApi<StoreList<StoreProduct>>(await inMarket(`/v1/store/products${query(params)}`));
  return result.ok ? result.data.data : [];
};

/** A filter chip: a link that keeps the other filters. */
function Chip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap ${active ? "bg-navy-900 text-white" : "bg-white text-navy-900 ring-1 ring-slate-200 hover:ring-slate-300"}`}
    >
      {children}
    </Link>
  );
}

/** A brand as a round logo tile with its name, filtering the catalogue by it. */
function BrandTile({ brand }: { brand: StoreBrand }) {
  return (
    <Link href={`/account/catalog?brand=${encodeURIComponent(brand.slug)}`} className="flex flex-col items-center gap-2 rounded-2xl p-2 text-center hover:bg-white">
      <span className="grid size-16 place-items-center overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70" style={brand.logo_url ? undefined : { backgroundColor: brand.color ?? colors.navy900 }}>
        {brand.logo_url ? (
          <BrandImage src={brand.logo_url} className="h-10 w-10 object-contain" fallback={<span className="font-extrabold text-navy-900">{brand.initials}</span>} />
        ) : (
          <span className="font-extrabold text-white">{brand.initials}</span>
        )}
      </span>
      <span className="line-clamp-2 text-xs font-semibold text-navy-900">{brand.name}</span>
    </Link>
  );
}

/**
 * The catalogue inside the account app. Without filters: a carousel of products per category group and a carousel of
 * brands, so a long catalogue stays easy to scan on a phone. With a search, group or brand: a grid of matches.
 */
export default async function CatalogPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { q = "", group = "", brand = "", country = "", gift_category = "", redeemable = "", rating_min = "", sell = "" } = await searchParams;
  const navigation = await storeNavigation();
  const groups = navigation.groups.filter(item => item.on_sale);
  const giftCards = group === giftCardGroup;
  const selectedCountry = /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : "";
  const giftCategory = giftCardCategories.includes(gift_category as GiftCardCategory) ? gift_category as GiftCardCategory : "";
  const redemption = giftCardRedemptionChannels.includes(redeemable as GiftCardRedemptionChannel) ? redeemable as GiftCardRedemptionChannel : "";
  const rating = /^[1-5]$/.test(rating_min) ? rating_min : "";
  const filtered = Boolean(q || group || brand || selectedCountry || giftCategory || redemption || rating);
  const href = (next: Search) => `/account/catalog${query({ q: next.q, group: next.group, brand: next.brand, country: next.country, gift_category: next.gift_category, redeemable: next.redeemable, rating_min: next.rating_min, sell: next.sell })}`;

  const [rails, brands, matches, giftCardCountries, giftCardFacets] = await Promise.all([
    filtered ? Promise.resolve([]) : Promise.all(groups.map(async item => ({ group: item, products: await products({ group: item.key, sort: "popular", limit: 12 }) }))),
    storeApi<StoreList<StoreBrand>>(await inMarket(`/v1/store/brands${query({ limit: 24 })}`)).then(result => (result.ok ? result.data.data : [])),
    filtered ? products({ q: q || undefined, group: group || undefined, brand: brand || undefined, country: selectedCountry || undefined, gift_category: giftCategory || undefined, redeemable: redemption || undefined, rating_min: rating || undefined, sort: "popular", limit: 60 }) : Promise.resolve([]),
    giftCards ? storeApi<StoreList<ProductCountry>>(await inMarket('/v1/store/gift-card-countries')).then(result => (result.ok ? result.data.data : [])) : Promise.resolve([]),
    giftCards ? storeApi<GiftCardFacets>(await inMarket('/v1/store/gift-card-facets')).then(result => (result.ok ? result.data : undefined)) : Promise.resolve(undefined),
  ]);
  const brandName = brand ? (brands.find(item => item.slug === brand)?.name ?? brand) : "";
  // Gift cards: Redeem gift card (top right) lists the same cards to choose one to sell, each opening on its Sell tab.
  const sellOpen = giftCards ? await sellingOpenIn((await currentCustomer())?.country) : false;
  const selling = sellOpen && sell === "1";
  // Mobile: the airtime exchange's tiles open once it is open, on bitocard.com only.
  const exchangeOpen = group === "mobile" ? Boolean((await airtimePool())?.open) : false;

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-extrabold tracking-tight">{selling ? "Redeem a gift card" : "Catalog"}</h1>
          <p className="mt-1 text-slate-600">
            {selling ? "Choose the card you have. You see what you get before you send it, and the money goes into your wallet once it is accepted." : "Everything you can buy, grouped to find it fast."}
          </p>
        </div>
        {selling ? (
          <Link href={href({ q, group, brand })} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 font-semibold text-navy-900 ring-1 ring-slate-200 hover:ring-slate-300">
            Back to buying
          </Link>
        ) : sellOpen ? (
          <Link href={sellCatalogHref} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-brand-500 px-4 font-semibold text-white hover:bg-brand-600">
            <HandCoins className="size-5" aria-hidden="true" />
            Redeem gift card
          </Link>
        ) : null}
      </div>


      {group === "mobile" ? <MobileActions exchangeOpen={exchangeOpen} /> : null}

      {giftCards && giftCardCountries.length ? (
        <form method="get" action="/account/catalog" className="group grid w-full grid-cols-1 gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 shadow-sm sm:grid-cols-2 sm:p-4 xl:grid-cols-4">
          <SubmitOnChange />
          <input type="hidden" name="group" value={group} />
          {q ? <input type="hidden" name="q" value={q} /> : null}
          {brand ? <input type="hidden" name="brand" value={brand} /> : null}
          {sell ? <input type="hidden" name="sell" value={sell} /> : null}
          <label className="min-w-0 text-sm font-semibold text-navy-900">
            Gift card country
            <select name="country" defaultValue={selectedCountry} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base font-normal shadow-xs transition focus:border-brand-400 focus:ring-3 focus:ring-pink-100 focus:outline-none sm:text-sm">
              <option value="">All countries</option>
              {giftCardCountries.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm font-semibold text-navy-900">
            Gift card type
            <select name="gift_category" defaultValue={giftCategory} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base font-normal shadow-xs transition focus:border-brand-400 focus:ring-3 focus:ring-pink-100 focus:outline-none sm:text-sm">
              <option value="">All Gift Cards</option>
              {giftCardFacets?.categories.filter(item => item.products > 0).map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm font-semibold text-navy-900">
            Redeemable
            <select name="redeemable" defaultValue={redemption} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base font-normal shadow-xs transition focus:border-brand-400 focus:ring-3 focus:ring-pink-100 focus:outline-none sm:text-sm">
              <option value="">Any method</option>
              {giftCardFacets?.redemption_channels.filter(item => item.products > 0).map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm font-semibold text-navy-900">
            Rating
            <select name="rating_min" defaultValue={rating} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base font-normal shadow-xs transition focus:border-brand-400 focus:ring-3 focus:ring-pink-100 focus:outline-none sm:text-sm">
              <option value="">Any rating</option>
              {[4, 3, 2, 1].map(value => <option key={value} value={value}>{value}+ stars</option>)}
            </select>
          </label>
          <button type="submit" className="min-h-12 rounded-xl bg-navy-900 px-4 font-semibold text-white group-data-auto:hidden hover:bg-navy-800 sm:col-span-2 xl:col-span-4 inline-flex items-center justify-center gap-2"><SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />Apply filters</button>
        </form>
      ) : null}

      {filtered ? (
        <section aria-labelledby="results">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 id="results" className="text-xl font-extrabold tracking-tight">
              {q ? `Results for “${q}”` : brandName ? brandName : (groups.find(item => item.key === group)?.label ?? "Products")}
            </h2>
            {q ? (
              <Chip href={href({ group, brand, country: selectedCountry, gift_category: giftCategory, redeemable: redemption, rating_min: rating, sell })} active={false}>
                “{q}” <X className="size-4" aria-label="Clear search" />
              </Chip>
            ) : null}
            {brand ? (
              <Chip href={href({ q, group, country: selectedCountry, gift_category: giftCategory, redeemable: redemption, rating_min: rating, sell })} active={false}>
                {brandName} <X className="size-4" aria-label="Clear brand" />
              </Chip>
            ) : null}
          </div>
          {matches.length ? (
            <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
              {matches.map(product => (
                <li key={product.id}>
                  <ProductCard product={product} base={appProductBase} search={selling ? "?sell=1" : ""} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-3xl bg-white p-6 text-slate-600 ring-1 ring-slate-200/70">
              Nothing matches yet.{" "}
              <Link href="/account/catalog" className="font-semibold text-azure-500 hover:underline">
                See everything
              </Link>
            </p>
          )}
        </section>
      ) : (
        <>
          {brands.length ? (
            <section aria-labelledby="brands">
              <SectionTitle id="brands" title="Brands" />
              <Carousel label="Brands">
                {brands.map(item => (
                  <CarouselItem key={item.slug} width="w-24">
                    <BrandTile brand={item} />
                  </CarouselItem>
                ))}
              </Carousel>
            </section>
          ) : null}
          {rails
            .filter(rail => rail.products.length)
            .map(rail => (
              <section key={rail.group.key} id={rail.group.key} aria-labelledby={`rail-${rail.group.key}`} className="scroll-mt-24">
                <SectionTitle id={`rail-${rail.group.key}`} title={rail.group.label} href={href({ group: rail.group.key })} />
                <Carousel label={rail.group.label}>
                  {rail.products.map(product => (
                    <CarouselItem key={product.id}>
                      <ProductCard product={product} base={appProductBase} />
                    </CarouselItem>
                  ))}
                </Carousel>
              </section>
            ))}
          {rails.every(rail => !rail.products.length) ? <p className="rounded-3xl bg-white p-6 text-slate-600 ring-1 ring-slate-200/70">No products to show here.</p> : null}
        </>
      )}
    </div>
  );
}
