import Link from "next/link";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { giftCardCategories, giftCardRedemptionChannels, type GiftCardCategory, type GiftCardFacets, type GiftCardRedemptionChannel, type StoreCountry, type StoreList, type StoreNavigationGroup, type StoreProduct } from "@bitocard/api-client/storefront";
import { query, storeApi } from "@/lib/api";
import { inMarket } from "@/lib/market";
import { ProductCard } from "./product-card";
import { CategoryIcon, GroupIcon } from "./category-icon";
import { SubmitOnChange } from "./submit-on-change";

export const pageSize = 24;

export type CatalogueParams = { q?: string; country?: string; brand?: string; tag?: string; gift_category?: GiftCardCategory; redeemable?: GiftCardRedemptionChannel; rating_min?: string; sort?: string; page?: string };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Reads the catalogue filters from the address, ignoring anything malformed. */
export function readParams(search: Record<string, string | string[] | undefined>): CatalogueParams {
  const country = one(search.country)?.toLowerCase();
  const sort = one(search.sort);
  const page = one(search.page);
  const giftCategory = one(search.gift_category);
  const redeemable = one(search.redeemable);
  const rating = one(search.rating_min);
  return {
    q: one(search.q)?.trim().slice(0, 100) || undefined,
    country: country && /^([a-z]{2}|global)$/.test(country) ? country : undefined,
    brand: one(search.brand)?.slice(0, 80) || undefined,
    tag: one(search.tag)?.toLowerCase().slice(0, 40) || undefined,
    gift_category: giftCardCategories.includes(giftCategory as GiftCardCategory) ? giftCategory as GiftCardCategory : undefined,
    redeemable: giftCardRedemptionChannels.includes(redeemable as GiftCardRedemptionChannel) ? redeemable as GiftCardRedemptionChannel : undefined,
    rating_min: rating && /^[1-5]$/.test(rating) ? rating : undefined,
    sort: sort === "name" || sort === "new" || sort === "rating" ? sort : undefined,
    page: page && /^\d{1,3}$/.test(page) && Number(page) > 1 ? page : undefined,
  };
}

/** A page of the catalogue: category or menu group, plus the filters in the address. */
export async function loadCatalogue(base: { category?: string; group?: string }, params: CatalogueParams) {
  const page = Number(params.page ?? 1);
  const result = await storeApi<StoreList<StoreProduct>>(
    await inMarket(`/v1/store/products${query({ ...base, q: params.q, country: params.country, brand: params.brand, tag: params.tag, gift_category: params.gift_category, redeemable: params.redeemable, rating_min: params.rating_min, sort: params.sort, limit: pageSize, offset: (page - 1) * pageSize })}`),
  );
  return { page, result };
}

/** The address for these filters with one changed (or removed with `undefined`); changing a filter goes back to page 1. */
export function hrefWith(path: string, params: CatalogueParams, change: Partial<CatalogueParams>) {
  const next = { ...params, page: undefined, ...change };
  return `${path}${query(next)}`;
}

/** A row of chips: one line scrolling sideways, edge to edge, on phones and tablets; wrapping beside the sidebar. */
const chipRow = "-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:pb-0 [&::-webkit-scrollbar]:hidden";

/** Fields at 16px on phones: iOS zooms the page into any smaller field when it is focused. */
const field = "min-h-11 w-full rounded-xl border border-slate-200 bg-white text-base text-navy-900 focus:border-pink-400 focus:ring-2 focus:ring-pink-100 focus:outline-none sm:text-sm";

