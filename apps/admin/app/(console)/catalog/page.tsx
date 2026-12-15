"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Database, Globe2, Package, Search, Store } from "lucide-react";
import { ActionDialog, Badge, Button, Card, categoryName, DataTable, Dialog, errorMessage, FilterSelect, formatRelative, summariseOffers, ImageField, Input, LoadMore, Notice, PageHeader, StatCard, StatusBadge, Toggle, useDebouncedValue } from "@bitocard/admin-ui";
import { ProductPricingDialog } from "./product-pricing";
import { GiftCardRateDialog } from "./gift-card-rate";
import { AdminShell, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type AdminProduct,
  type GiftCardCategory,
  type GiftCardFacets,
  type GiftCardRedemptionChannel,
  productCategories,
  type ProductCategory,
  type SupplierOffer,
  useCountriesQuery,
  useGiftCardCountriesQuery,
  useGiftCardFacetsQuery,
  useProductsInfiniteQuery,
  useSetProductListingMutation,
  useSuppliersQuery,
  useUpdateProductMutation,
} from "@bitocard/api-client/admin";
import { healthOf, SupplierHealth } from "./supplier-health";

/** The product's own image, shown on storefronts instead of the supplier's logo. */
function ProductImage({ product, editable }: { product: AdminProduct; editable: boolean }) {
  const [update, state] = useUpdateProductMutation();
  const [image, setImage] = useState(product.image_url ?? "");
  const changed = image.trim() !== (product.image_url ?? "");
  return (
    <div className="space-y-3 rounded-xl border border-line p-4">
      <ImageField
        label="Product image"
        realm="admin"
        purpose="product_image"
        targetId={product.key}
        value={image}
        onChange={setImage}
        disabled={!editable}
        hint={product.logo_url ? "Replaces the supplier's logo on storefronts. Remove it to go back to the supplier's." : "Shown on storefronts."}
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {state.error ? <span className="mr-auto text-sm text-red-700">{errorMessage(state.error)}</span> : null}
        <Button size="sm" disabled={!editable || !changed || (image.trim() !== "" && !image.trim().startsWith("https://"))} loading={state.isLoading} onClick={() => update({ id: product.id, image_url: image.trim() || null })}>
          Save image
        </Button>
      </div>
    </div>
  );
}