/** Country and sort, with Apply (a plain form, so it works without script). `compact`: one row, labels for screen readers only. */
function Filters({ path, params, countries, giftCardFacets, compact = false }: { path: string; params: CatalogueParams; countries: StoreCountry[]; giftCardFacets?: GiftCardFacets; compact?: boolean }) {
  const label = compact ? "sr-only" : "mb-1 block font-semibold";
  return (
    // Compact: the two fields share the row, applying as soon as one changes; Apply shows only until script runs.
    <form method="get" action={path} className={compact ? "group grid grid-cols-2 gap-2" : "mt-6 grid gap-2"}>
      {compact ? <SubmitOnChange /> : null}
      {params.q ? <input type="hidden" name="q" value={params.q} /> : null}
      {params.brand ? <input type="hidden" name="brand" value={params.brand} /> : null}
      {params.tag ? <input type="hidden" name="tag" value={params.tag} /> : null}
      {params.gift_category ? <input type="hidden" name="gift_category" value={params.gift_category} /> : null}
      <label className="min-w-0 text-sm">
        <span className={label}>Country</span>
        <select name="country" defaultValue={params.country ?? ""} className={`${field} px-3`}>
          <option value="">All countries</option>
          <option value="global">Usable anywhere</option>
          {countries.map(item => (
            <option key={item.code} value={item.code.toLowerCase()}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {giftCardFacets ? (
        <label className="min-w-0 text-sm">
          <span className={label}>Redeemable</span>
          <select name="redeemable" defaultValue={params.redeemable ?? ""} className={`${field} px-3`}>
            <option value="">Any redemption method</option>
            {giftCardFacets.redemption_channels.filter(item => item.products > 0).map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
          </select>
        </label>
      ) : null}
      {giftCardFacets ? (
        <label className="min-w-0 text-sm">
          <span className={label}>Rating</span>
          <select name="rating_min" defaultValue={params.rating_min ?? ""} className={`${field} px-3`}>
            <option value="">Any rating</option>
            {[4, 3, 2, 1].map(value => <option key={value} value={value}>{value}+ stars</option>)}
          </select>
        </label>
      ) : null}
      <label className="min-w-0 text-sm">
        <span className={label}>Sort by</span>
        <select name="sort" defaultValue={params.sort ?? ""} className={`${field} px-3`}>
          <option value="">Most popular</option>
          <option value="name">Name</option>
          <option value="new">Newest</option>
          {giftCardFacets ? <option value="rating">Highest rated</option> : null}
        </select>
      </label>
      <button type="submit" className="min-h-11 rounded-xl bg-navy-900 px-4 font-semibold text-white group-data-auto:hidden hover:bg-navy-800 inline-flex items-center justify-center gap-2">
        <SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />Apply
      </button>
    </form>
  );
}

export function CatalogueView({
  path,
  title,
  description,
  params,
  groups,
  countries,
  active,
  page,
  result,
  banner,
  giftCardFacets,
}: {
  path: string;
  title: string;
  description: string;
  params: CatalogueParams;
  groups: StoreNavigationGroup[];
  countries: StoreCountry[];
  active?: string;
  /** The category's banner (Storefront > Categories), shown above the title. */
  banner?: string | null;
  giftCardFacets?: GiftCardFacets;
  page: number;
  result: Awaited<ReturnType<typeof loadCatalogue>>["result"];
}) {
  const products = result.ok ? result.data.data : [];
  const total = result.ok ? (result.data.total ?? products.length) : 0;
  const chips = [
    params.q ? { label: `“${params.q}”`, change: { q: undefined } } : null,
    params.country ? { label: params.country === "global" ? "Usable anywhere" : (countries.find(item => item.code.toLowerCase() === params.country)?.name ?? params.country.toUpperCase()), change: { country: undefined } } : null,
    params.brand ? { label: `Brand: ${params.brand}`, change: { brand: undefined } } : null,
    params.tag ? { label: params.tag.charAt(0).toUpperCase() + params.tag.slice(1), change: { tag: undefined } } : null,
    params.gift_category ? { label: giftCardFacets?.categories.find(item => item.code === params.gift_category)?.name ?? params.gift_category, change: { gift_category: undefined } } : null,
    params.redeemable ? { label: giftCardFacets?.redemption_channels.find(item => item.code === params.redeemable)?.name ?? params.redeemable, change: { redeemable: undefined } } : null,
    params.rating_min ? { label: `${params.rating_min}+ stars`, change: { rating_min: undefined } } : null,
  ].filter(Boolean) as Array<{ label: string; change: Partial<CatalogueParams> }>;

  return (
    <div className="grid gap-8 lg:grid-cols-[16rem_minmax(0,1fr)]">
      {/* The sidebar is for desktops; phones and tablets get the same choices under the title. */}
      <aside className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
        <nav aria-label="Catalogue">
          <Link href="/catalogs" aria-current={active === undefined ? "page" : undefined} className={`block rounded-lg px-3 py-2 font-semibold ${active === undefined ? "bg-pink-50 text-brand-600" : "text-navy-900 hover:bg-slate-50"}`}>
            Everything
          </Link>
          {groups.map(group => {
            const href = `/catalogs/${group.categories.length === 1 ? group.categories[0].category : group.key}`;
            const current = path === `/catalogs/${group.key}`;
            return (
              <div key={group.key} className="mt-3">
                {/* Compact: the group's name (no icon), linking to the whole group, then its categories. */}
                <Link
                  href={href}
                  aria-current={current ? "page" : undefined}
                  className={`block rounded-md px-2 py-1 text-sm font-bold ${current ? "text-brand-600" : "text-navy-900 hover:text-brand-600"}`}
                >
                  {group.label}
                </Link>
                <ul className="mt-0.5 ml-2 border-l border-slate-200 pl-2">
                  {group.categories.map(category => (
                    <li key={category.category}>
                      <Link
                        href={`/catalogs/${category.category}`}
                        aria-current={active === category.category ? "page" : undefined}
                        className={`flex items-center justify-between rounded-md px-2 py-1 text-sm ${active === category.category ? "bg-pink-50 font-semibold text-brand-600" : "text-slate-600 hover:bg-slate-50 hover:text-navy-900"}`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <CategoryIcon category={category.category} iconUrl={category.icon_url} className="size-5 rounded" ink="text-slate-500" tile="bg-slate-100" />
                          {category.label}
                        </span>
                        <span className="text-xs text-slate-500">{category.on_sale ? category.products : 0}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {active === "gift_cards" && giftCardFacets ? (
            <div className="mt-5 border-t border-slate-200 pt-4">
              <p className="px-2 text-xs font-bold tracking-wide text-slate-500 uppercase">Gift card type</p>
              <ul className="mt-2 space-y-0.5">
                <li><Link href={hrefWith(path, params, { gift_category: undefined, sort: undefined })} className={`block rounded-md px-2 py-1.5 text-sm ${!params.gift_category && params.sort !== "new" ? "bg-slate-100 font-semibold text-navy-900" : "text-slate-600 hover:bg-slate-50"}`}>All Gift Cards</Link></li>
                <li><Link href={hrefWith(path, params, { gift_category: undefined, sort: "new" })} className={`block rounded-md px-2 py-1.5 text-sm ${params.sort === "new" && !params.gift_category ? "bg-slate-100 font-semibold text-navy-900" : "text-slate-600 hover:bg-slate-50"}`}>Recently Added</Link></li>
                {giftCardFacets.categories.filter(item => item.products > 0).map(item => (
                  <li key={item.code}><Link href={hrefWith(path, params, { gift_category: item.code, sort: undefined })} className={`flex justify-between rounded-md px-2 py-1.5 text-sm ${params.gift_category === item.code ? "bg-slate-100 font-semibold text-navy-900" : "text-slate-600 hover:bg-slate-50"}`}><span>{item.name}</span><span className="text-xs text-slate-400">{item.products}</span></Link></li>
                ))}
              </ul>
            </div>
          ) : null}
        </nav>
        <Filters path={path} params={params} countries={countries} giftCardFacets={giftCardFacets} />
      </aside>

      <div className="min-w-0">
        {banner ? (
          // The banner as background, darkened on the left behind the title.
          <header className="relative isolate overflow-hidden rounded-2xl bg-navy-900 shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element -- banners uploaded by admins, served from the storage CDN */}
            <img src={banner} alt="" className="absolute inset-0 -z-10 size-full object-cover object-right" />
            <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgba(7,15,76,.92),rgba(7,15,76,.7)_45%,rgba(7,15,76,.15)_75%)]" />
            <div className="flex min-h-36 max-w-xl flex-col justify-center px-5 py-6 sm:min-h-56 sm:px-10 sm:py-8">
              <h1 className="font-display text-[1.75rem] leading-tight font-extrabold tracking-tight text-white sm:text-5xl">{title}</h1>
              <p className="mt-1.5 text-sm text-white/80 sm:mt-2 sm:text-lg">{description}</p>
            </div>
          </header>
        ) : (
          <>
            <h1 className="font-display text-[1.75rem] leading-tight font-extrabold tracking-tight sm:text-4xl">{title}</h1>
            <p className="mt-1 text-sm text-slate-500 sm:text-base">{description}</p>
          </>
        )}
        <ul aria-label="Categories" className={`mt-4 lg:hidden ${chipRow}`}>
          {groups.map(group => {
            const href = `/catalogs/${group.categories.length === 1 ? group.categories[0].category : group.key}`;
            const current = path === href;
            return (
              <li key={group.key} className="shrink-0">
                <Link
                  href={href}
                  aria-current={current ? "page" : undefined}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border py-1 pr-3.5 pl-1.5 text-sm whitespace-nowrap ${current ? "border-brand-500 bg-pink-50 font-semibold text-brand-600" : "border-slate-200 bg-white text-slate-700"}`}
                >
                  <GroupIcon group={group} className="size-7" />
                  {group.label}
                </Link>
              </li>
            );
          })}
        </ul>
        {active === "gift_cards" && giftCardFacets ? (
          <ul aria-label="Gift card types" className={`mt-3 lg:hidden ${chipRow}`}>
            <li className="shrink-0"><Link href={hrefWith(path, params, { gift_category: undefined, sort: undefined })} className={`inline-flex min-h-10 items-center rounded-full border px-3 text-sm whitespace-nowrap ${!params.gift_category && params.sort !== "new" ? "border-navy-900 bg-navy-900 font-semibold text-white" : "border-slate-200 bg-white"}`}>All Gift Cards</Link></li>
            <li className="shrink-0"><Link href={hrefWith(path, params, { gift_category: undefined, sort: "new" })} className={`inline-flex min-h-10 items-center rounded-full border px-3 text-sm whitespace-nowrap ${params.sort === "new" && !params.gift_category ? "border-navy-900 bg-navy-900 font-semibold text-white" : "border-slate-200 bg-white"}`}>Recently Added</Link></li>
            {giftCardFacets.categories.filter(item => item.products > 0).map(item => <li key={item.code} className="shrink-0"><Link href={hrefWith(path, params, { gift_category: item.code, sort: undefined })} className={`inline-flex min-h-10 items-center rounded-full border px-3 text-sm whitespace-nowrap ${params.gift_category === item.code ? "border-navy-900 bg-navy-900 font-semibold text-white" : "border-slate-200 bg-white"}`}>{item.name}</Link></li>)}
          </ul>
        ) : null}
        <div className="mt-3 lg:hidden">
          <Filters path={path} params={params} countries={countries} giftCardFacets={giftCardFacets} compact />
        </div>
        {chips.length ? (
          <ul className="mt-4 flex flex-wrap gap-2" aria-label="Active filters">
            {chips.map(chip => (
              <li key={chip.label}>
                <Link href={hrefWith(path, params, chip.change)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-pink-50 px-3 text-sm font-semibold text-brand-600">
                  {chip.label}
                  <X className="size-4" aria-label="Remove" />
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-500" aria-live="polite">
            {result.ok ? `${total} ${total === 1 ? "product" : "products"}${params.q ? ` for “${params.q}”` : ""}` : "The catalogue is unavailable right now. Please try again shortly."}
          </p>
          {/* Search within this list; the other filters are kept. */}
          <form method="get" action={path} role="search" className="relative w-full sm:w-80">
            {params.country ? <input type="hidden" name="country" value={params.country} /> : null}
            {params.brand ? <input type="hidden" name="brand" value={params.brand} /> : null}
            {params.tag ? <input type="hidden" name="tag" value={params.tag} /> : null}
            {params.gift_category ? <input type="hidden" name="gift_category" value={params.gift_category} /> : null}
            {params.redeemable ? <input type="hidden" name="redeemable" value={params.redeemable} /> : null}
            {params.rating_min ? <input type="hidden" name="rating_min" value={params.rating_min} /> : null}
            {params.sort ? <input type="hidden" name="sort" value={params.sort} /> : null}
                  <label htmlFor="catalogue-search" className="sr-only">{`Search ${title.toLowerCase()}`}</label>
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              id="catalogue-search"
              type="search"
              name="q"
              defaultValue={params.q ?? ""}
              autoComplete="off"
              placeholder={`Search ${title.toLowerCase()}…`}
              className={`${field} pr-3 pl-10 placeholder:text-slate-400`}
            />
          </form>
        </div>
        {products.length ? (
          <ul className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3 2xl:grid-cols-4">
            {products.map(product => (
              <li key={product.id}>
                <ProductCard product={product} />
              </li>
            ))}
          </ul>
        ) : result.ok ? (
          <p className="mt-6 rounded-2xl border border-dashed border-slate-200 p-10 text-center text-slate-500">
            No products to show here.
          </p>
        ) : null}
        {result.ok && (page > 1 || result.data.has_more) ? (
          <nav aria-label="Pages" className="mt-8 flex items-center justify-between">
            {page > 1 ? (
              <Link href={`${path}${query({ ...params, page: page > 2 ? String(page - 1) : undefined })}`} className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 px-4 font-semibold hover:bg-slate-50">
                Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="text-sm text-slate-500">Page {page}</span>
            {result.data.has_more ? (
              <Link href={`${path}${query({ ...params, page: String(page + 1) })}`} className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 px-4 font-semibold hover:bg-slate-50">
                Next
              </Link>
            ) : (
              <span />
            )}
          </nav>
        ) : null}
      </div>
    </div>
  );
}