function GiftCardClassification({ product, facets, editable }: { product: AdminProduct; facets?: GiftCardFacets; editable: boolean }) {
  const [update, state] = useUpdateProductMutation();
  const [primary, setPrimary] = useState<GiftCardCategory | "">(product.gift_card_primary_category ?? "");
  const [categories, setCategories] = useState<GiftCardCategory[]>(product.gift_card_categories);
  const [channels, setChannels] = useState<GiftCardRedemptionChannel[]>(product.gift_card_redemption_channels);
  const [countries, setCountries] = useState(product.gift_card_countries.join(", "));
  const toggle = <T extends string>(values: T[], value: T) => values.includes(value) ? values.filter(item => item !== value) : [...values, value];
  const countryCodes = countries.split(",").map(value => value.trim().toUpperCase()).filter(Boolean);
  const validCountries = countryCodes.every(value => /^[A-Z]{2}$/.test(value));
  return (
    <div className="space-y-4 rounded-xl border border-line p-4">
      <div>
        <p className="font-semibold">Gift card classification</p>
        <p className="text-xs text-muted">Reviewed values are locked and supplier syncs cannot overwrite them.</p>
      </div>
      <label className="block text-sm font-semibold">
        Primary category
        <select value={primary} disabled={!editable} onChange={event => setPrimary(event.target.value as GiftCardCategory | "")} className="mt-1 min-h-11 w-full rounded-lg border border-line bg-white px-3 font-normal">
          <option value="">Not classified</option>
          {facets?.categories.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
        </select>
      </label>
      <fieldset>
        <legend className="text-sm font-semibold">Categories</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {facets?.categories.map(item => (
            <label key={item.code} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={categories.includes(item.code)} disabled={!editable} onChange={() => setCategories(value => toggle(value, item.code))} />
              {item.name}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold">Redemption</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {facets?.redemption_channels.map(item => (
            <label key={item.code} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={channels.includes(item.code)} disabled={!editable} onChange={() => setChannels(value => toggle(value, item.code))} />
              {item.name}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm font-semibold">
        Works in countries
        <Input value={countries} disabled={!editable} onChange={event => setCountries(event.target.value)} placeholder="GB, US" className="mt-1" />
        <span className="mt-1 block text-xs font-normal text-muted">Two-letter codes separated by commas. Leave empty for a global card.</span>
      </label>
      <div className="flex items-center justify-end gap-3">
        {state.error ? <span className="mr-auto text-sm text-red-700">{errorMessage(state.error)}</span> : null}
        <Button size="sm" disabled={!editable || !validCountries} loading={state.isLoading} onClick={() => update({ id: product.id, gift_card_primary_category: primary || null, gift_card_categories: categories, gift_card_redemption_channels: channels, gift_card_countries: countryCodes })}>
          Review and lock
        </Button>
      </div>
    </div>
  );
}

/**
 * One supplier's offer, as synced: every offer a supplier lists is available, and BitoCard routes each order to the
 * cheapest one automatically, so there is nothing to set here. Its price follows the pricing rules (Catalog > Pricing).
 */
function OfferRow({ offer }: { offer: SupplierOffer }) {
  return (
    <li className="space-y-1 rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          {offer.supplier} <span className="font-mono text-xs text-muted">{offer.sku}</span>
        </p>
        <StatusBadge status={offer.available ? "active" : "disabled"} label={offer.available ? "Available" : "No longer listed"} />
      </div>
      <p className="text-xs text-muted">
        {`Cost ${offer.cost_currency} × ${offer.cost_ratio}${offer.cost_fee_minor ? ` + ${offer.cost_fee_minor} fee` : ""}${offer.discount_bps ? ` · supplier commission ${offer.discount_bps / 100}%` : ""} · synced ${formatRelative(offer.synced_at)}`}
      </p>
      {offer.available ? null : <p className="text-xs text-muted">The supplier stopped listing it at its last sync; it comes back by itself if they list it again.</p>}
    </li>
  );
}

/**
 * Lists or unlists one product on bitocard.com, from its row (without opening the product). Listing opens its pricing
 * first, so whoever lists sees what it costs and what BitoCard makes; unlisting is immediate.
 */
function ListingButton({ product, editable, onPrice }: { product: AdminProduct; editable: boolean; onPrice: (product: AdminProduct) => void }) {
  const [update, state] = useUpdateProductMutation();
  // The button flips at once (optimistic); if the API refuses, it flips back and says so.
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        size="sm"
        variant={product.listed ? "secondary" : "primary"}
        disabled={!editable}
        onClick={event => {
          event.stopPropagation();
          if (product.listed) void update({ id: product.id, listed: false });
          else onPrice(product);
        }}
        aria-label={`${product.listed ? "Unlist" : "List"} ${product.name} on bitocard.com`}
      >
        {product.listed ? "Unlist" : "List"}
      </Button>
      {state.isError ? (
        <span role="alert" className="text-xs text-red-700" title={errorMessage(state.error)}>
          Not saved
        </span>
      ) : null}
    </span>
  );
}

type Listing = "" | "listed" | "unlisted";
/** Whether an enabled supplier offers the product now. */
type Supply = "" | "supplied" | "unsupplied";

export default function ProductsPage() {
  // useSearchParams needs a Suspense boundary (a supplier's card links here with ?supplier=<code>).
  return (
    <Suspense>
      <Products />
    </Suspense>
  );
}

function Products() {
  const admin = useAdmin();
  const params = useSearchParams();
  const linkedSupplier = params.get("supplier") ?? "";
  // The nightly sync's card links here with ?listed= and ?supplied=.
  const linkedListing: Listing = params.get("listed") === "true" ? "listed" : params.get("listed") === "false" ? "unlisted" : "";
  const linkedSupply: Supply = params.get("supplied") === "true" ? "supplied" : params.get("supplied") === "false" ? "unsupplied" : "";
  const [country, setCountry] = useState("");
  const [category, setCategory] = useState<"" | ProductCategory>("");
  const [giftCategory, setGiftCategory] = useState<GiftCardCategory | "">("");
  const [redeemable, setRedeemable] = useState<GiftCardRedemptionChannel | "">("");
  const [rating, setRating] = useState("");
  const [supplier, setSupplier] = useState(linkedSupplier);
  const [listing, setListing] = useState<Listing>(linkedListing);
  const [supply, setSupply] = useState<Supply>(linkedSupply);
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  const [open, setOpen] = useState<AdminProduct | null>(null);
  const [pricing, setPricing] = useState<AdminProduct | null>(null);
  const [bulk, setBulk] = useState<"list" | "unlist" | null>(null);
  // Products a bulk listing left unlisted because resellers would get no discount on them.
  const [blocked, setBlocked] = useState<{ product_id: string; name: string; country: string }[]>([]);
  const [setProductListing] = useSetProductListingMutation();
  const filter = {
    country: country || undefined,
    category: category || undefined,
    gift_category: giftCategory || undefined,
    redeemable: redeemable || undefined,
    rating_min: rating ? Number(rating) : undefined,
    supplier: supplier || undefined,
    listed: listing === "" ? undefined : listing === "listed",
    supplied: supply === "" ? undefined : supply === "supplied",
    q: q.length >= 2 ? q : undefined,
  };
  const products = useProductsInfiniteQuery(filter);
  const total = products.data?.pages[0]?.total ?? 0;
  const listedCount = products.data?.pages[0]?.listed ?? 0;
  const suppliers = useSuppliersQuery();
  const countries = useCountriesQuery();
  const giftCardCountries = useGiftCardCountriesQuery(undefined, { skip: category !== "gift_cards" });
  const giftCardFacets = useGiftCardFacetsQuery(undefined, { skip: category !== "gift_cards" && open?.category !== "gift_cards" });
  const countryOptions = category === "gift_cards" ? giftCardCountries.data?.data : countries.data?.data;
  const [updateProduct, productState] = useUpdateProductMutation();
  const rows = products.data?.pages.flatMap(page => page.data);
  const operator = can(admin, "operations");
  const current = open ? (rows?.find(row => row.id === open.id) ?? open) : null;

  const enabledSuppliers = suppliers.data?.data.filter(supplier => supplier.enabled) ?? [];
  const problems = suppliers.data?.data.filter(supplier => healthOf(supplier) === "degraded").length ?? 0;

  return (
    <AdminShell section="catalog" current="/catalog" crumbs={[{ label: "Catalog", href: "/catalog" }, { label: "Products" }]}>
      <PageHeader title="Product catalog" description="Products, the supplier offers behind them, and where they are sold. Suppliers sync their offers daily." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Products loaded" icon={<Package />} tone="pink" loading={products.isLoading} value={`${rows?.length ?? 0}${products.hasNextPage ? "+" : ""}`} />
        <StatCard label="Markets" icon={<Globe2 />} tone="blue" loading={countries.isLoading} value={countries.data?.data.length ?? 0} />
        <StatCard label="Suppliers switched on" icon={<Database />} tone="violet" loading={suppliers.isLoading} value={enabledSuppliers.length} />
        <StatCard label="Suppliers needing attention" icon={<AlertTriangle />} tone="amber" loading={suppliers.isLoading} value={problems} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-3">
            <FilterSelect
              id="country"
              label="Country"
              value={country}
              onChange={setCountry}
              options={[{ value: "", label: category === "gift_cards" ? "All gift card countries" : "All markets" }, ...(countryOptions?.map(item => ({ value: item.code, label: item.name })) ?? [])]}
            />
            <FilterSelect
              id="category"
              label="Category"
              value={category}
              onChange={value => {
                setCategory(value as "" | ProductCategory);
                setCountry("");
                setGiftCategory("");
                setRedeemable("");
                setRating("");
              }}
              options={[{ value: "", label: "All categories" }, ...productCategories.map(value => ({ value, label: categoryName(value) }))]}
            />
            {category === "gift_cards" ? (
              <>
                <FilterSelect id="gift-category" label="Gift card type" value={giftCategory} onChange={value => setGiftCategory(value as GiftCardCategory | "")} options={[{ value: "", label: "All gift card types" }, ...(giftCardFacets.data?.categories.map(item => ({ value: item.code, label: `${item.name} (${item.products})` })) ?? [])]} />
                <FilterSelect id="redeemable" label="Redeemable" value={redeemable} onChange={value => setRedeemable(value as GiftCardRedemptionChannel | "")} options={[{ value: "", label: "Any redemption method" }, ...(giftCardFacets.data?.redemption_channels.map(item => ({ value: item.code, label: item.name })) ?? [])]} />
                <FilterSelect id="rating" label="Rating" value={rating} onChange={setRating} options={[{ value: "", label: "Any rating" }, ...[4, 3, 2, 1].map(value => ({ value: String(value), label: `${value}+ stars` }))]} />
              </>
            ) : null}
            <FilterSelect
              id="supplier"
              label="Supplier"
              value={supplier}
              onChange={setSupplier}
              options={[{ value: "", label: "All suppliers" }, { value: "stock", label: "BitoCard stock" }, ...(suppliers.data?.data.map(item => ({ value: item.code, label: item.name })) ?? [])]}
            />
            <FilterSelect
              id="listing"
              label="On bitocard.com"
              value={listing}
              onChange={value => setListing(value as Listing)}
              options={[
                { value: "", label: "Listed or not" },
                { value: "listed", label: "Listed" },
                { value: "unlisted", label: "Not listed" },
              ]}
            />
            <FilterSelect
              id="supply"
              label="Supplied"
              value={supply}
              onChange={value => setSupply(value as Supply)}
              options={[
                { value: "", label: "Supplied or not" },
                { value: "supplied", label: "A supplier offers it" },
                { value: "unsupplied", label: "No supplier offers it" },
              ]}
            />
            <label className="relative flex min-w-56 flex-1 items-center">
              <span className="sr-only">Search products</span>
              <Search className="pointer-events-none absolute left-4 size-4 text-subtle" aria-hidden />
              <Input type="search" placeholder="Search products…" value={search} onChange={event => setSearch(event.target.value)} className="min-h-[3.75rem] rounded-2xl pl-11" />
            </label>
          </div>
          {productState.error ? <Notice tone="red">{errorMessage(productState.error)}</Notice> : null}
          {blocked.length ? (
            <Notice tone="red">
              {`${blocked.length.toLocaleString("en-GB")} ${blocked.length === 1 ? "product was" : "products were"} not listed because resellers would get no discount on them (no reseller discount share, or one the supplier's discount does not cover): `}
              {blocked
                .slice(0, 5)
                .map(item => `${item.name} (${item.country})`)
                .join(", ")}
              {blocked.length > 5 ? ` and ${(blocked.length - 5).toLocaleString("en-GB")} more` : ""}. Set a reseller discount share in Catalog &gt; Pricing rules, then list them again.
            </Notice>
          ) : null}
          {/* bitocard.com shows only listed products; resellers list for their own stores. */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-3">
            <p className="flex items-center gap-2 text-sm">
              <Store className="size-4 text-brand-600" aria-hidden />
              {products.isLoading ? (
                "Counting…"
              ) : (
                <span>
                  <span className="font-semibold">{total.toLocaleString("en-GB")}</span> {total === 1 ? "product" : "products"} ·{" "}
                  <span className="font-semibold">{listedCount.toLocaleString("en-GB")}</span> listed on bitocard.com
                </span>
              )}
            </p>
            {operator ? (
              <span className="flex flex-wrap gap-2">
                <Button size="sm" disabled={total === 0 || listedCount === total} onClick={() => setBulk("list")}>
                  {`List all ${(total - listedCount).toLocaleString("en-GB")}`}
                </Button>
                <Button size="sm" variant="secondary" disabled={listedCount === 0} onClick={() => setBulk("unlist")}>
                  {`Unlist all ${listedCount.toLocaleString("en-GB")}`}
                </Button>
              </span>
            ) : null}
          </div>
          <Card>
            <DataTable
              searchable={false}
              caption="Products"
              rows={rows}
              loading={products.isLoading}
              error={products.error ? errorMessage(products.error) : null}
              onRetry={products.refetch}
              rowKey={product => product.id}
              onRowClick={setOpen}
              empty="No products match. Sync a supplier to load its catalogue."
              columns={[
                {
                  key: "product",
                  header: "Product",
                  cell: product => (
                    <span className="flex min-w-0 items-center gap-3">
                      {product.image_url || product.card_url || product.logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- uploaded files and supplier logos on outside hosts
                        <img src={(product.image_url ?? product.card_url ?? product.logo_url)!} alt="" className="h-9 w-14 shrink-0 rounded-md border border-line bg-white object-contain" loading="lazy" />
                      ) : null}
                      <span className="min-w-0">
                        <span className="font-semibold">{product.name}</span>
                        <span className="block font-mono text-xs text-muted">{product.key}</span>
                      </span>
                    </span>
                  ),
                },
                { key: "category", header: "Category", cell: product => categoryName(product.category), hideOnMobile: true },
                { key: "market", header: "Market", cell: product => <Badge dot={false}>{product.country === "WW" ? "Worldwide" : product.country}</Badge> },
                {
                  key: "offers",
                  header: "Supplier offers",
                  cell: product => {
                    const available = product.offers.filter(offer => offer.available);
                    return available.length ? (
                      <span className="text-sm">{summariseOffers(available).join(", ")}</span>
                    ) : (
                      <StatusBadge status="in_review" label="No supplier offer" />
                    );
                  },
                },
                { key: "status", header: "Status", cell: product => <StatusBadge status={product.active ? "active" : "disabled"} label={product.active ? "Active" : "Hidden"} /> },
                {
                  key: "store",
                  header: "bitocard.com",
                  cell: product => (
                    <span className="flex flex-col items-start gap-1">
                      {product.listed ? <Badge tone="green" dot={false}>Listed</Badge> : null}
                      <ListingButton product={product} editable={operator} onPrice={setPricing} />
                    </span>
                  ),
                },
              ]}
            />
            <LoadMore hasMore={products.hasNextPage} loading={products.isFetchingNextPage} onClick={() => products.fetchNextPage()} />
          </Card>
        </div>
        <SupplierHealth suppliers={suppliers.data?.data} />
      </div>

      <Dialog open={current !== null} onClose={() => setOpen(null)} title={current?.name ?? ""} description={current ? `${categoryName(current.category)} · ${current.country} · ${current.face_currency}` : undefined}>
        {current ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-canvas px-4 py-3">
              <span className="text-sm">
                <span className="font-semibold">Sold to resellers</span>
                <span className="block text-xs text-muted">Hidden products cannot be quoted.</span>
              </span>
              <Toggle label="Product active" checked={current.active} disabled={!operator || productState.isLoading} onChange={active => updateProduct({ id: current.id, active })} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-canvas px-4 py-3">
              <span className="text-sm">
                <span className="font-semibold">Listed on bitocard.com</span>
                <span className="block text-xs text-muted">BitoCard&apos;s store shows only listed products. Resellers list for their own stores.</span>
              </span>
              <Toggle label="Listed on bitocard.com" checked={current.listed} disabled={!operator || productState.isLoading} onChange={listed => updateProduct({ id: current.id, listed })} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-canvas px-4 py-3">
              <span className="text-sm">
                <span className="font-semibold">Pricing</span>
                <span className="block text-xs text-muted">What each supplier charges, the rule that applies and what BitoCard makes per sale.</span>
              </span>
              <Button size="sm" variant="secondary" onClick={() => setPricing(current)}>
                Price
              </Button>
            </div>
            <ProductImage key={`${current.id}:${current.image_url ?? ""}`} product={current} editable={operator} />
            {current.category === "gift_cards" ? <GiftCardClassification key={`${current.id}:${current.gift_card_classification_status ?? ""}`} product={current} facets={giftCardFacets.data} editable={operator} /> : null}
            <ul className="space-y-3">
              {current.offers.map(offer => (
                <OfferRow key={offer.id} offer={offer} />
              ))}
            </ul>
            {current.offers.some(offer => offer.available) ? (
              <p className="text-xs text-muted">
                BitoCard routes each order to the cheapest available offer automatically. Gift cards sell to resellers at BitoCard’s markup; airtime, data, bills and pay-TV at face value, the supplier’s
                discount split between resellers and BitoCard (Catalog &gt; Pricing).
              </p>
            ) : (
              <Notice tone="amber" title="No supplier offers this now">
                No supplier lists this product at the moment, so it cannot be sold (resellers and bitocard.com do not show it). It sells again as soon as a supplier&apos;s next sync lists it.
              </Notice>
            )}
          </div>
        ) : null}
      </Dialog>

      {bulk ? (
        <ActionDialog
          open
          onClose={() => setBulk(null)}
          title={bulk === "list" ? "List on bitocard.com" : "Unlist from bitocard.com"}
          description={
            bulk === "list"
              ? `Every product matching the filters (${(total - listedCount).toLocaleString("en-GB")} not yet listed) will show on bitocard.com where it is on sale. Resellers' stores are not affected.`
              : `Every listed product matching the filters (${listedCount.toLocaleString("en-GB")}) will be taken off bitocard.com. Resellers' stores are not affected.`
          }
          confirmLabel={bulk === "list" ? "List them" : "Unlist them"}
          tone={bulk === "list" ? "primary" : "danger"}
          requireReason={false}
          onConfirm={async () => {
            const { q: words, ...rest } = filter;
            const result = await setProductListing({ listed: bulk === "list", filter: { ...rest, ...(words ? { q: words } : {}) } }).unwrap();
            setBlocked(result.blocked ?? []);
          }}
        />
      ) : null}
      {pricing ? (
        pricing.category === "gift_cards" ? (
          <GiftCardRateDialog key={pricing.id} product={pricing} open onClose={() => setPricing(null)} finance={can(admin, "finance")} operator={operator} />
        ) : (
          <ProductPricingDialog key={pricing.id} product={pricing} open onClose={() => setPricing(null)} finance={can(admin, "finance")} operator={operator} />
        )
      ) : null}
    </AdminShell>
  );
}
