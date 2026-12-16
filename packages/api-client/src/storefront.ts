/**
 * BitoCard's own storefront (bitocard.com): the public `/v1/store` shapes and the home page layout, typed by hand
 * against the API presenters (`apps/api/src/storefront`). Types only, so the storefront's server code can use them
 * without the RTK Query client. Amounts are minor units.
 */

import { formatCurrency } from './money';

export { currencyDigits as moneyDigits, currencySymbol, formatCurrency, formatMoneyInput, moneyInputValue, parseMoney } from './money';

export type ProductCategory = 'gift_cards' | 'airtime' | 'data' | 'bills' | 'pay_tv' | 'software' | 'vpn' | 'rdp' | 'mobile_money';
export type GiftCardCategory = 'online_marketplaces' | 'travel' | 'food_groceries' | 'restaurants_delivery' | 'gaming' | 'gasoline_automotive' | 'transportation' | 'electronics' | 'fashion' | 'privacy_tools' | 'ai' | 'department_stores' | 'multi_brand' | 'entertainment' | 'music_streaming' | 'home_diy' | 'health_beauty' | 'sports_outdoors' | 'gifts_experiences' | 'kids' | 'crypto_payments' | 'app_stores_mobile' | 'books_learning';
export type GiftCardRedemptionChannel = 'online' | 'in_store' | 'app' | 'phone';
export const giftCardCategories = ['online_marketplaces', 'travel', 'food_groceries', 'restaurants_delivery', 'gaming', 'gasoline_automotive', 'transportation', 'electronics', 'fashion', 'privacy_tools', 'ai', 'department_stores', 'multi_brand', 'entertainment', 'music_streaming', 'home_diy', 'health_beauty', 'sports_outdoors', 'gifts_experiences', 'kids', 'crypto_payments', 'app_stores_mobile', 'books_learning'] as const satisfies readonly GiftCardCategory[];
export const giftCardRedemptionChannels = ['online', 'in_store', 'app', 'phone'] as const satisfies readonly GiftCardRedemptionChannel[];
export type GiftCardFacet = { code: string; name: string; products: number };
export type GiftCardFacets = { object: 'gift_card_facets'; categories: Array<GiftCardFacet & { code: GiftCardCategory }>; redemption_channels: Array<GiftCardFacet & { code: GiftCardRedemptionChannel }>; ratings: Array<{ minimum: number; products: number }>; unclassified: number };

export const categoryLabels: Record<ProductCategory, string> = {
  gift_cards: 'Gift cards',
  airtime: 'Airtime',
  data: 'Data',
  bills: 'Bills',
  pay_tv: 'Pay-TV',
  software: 'Software',
  vpn: 'VPN',
  rdp: 'RDP',
  mobile_money: 'Mobile money',
};

export type StoreBrand = {
  object: 'store_brand';
  slug: string;
  name: string;
  company: string | null;
  description: string | null;
  logo_url: string | null;
  image_url: string | null;
  color: string | null;
  /** Up to three letters to show when there is no logo (MTN, GP, AM). */
  initials: string;
  tags: string[];
  /** In brand lists: how many products, and whether featured. */
  products?: number;
  featured?: boolean;
};

export type StoreProduct = {
  object: 'store_product';
  id: string;
  key: string;
  name: string;
  category: ProductCategory;
  category_label: string;
  country: string;
  country_name: string;
  global: boolean;
  face_currency: string;
  denomination_type: 'fixed' | 'range';
  from: number;
  to: number;
  /** The face values in the signed-in customer's currency (asked with `currency`), or null. */
  price: StoreLocalPrice | null;
  description: string | null;
  gift_card_primary_category: GiftCardCategory | null;
  gift_card_categories: GiftCardCategory[];
  gift_card_redemption_channels: GiftCardRedemptionChannel[];
  gift_card_countries: string[];
  gift_card_redemption_scope: 'single_country' | 'multiple_countries' | 'global' | 'unknown' | null;
  rating: { average: number; count: number } | null;
  logo_url: string | null;
  brand: StoreBrand;
};

/**
 * A product's face values in the shopper's currency, at BitoCard's rate, rounded up to a whole unit. `rate` is the
 * shopper's minor units per face minor unit (a decimal string). What the customer pays is quoted at checkout.
 */
export type StoreLocalPrice = { currency: string; from: number; to: number; rate: string };

export type StoreProductDetail = StoreProduct & {
  denominations: number[] | null;
  range: { min: number; max: number } | null;
  recipient_type: string;
  redeem_instructions: string | null;
  other_countries: StoreProduct[];
  related: StoreProduct[];
};

/** `on_sale` is false for a category not open yet (listed only in the menu, with `products: 0`). */
export type StoreCategory = { object: 'store_category'; category: ProductCategory; label: string; group: string | null; icon_url: string | null; image_url: string | null; products: number; on_sale: boolean };
/** A market BitoCard has set up, or another country with products on sale; `products` may be 0. */
export type StoreCountry = { code: string; name: string; currency: string; products: number };
export type ProductCountry = { code: string; name: string };
/** Every menu group is always listed; `on_sale` is false until one of its categories has products on sale. */
export type StoreNavigationGroup = { key: string; label: string; on_sale: boolean; categories: StoreCategory[]; brands: StoreBrand[] };
export type StoreList<T> = { object: 'list'; data: T[]; has_more?: boolean; total?: number };

export type StoreSearch = {
  object: 'store_search';
  query: string;
  products: StoreProduct[];
  brands: StoreBrand[];
  categories: StoreCategory[];
  countries: StoreCountry[];
};

// -- Layout -----------------------------------------------------------------------------------------------------

/** Desktop has 12 columns, tablet 6, phones 1. `rows: 2` lets a section sit beside two stacked short ones. */
export type SectionSpan = { lg: 3 | 4 | 6 | 8 | 9 | 12; md: 3 | 6; rows: 1 | 2 };
type SectionBase = { id: string; span: SectionSpan; hidden: boolean };

export type HeroSection = SectionBase & { type: 'hero'; title: string; accent: string; subtitle: string; search: boolean; categoryChips: boolean };
export type ProductSource = 'trending' | 'top_selling' | 'new' | 'featured' | 'category' | 'brand' | 'manual';
export type ProductRailSection = SectionBase & {
  type: 'product_rail';
  title: string;
  subtitle: string;
  source: ProductSource;
  category?: ProductCategory;
  brand?: string;
  productKeys: string[];
  limit: number;
  filters: boolean;
  layout: 'cards' | 'list';
  viewAllHref?: string;
};
export type CategoryGridSection = SectionBase & { type: 'category_grid'; title: string; subtitle: string; categories: ProductCategory[] };
export type BrandGridSection = SectionBase & { type: 'brand_grid'; title: string; subtitle: string; tag: string; categories?: ProductCategory[]; limit: number };
export type PromoTheme = 'pink' | 'sky' | 'navy' | 'light' | 'sunset';
export type PromoIllustration = 'store' | 'gift' | 'globe' | 'none';
export type PromoSection = SectionBase & {
  type: 'promo';
  title: string;
  subtitle: string;
  body: string;
  bullets: string[];
  cta?: { label: string; href: string };
  imageUrl?: string;
  theme: PromoTheme;
  illustration: PromoIllustration;
};
export type TrustIcon = 'lock' | 'bolt' | 'card' | 'globe' | 'shield' | 'support' | 'gift' | 'phone' | 'coin' | 'chart' | 'clock' | 'star';
export type TrustBarSection = SectionBase & { type: 'trust_bar'; items: Array<{ icon: TrustIcon; title: string; body: string }> };

export type Section = HeroSection | ProductRailSection | CategoryGridSection | BrandGridSection | PromoSection | TrustBarSection;
export type SectionType = Section['type'];

// Reseller store templates' sections (bitocard.com's Storefront Manager offers the six above).
export type QuickBuyCategory = 'airtime' | 'data' | 'bills' | 'pay_tv' | 'mobile_money';
export type QuickBuySection = SectionBase & { type: 'quick_buy'; title: string; subtitle: string; categories: QuickBuyCategory[] };
export type ProductSpotlightSection = SectionBase & { type: 'product_spotlight'; title: string; subtitle: string; productKey: string; bullets: string[]; imageUrl?: string };
export type FeaturesSection = SectionBase & { type: 'features'; title: string; subtitle: string; items: Array<{ icon: TrustIcon; title: string; body: string }> };
export type FaqSection = SectionBase & { type: 'faq'; title: string; items: Array<{ question: string; answer: string }> };
// Resale shops (B2B reselling): BitoCard Shop suppliers' listings sold at the store's prices.
export type ListingRailSection = SectionBase & { type: 'listing_rail'; title: string; subtitle: string; source: 'newest' | 'price_low' | 'category'; category?: string; limit: number; viewAllHref?: string };
export type ListingGridSection = SectionBase & { type: 'listing_grid'; title: string; subtitle: string; category?: string; sort: 'newest' | 'price_asc' | 'price_desc'; limit: number };
export type ResaleCategoriesSection = SectionBase & { type: 'resale_categories'; title: string; subtitle: string; limit: number };
export type StoreSection = Section | QuickBuySection | ProductSpotlightSection | FeaturesSection | FaqSection | ListingRailSection | ListingGridSection | ResaleCategoriesSection;

export type ResalePhoto = { url: string; width: number | null; height: number | null };
/** Who supplies a resale listing: always shown with it, linking to their page on the store (`/suppliers/<id>`). */
export type ResaleSupplierLine = { id: string; name: string; member_since: string; badges: Array<'phone_confirmed' | 'id_checked'> };
/** A resale listing on sale on a Resale shop: the supplier's words and photos, the store's price, an approved note. */
export type ResaleStoreListing = {
  object: 'resale_store_listing';
  id: string;
  ref: number;
  slug: string;
  title: string;
  cover: ResalePhoto | null;
  photo_count: number;
  currency: string;
  price: number;
  condition: 'new' | 'used' | 'untested' | 'parts' | null;
  category: { slug: string; name: string } | null;
  area: { name: string; state: string | null } | null;
  delivery: 'none' | 'state' | 'nationwide';
  available: number;
  note: string | null;
  supplier: ResaleSupplierLine;
};
export type ResaleFeature = { key: string; name: string; unit: string | null; value: string | number | boolean | null };
export type ResaleStoreListingDetail = Omit<ResaleStoreListing, 'object'> & {
  object: 'resale_store_listing_detail';
  description: string | null;
  features: ResaleFeature[];
  photos: ResalePhoto[];
  video: { url: string; poster_url: string | null; duration_ms: number | null } | null;
  safety_checklist: string[];
  buyer_fee: number;
};
/** A supplier's page on a Resale shop: who they are and, when asked, one listing exactly as they wrote it (no price). */
export type ResaleStoreSupplier = ResaleSupplierLine & {
  object: 'resale_store_supplier';
  area: { name: string; state: string | null } | null;
  completed_sales: number;
  listings_here: number;
  listing: {
    ref: number;
    title: string;
    description: string | null;
    condition: string | null;
    category: { slug: string; name: string } | null;
    area: { name: string; state: string | null } | null;
    features: ResaleFeature[];
    photos: ResalePhoto[];
  } | null;
};
export type ResaleCategoryTile = { slug: string; name: string; count: number; cover: ResalePhoto | null };
export type ResaleStoreListingPage = { object: 'list'; data: ResaleStoreListing[]; total: number; offset: number; limit: number };
/** What a store's sitemap lists: the categories it has on sale and each listing. */
export type ResaleStoreSitemap = { object: 'resale_store_sitemap'; categories: string[]; listings: Array<{ ref: number; slug: string; updated_at: string; images: string[] }> };
export type StoreSectionType = StoreSection['type'];

/** A section as the home page returns it: with what it shows. */
export type ResolvedSection =
  | (HeroSection & { data: { featured: StoreBrand[]; listings?: ResaleStoreListing[]; categories?: ResaleCategoryTile[] } })
  | (ProductRailSection & { data: { products: StoreProduct[] } })
  | (CategoryGridSection & { data: { categories: StoreCategory[] } })
  | (BrandGridSection & { data: { brands: StoreBrand[] } })
  | (PromoSection & { data: null })
  | (TrustBarSection & { data: null })
  | (QuickBuySection & { data: { categories: Array<{ category: QuickBuyCategory; label: string; brands: StoreBrand[]; products: StoreProduct[] }> } })
  | (ProductSpotlightSection & { data: { product: StoreProductDetail | null } })
  | (FeaturesSection & { data: null })
  | (FaqSection & { data: null })
  | (ListingRailSection & { data: { listings: ResaleStoreListing[]; total: number } })
  | (ListingGridSection & { data: { listings: ResaleStoreListing[]; total: number } })
  | (ResaleCategoriesSection & { data: { categories: ResaleCategoryTile[] } });

// -- Store templates: how a reseller's store looks (`GET /v1/storefronts/:subdomain` `design`) ----------------------

export type StoreTemplateKey = 'all_in_one' | 'topups' | 'gift_cards' | 'single_product' | 'vpn_shop' | 'rdp_shop' | 'resale_shop';
export type StoreThemeColors = { primary: string; accent: string; background: string; surface: string; ink: string; muted: string; heroFrom: string; heroTo: string; heroInk: string };
export type StoreVariantStyle = {
  mode: 'light' | 'dark';
  hero: 'search' | 'gradient' | 'minimal' | 'quick_buy' | 'networks' | 'billers' | 'card_wall' | 'boutique' | 'neon' | 'spotlight' | 'split' | 'story' | 'shield' | 'devices' | 'tunnel' | 'desktop' | 'rack' | 'blueprint' | 'showroom' | 'shelf' | 'aisle';
  corners: 'sharp' | 'soft' | 'round';
  cards: 'flat' | 'raised' | 'outline' | 'glass';
  font: 'sans' | 'display' | 'mono' | 'serif';
  density: 'compact' | 'comfortable' | 'airy';
};
export type StoreDesign = { template: StoreTemplateKey; variant: string; theme: string; style: StoreVariantStyle; colors: StoreThemeColors };

export type StoreHome = {
  object: 'store_home';
  preview: boolean;
  /** False while the default layout is shown: nothing is published yet, or the page was taken offline. */
  published: boolean;
  version: number | null;
  published_at: string | null;
  sections: ResolvedSection[];
  navigation: StoreNavigationGroup[];
  countries: StoreCountry[];
};

/** Minor-unit digits as the store shows them (the API's `wholeCurrencies` too). */
const currencyDigits = (currency: string) => (['JPY', 'KRW', 'UGX', 'RWF', 'XOF', 'XAF'].includes(currency) ? 0 : 2);

/**
 * A face value of the product in the shopper's currency (`price`), converted the way the API does (its rate, rounded up
 * to a whole unit), or null when the product has no local price or is already in that currency.
 */
export function localFace(value: number, product: Pick<StoreProduct, 'face_currency' | 'price'>) {
  const price = product.price;
  if (!price || price.currency === product.face_currency) return null;
  const unit = 10 ** currencyDigits(price.currency);
  return { amount: Math.ceil((value * Number(price.rate)) / unit - 1e-9) * unit, currency: price.currency };
}

/**
 * A gift card's rate on the store (`/v1/store/products/:key/rate?country=`): what its customers pay per one unit of the
 * card's currency (`rate`, in minor units of `currency`, with fractions), and for each of its values, before any tax
 * added at checkout. `rate` is null where the card is not sold by rate here.
 */
export type StoreRate =
  | { object: 'store_rate'; rate: null }
  | { object: 'store_rate'; rate: number; currency: string; face_currency: string; values: Array<{ face_value: number; price: number }> };
export type StoreRateShown = Extract<StoreRate, { rate: number }>;

/** "₦1,724.32 per $1": a rate for one unit of the card's currency. */
export function formatRate(rate: StoreRateShown) {
  return `${formatCurrency(Math.round(rate.rate), rate.currency)} per ${formatFace(10 ** currencyDigits(rate.face_currency), rate.face_currency)}`;
}

/** What a value of the card costs at the rate, or null when the rate lists no price for it. */
export function ratePrice(rate: StoreRateShown | null | undefined, value: number) {
  const row = rate?.values.find(item => item.face_value === value);
  return row ? { amount: row.price, currency: rate!.currency } : null;
}

/** "$10", "₦1,000" or "GH₵5.50": a face value with its currency's sign (whole amounts without ".00"). */
export function formatFace(minor: number, currency: string) {
  return formatCurrency(minor, currency, { trim: true });
}

// -- Customers and checkout (M10b) -------------------------------------------------------------------------------

/** A way customers in a market can pay (`/v1/store/payment-methods?country=`). */
/** `networks`: the mobile money networks payers in the country can pay from (MTN, Telecel…); empty for cards and bank. */
export type StorePaymentMethod = { object: 'payment_method'; id: string; label: string; description: string; networks: string[] };
/** With wallets on (`wallet_required`) the only method is `wallet`: customers top their wallet up, then buy from it. */
export type StorePaymentMethods = { object: 'list'; mode: 'live' | 'test'; wallet_required?: boolean; data: StorePaymentMethod[] };

/** A customer's own bank account number: transfers into it top the wallet up. */
export type StoreReservedAccount = { object: 'reserved_account'; id: string; currency: string; bank_name: string; account_number: string; account_name: string };

/** A store customer's wallet in one market: spent only on the store's products, never withdrawn. */
export type StoreWallet = {
  object: 'customer_wallet';
  mode: 'live' | 'test';
  country: string;
  currency: string;
  /** Wallets are on for this store: purchases are paid only from the wallet. */
  enabled: boolean;
  balance: number;
  /** US dollar top-ups held before they can be spent (card and PayPal), and when the next joins `balance`. */
  on_hold?: number;
  on_hold_until?: string | null;
  top_up_methods: StorePaymentMethod[];
  reserved_accounts: StoreReservedAccount[];
  reserved_accounts_available: boolean;
  reserved_account_needs_bvn: boolean;
  /** Funded only by bank transfer to the customer's own account number (Nigeria and Ghana): no card or gateway top-up. */
  /** Funded through the customer's own account number (Nigeria and Ghana), with Paystack beside it in Nigeria. */
  static_account_funding?: boolean;
  static_account_only?: boolean;
  /** Opening the account number asks for the date of birth (`date_of_birth`, YYYY-MM-DD), and in Ghana a Ghanaian phone. */
  reserved_account_needs_birth_date?: boolean;
  /** Nigeria through Paystack: a bank account linked to the BVN, which Paystack validates the customer with first. */
  reserved_account_needs_bank_account?: boolean;
  /** Paystack's validation, while it is checked (`checking`) or after it was refused (`failed`, with its reason). */
  reserved_account_validation?: { status: 'checking' } | { status: 'failed'; reason: string } | null;
  reserved_account_needs_phone?: boolean;
  /** Every wallet: the customer's country's currency first (`primary`), then US dollars, then the ones they added. */
  wallets: StoreWalletSummary[];
};

/** One of the customer's wallets; `removable` while it is an added one with nothing in it. */
export type StoreWalletSummary = { currency: string; primary: boolean; balance: number; removable?: boolean };

/** A currency the customer could add as a wallet (`GET /v1/store/wallet/currencies`); `reason` while it cannot be. */
export type StoreWalletCurrencyOption = { object: 'wallet_currency_option'; currency: string; country: string; country_name: string; available: boolean; reason: string | null };

/** Money moved between two of the customer's wallets (`id` null for a preview). */
export type StoreWalletConversion = {
  object: 'wallet_conversion';
  mode: 'live' | 'test';
  from: { amount: number; currency: string };
  to: { amount: number; currency: string };
  rate: string;
  id: string | null;
  created_at: string | null;
};

/**
 * One network of the airtime exchange's pool, as everyone sees it (`GET /v1/store/airtime/pool`): what BitoCard holds
 * to sell now (`available`), what it bought and sold in all and in the last 24 hours, and its rates (basis points of
 * face value: what sellers get, what buyers pay). Amounts in minor units.
 */
export type StoreAirtimeNetwork = {
  object: 'airtime_network';
  network: string;
  name: string;
  open: boolean;
  sell_rate_bps: number;
  buy_rate_bps: number;
  min_amount: number;
  max_amount: number;
  available: number;
  bought_total: number;
  sold_total: number;
  bought_24h: number;
  sold_24h: number;
};

/** One of a customer's confirmed mobile numbers (up to five; one is the default). */
export type StoreCustomerPhone = { object: "customer_phone"; phone: string; default: boolean; verified_at: string };

/** `GET /v1/store/account/phones`: the confirmed numbers, the default first, and a number saved but not confirmed yet. */
export type StoreCustomerPhones = { object: "list"; data: StoreCustomerPhone[]; limit: number; default: string | null; unconfirmed: string | null };

export type StoreAirtimePool = {
  object: 'airtime_pool';
  country: string;
  currency: string | null;
  mode: 'live' | 'test';
  open: boolean;
  networks: StoreAirtimeNetwork[];
  totals: { available: number; bought_total: number; sold_total: number; bought_24h: number; sold_24h: number };
  updated_at: string | null;
};

export type StoreAirtimeSaleStatus = 'awaiting_transfer' | 'sent' | 'received' | 'credited' | 'expired' | 'cancelled' | 'not_received' | 'reversed';

/** `GET /v1/store/airtime/seller`: where the customer stands as a seller, and today's limit per network. */
export type StoreAirtimeSeller = {
  object: "airtime_seller";
  completed_sales: number;
  strikes: number;
  strike_limit: number;
  paused: boolean;
  strikes_expire_at: string | null;
  sold_today: number;
  networks: Array<{ network: string; new_seller: boolean; established_after: number; daily_limit: number; seller_daily: number }>;
};

/** A customer's airtime sold to BitoCard (AS-000123): where to send it while they still have to, then its progress. */
export type StoreAirtimeSale = {
  object: 'airtime_sale';
  id: string;
  number: string;
  mode: 'live' | 'test';
  network: string;
  amount: number;
  currency: string;
  rate_bps: number;
  payout: number;
  from_phone: string;
  status: StoreAirtimeSaleStatus;
  collector_number: string | null;
  transfer_steps: string | null;
  expires_at: string;
  sent_at: string | null;
  received_at: string | null;
  credit_at: string | null;
  credited_at: string | null;
  note: string | null;
  created_at: string;
};

export type StoreAirtimePurchaseStatus = 'paid' | 'delivering' | 'delivered' | 'refunded';

/** Airtime a customer bought from the pool (AP-000123). */
export type StoreAirtimePurchase = {
  object: 'airtime_purchase';
  id: string;
  number: string;
  mode: 'live' | 'test';
  network: string;
  phone: string;
  amount: number;
  currency: string;
  rate_bps: number;
  price: number;
  status: StoreAirtimePurchaseStatus;
  expires_at: string;
  delivered_at: string | null;
  refunded_at: string | null;
  note: string | null;
  created_at: string;
};

export type StoreAirtimePurchaseQuote = { object: 'airtime_purchase_quote'; network: string; amount: number; currency: string; rate_bps: number; price: number; phone: string; available: number };

/** A rate in basis points as a percentage of face value ("88%", "87.5%"). */
export const ratePercent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

/** What a seller's airtime sale is doing, in words. */
export type StoreBankDepositStatus = 'awaiting_payment' | 'sent' | 'credited' | 'rejected' | 'cancelled' | 'expired';

/** One of Golojan's bank accounts a customer can pay cash into, or transfer to, to top their wallet up. */
export type StoreDepositBankAccount = {
  object: 'deposit_bank_account';
  id: string;
  country: string;
  currency: string;
  bank_name: string;
  account_name: string;
  account_number: string;
  details: string | null;
};

/** `GET /v1/store/wallet/bank-deposits/options?currency=`: whether a wallet can be topped up by bank deposit, and where. */
/** A wallet's money that can be withdrawn (top-ups and sales past the payout hold; bonuses, spin rewards and refunds never). */
export type StoreWithdrawableWallet = {
  currency: string;
  balance: number;
  available: number;
  /** Top-ups and sales still inside the hold. */
  waiting: number;
  minimum: number;
  /** Tremendous takes this currency. */
  tremendous: boolean;
};

/** `GET /v1/store/wallet/withdrawals`: what can be withdrawn now, and why not (`blocked`: an API error code). */
export type StoreWithdrawals = {
  object: 'wallet_withdrawals';
  mode: 'live' | 'test';
  hold_days: number;
  tremendous_available: boolean;
  wallets: StoreWithdrawableWallet[];
  blocked: string | null;
};

/** Where withdrawals go: a Tremendous reward emailed to the customer's own confirmed address (`detail`, masked). */
export type StoreWithdrawalAccount = {
  object: 'wallet_payout_account';
  id: string;
  mode: 'live' | 'test';
  kind: 'tremendous';
  name: string;
  detail: string;
  account_name: string;
  payouts_available_from: string;
  ready: boolean;
  created_at: string;
};

export type StoreWithdrawal = {
  object: 'wallet_payout';
  id: string;
  mode: 'live' | 'test';
  status: 'pending' | 'processing' | 'paid' | 'failed';
  amount: number;
  currency: string;
  account: { kind: string; name: string; detail: string } | null;
  failure_reason: string | null;
  /** The reward's email once paid: SCHEDULED, PENDING, SUCCEEDED, FAILED, or CANCELED (the money returned). */
  delivery_status?: 'SCHEDULED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED' | null;
  delivery_label?: string | null;
  /** The email bounced: it can be sent again. */
  can_resend?: boolean;
  created_at: string;
  completed_at: string | null;
};

export type StoreBankDepositOptions = {
  object: 'bank_deposit_options';
  country: string;
  currency: string;
  available: boolean;
  accounts: StoreDepositBankAccount[];
  min_amount: number;
  window_hours: number;
};

/** A wallet top-up by bank deposit or transfer (BD-000123): pay, say so, then finance credits what arrived. */
export type StoreBankDeposit = {
  object: 'bank_deposit';
  id: string;
  number: string;
  mode: 'live' | 'test';
  status: StoreBankDepositStatus;
  currency: string;
  amount: number;
  credited_amount: number | null;
  /** Written on the deposit slip or as the transfer's description, so finance can find it. */
  reference: string;
  account: { bank_name: string; account_name: string; account_number: string; details: string | null };
  method: 'cash' | 'transfer' | null;
  sender_name: string | null;
  note: string | null;
  /** Why it was not credited, when rejected. */
  decision_note: string | null;
  expires_at: string;
  sent_at: string | null;
  decided_at: string | null;
  created_at: string;
};

export const bankDepositStatus: Record<StoreBankDepositStatus, string> = {
  awaiting_payment: 'Waiting for your payment',
  sent: 'Checking our bank',
  credited: 'Added to your wallet',
  rejected: 'Not credited',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export const airtimeSaleStatus: Record<StoreAirtimeSaleStatus, string> = {
  awaiting_transfer: 'Send the airtime',
  sent: 'Checking it arrived',
  received: 'Received: paying soon',
  credited: 'Paid to your wallet',
  expired: 'Expired',
  cancelled: 'Cancelled',
  not_received: 'Not received',
  reversed: 'Reversed by the network',
};

/** What a buyer's airtime purchase is doing, in words. */
export const airtimePurchaseStatus: Record<StoreAirtimePurchaseStatus, string> = {
  paid: 'Paid: sending soon',
  delivering: 'Being sent',
  delivered: 'Sent',
  refunded: 'Refunded',
};

/** What a wallet is called: "US dollar wallet", or "NGN wallet". */
export const walletName = (currency: string) => (currency === 'USD' ? 'US dollar wallet' : `${currency} wallet`);

/** Paying from the wallet: what each wallet would pay for a quote (converted at BitoCard's rate; `amount` null while unavailable). */
export type StoreWalletOption = { currency: string; amount: number | null; balance: number; enough: boolean };

export type StoreWalletTopUp = {
  object: 'customer_top_up';
  id: string;
  mode: 'live' | 'test';
  status: 'pending' | 'succeeded' | 'failed';
  source: 'checkout' | 'bank_transfer';
  amount: number;
  currency: string;
  method: { id: string; label: string };
  charged: { amount: number; currency: string } | null;
  checkout_url: string | null;
  failure_reason: string | null;
  created_at: string;
  completed_at: string | null;
};

export type StoreWalletTransaction = {
  object: 'wallet_transaction';
  id: string;
  /** customer_top_up, customer_deposit, wallet_purchase, checkout_refund, conversion, spin_exchange, welcome_bonus, top_up_bonus or referral_bonus. */
  type: string;
  description: string;
  /** Positive in, negative out. */
  amount: number;
  currency: string;
  checkout_id: string | null;
  top_up_id: string | null;
  /** A credited bank deposit, for its receipt. */
  bank_deposit_id?: string | null;
  created_at: string;
};

export type CheckoutStatus = 'awaiting_payment' | 'paid' | 'completed' | 'failed' | 'refund_pending' | 'refunded';

/** A delivered code, licence key or token: shown only on the customer's own order. */
export type StoreDelivery = { kind: string; code: string | null; pin: string | null; serial: string | null; details: Record<string, string> };

/** A customer's purchase: the payment, then the order placed once it is paid. Never shows costs or suppliers. */
/**
 * A customer's dispute about one of their orders, as the customer sees it: never staff notes, the store's report or its
 * recommendation. `escalated` means BitoCard is deciding it.
 */
export type StoreDispute = {
  object: 'dispute';
  id: string;
  reference: string;
  subject: string;
  topic: 'order' | 'payment' | 'funding' | 'trade' | 'other';
  status: 'open' | 'escalated' | 'resolved';
  checkout_id: string | null;
  outcome: 'resolved_by_reseller' | 'refunded_customer' | 'credited_reseller' | 'rejected' | 'chargeback_won' | 'chargeback_lost' | 'chargeback_accepted' | null;
  created_at: string;
  resolved_at: string | null;
  messages: Array<{ id: string; author: 'customer' | 'reseller' | 'bitocard' | 'system'; author_name: string | null; visibility: 'all'; body: string; created_at: string }>;
};

/** A customer's support ticket to their store, as they see it (never staff notes or staff names). */
export type StoreTicket = {
  object: 'support_ticket';
  id: string;
  reference: string;
  /** open: waiting for the store; pending: waiting for the customer; resolved. */
  status: 'open' | 'pending' | 'resolved';
  category: 'order' | 'payment' | 'account' | 'product' | 'technical' | 'other';
  subject: string;
  checkout_id: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  messages: Array<{ id: string; author: 'customer' | 'reseller' | 'bitocard' | 'bot' | 'system'; author_name: string | null; author_avatar_url: string | null; visibility: 'all'; body: string; body_html?: string | null; created_at: string }>;
};

/** The customer's (or visitor's) live chat with their store. */
export type StoreChat = {
  object: 'support_chat';
  id: string;
  /** bot: an assistant answers; waiting: for a person; with_staff: a person is answering; closed. */
  status: 'bot' | 'waiting' | 'with_staff' | 'closed';
  ticket_reference: string | null;
  created_at: string;
  closed_at: string | null;
  messages: StoreChatMessage[];
};
/** The store's chat assistant as customers see it. */
export type StoreAssistant = { name: string; avatar_url: string | null; greeting: string | null };
/** A photo or PDF sent in a chat (read through the store's own server). */
export type StoreChatAttachment = { id: string; name: string; content_type: 'image/jpeg' | 'image/png' | 'application/pdf'; size: number; width: number | null; height: number | null };
/** Messages carry who wrote them: the person answering by name, or the assistant by its name. */
export type StoreChatMessage = { id: string; author: 'customer' | 'reseller' | 'bitocard' | 'bot' | 'system'; author_name: string | null; author_avatar_url: string | null; body: string; attachments: StoreChatAttachment[]; created_at: string };
/** A signed-out visitor chatting with the store: the name and email they gave. */
export type StoreChatVisitor = { name: string; email: string };

export type StoreCheckout = {
  object: 'checkout';
  id: string;
  mode: 'live' | 'test';
  status: CheckoutStatus;
  product: { id: string; key: string; name: string; category: ProductCategory; brand: string };
  face_value: number;
  face_currency: string;
  quantity: number;
  amount: number;
  currency: string;
  /** Charged by the gateway in another currency (cards in US dollars where Stripe cannot take this one); null otherwise. */
  charged: { amount: number; currency: string } | null;
  tax: { name: string; amount: number } | null;
  method: StorePaymentMethod;
  checkout_url: string | null;
  recipient: Record<string, string> | null;
  gift_card_review: { rating: number; review: string | null; updated_at: string } | null;
  order: {
    id: string;
    status: 'processing' | 'completed' | 'failed' | 'refunded';
    receipt_number: string | null;
    completed_at: string | null;
    deliveries?: StoreDelivery[];
    redeem_instructions?: string | null;
  } | null;
  failure_reason: string | null;
  refunded_at: string | null;
  created_at: string;
  updated_at: string;
};

/** The customer's figures for their account home (`/v1/store/account/summary`). */
export type StoreCustomerSummary = {
  object: 'customer_summary';
  /** Spent on delivered orders, by currency (the currency with the most delivered orders first). */
  orders_total: Array<{ amount: number; currency: string }>;
  orders: { total: number; in_progress: number };
  delivered_this_month: number;
};

/** A period of the customer's report: since they joined, or the last 30 or 90 days or 12 months. */
export type StoreReportPeriod = 'all' | '30d' | '90d' | '12m';
export const storeReportPeriods: Array<{ key: StoreReportPeriod; label: string }> = [
  { key: 'all', label: 'All time' },
  { key: '12m', label: '12 months' },
  { key: '90d', label: '90 days' },
  { key: '30d', label: '30 days' },
];

/** The customer's own report (`/v1/store/account/report?period=`): their orders, spend, wallets and a chart. Amounts in minor units. */
export type StoreCustomerReport = {
  object: 'customer_report';
  period: { key: StoreReportPeriod; label: string; from: string; to: string; bucket: 'day' | 'month' };
  generated_at: string;
  mode: 'live' | 'test';
  customer: { name: string; email: string; country: string | null; currency: string; member_since: string };
  store: string;
  /** The customer's own currency: the chart, categories and average are in it. */
  currency: string;
  orders: { total: number; successful: number; in_progress: number; refunded: number; failed: number };
  /** Delivered as a share of the orders that ended, in basis points; null with none ended. */
  success_rate_bps: number | null;
  spent: Array<{ currency: string; amount: number }>;
  refunded: Array<{ currency: string; amount: number }>;
  average_order: { currency: string; amount: number } | null;
  first_order_at: string | null;
  last_order_at: string | null;
  wallet: {
    in: Array<{ currency: string; amount: number }>;
    out: Array<{ currency: string; amount: number }>;
    balances: Array<{ currency: string; amount: number }>;
    by_type: Array<{ label: string; direction: 'in' | 'out'; currency: string; amount: number; count: number }>;
  };
  categories: Array<{ category: string; label: string; count: number; amount: number; currency: string }>;
  top_products: Array<{ name: string; category: string; brand: string; count: number; amount: number; currency: string }>;
  /** Per day (`YYYY-MM-DD`) or month (`YYYY-MM`), quiet ones as zero; `spent` in the customer's currency. */
  series: Array<{ key: string; orders: number; successful: number; failed: number; refunded: number; spent: number }>;
  order_list: {
    total: number;
    data: Array<{ id: string; product: string; category: string; recipient: string | null; amount: number; currency: string; status: string; outcome: 'successful' | 'in_progress' | 'refunded' | 'failed'; created_at: string }>;
  };
  wallet_list: { total: number; data: Array<{ id: string; type: string; label: string; description: string; amount: number; currency: string; created_at: string }> };
};

/** How the store's customer account app looks (`/v1/store/app`): its menu on desktop. */
/** install_prompt: the store asks shoppers to install it as an app (BitoCard's own stores only, an admin switch). */
export type StoreApp = { object: 'store_app'; desktop_nav: 'rail' | 'bottom'; install_prompt: boolean };

/** Money in minor units (two decimal places) in a currency, for prices customers pay. */
export function formatPrice(minor: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: minor % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

/** VPN access an order bought, on its order page: never the supplier; the sign-in details are the order's delivery. */
export type StoreVpn = {
  object: 'vpn_subscription';
  id: string;
  status: 'provisioning' | 'active' | 'expired' | 'revoked' | 'suspended' | 'failed' | 'needs_review';
  term_days: number;
  devices: number;
  renews_automatically: false;
  starts_at: string | null;
  expires_at: string | null;
  ended_at: string | null;
  password_changed_at: string | null;
};

// -- Payouts to the customer's bank -------------------------------------------------------------------------------

/** `GET /v1/store/cash`: withdrawable money (minor units): what can be paid out now, and what waits for the payout hold. */
export type StoreP2pCash = { object: 'p2p_cash'; mode: 'live' | 'test'; currency: string; balance: number; held: number; available: number; hold_days: number; minimum: number };

export type StoreCustomerBankAccount = {
  object: 'customer_bank_account';
  id: string;
  mode: 'live' | 'test';
  currency: string;
  bank_name: string;
  account_number_last4: string;
  account_name: string;
  payouts_available_from: string;
  ready: boolean;
  created_at: string;
};

export type StoreCustomerPayout = {
  object: 'customer_payout';
  id: string;
  mode: 'live' | 'test';
  status: 'pending' | 'processing' | 'paid' | 'failed';
  amount: number;
  currency: string;
  bank_account: { bank_name: string; account_number_last4: string } | null;
  failure_reason: string | null;
  created_at: string;
  completed_at: string | null;
};

// -- Spin and win ---------------------------------------------------------------------------------------------------

/** Why a customer cannot spin (null when they can). */
export type StoreSpinBlock = 'not_enabled' | 'email_not_verified' | 'claimed_elsewhere';

/**
 * One of the wheel's 10 slots, clockwise from the top (index 0 first): `amount` in the market currency's minor units
 * (admins set each market's slots). `usd` is its rough US dollar worth, kept for older app builds.
 */
export type StoreSpinSegment = { index: number; amount: number; currency: string; usd: string };

/**
 * The customer's spins: what they have won so far and today's spins (up to `daily_limit` a day). The total and the
 * number of spins are never shown. `next_spin_at`: when they can spin again, while today's spins are used and some
 * remain; `finished` once they have had them all.
 */
export type StoreSpinAllowance = {
  /** What has been won so far, in `currency`'s minor units (the market's). */
  won: number;
  currency: string;
  /** @deprecated Its rough US dollar worth, for older app builds. */
  won_usd: string;
  spins_used: number;
  today_left: number;
  daily_limit: number;
  next_spin_at: string | null;
  finished: boolean;
};

/**
 * What the customer holds in spin rewards: `amount` in the market's `currency`, and `balances` every currency held
 * (rewards won before wins went local are in US dollars). Rewards are never withdrawn: they are moved into the store
 * wallet, in one of `exchange_currencies` (any other currency at BitoCard's wallet rate).
 */
export type StoreSpinRewardBalance = {
  amount: number;
  currency: string;
  balances: Array<{ currency: string; amount: number }>;
  /** @deprecated Their rough US dollar worth, for older app builds. */
  usd: string;
  exchange_currencies: string[];
};

/** A spin won: `amount` in `currency`'s minor units, `segment` where the wheel landed. */
export type StoreSpinWin = { id: string; number: number; amount: number; currency: string; usd: string; segment: number; created_at: string };

/** `GET /v1/store/spins`: the wheel, whether the customer can spin (and why not), their allowance and latest wins. */
export type StoreSpinRewards = {
  object: 'spin_rewards';
  mode: 'live' | 'test';
  enabled: boolean;
  reason: StoreSpinBlock | null;
  /** The market's currency: what the wheel pays in. */
  currency: string;
  /** Empty while the market's wheel is not set (Spin and win is then closed there). */
  segments: StoreSpinSegment[];
  /** Spins a day in the customer's market (admins set it per market). */
  daily_limit: number;
  /** Null until the first spin. */
  allowance: StoreSpinAllowance | null;
  recent: StoreSpinWin[];
  rewards: StoreSpinRewardBalance;
};

/** `POST /v1/store/spins`: the spin's outcome, decided by the server, and the allowance after it. */
export type StoreSpin = { object: 'spin'; id: string; number: number; segment: number; amount: number; currency: string; usd: string; allowance: StoreSpinAllowance };

/** `POST /v1/store/spins/exchange { preview: true }`: what the rewards are worth in a wallet's currency now. */
export type StoreSpinExchangePreview = {
  object: 'spin_exchange_preview';
  usd: string;
  currency: string;
  amount: number;
  /** "1" in the same currency, the conversion rate, or "mixed" when rewards in several currencies are moved. */
  rate: string;
  /** The rewards moved, per currency held. */
  from: Array<{ currency: string; amount: number }>;
};

/** `POST /v1/store/spins/exchange`: the rewards moved into the store wallet (`amount` in its minor units). */
export type StoreSpinExchange = Omit<StoreSpinExchangePreview, 'object'> & { object: 'spin_exchange'; id: string; created_at: string };

/** Signed-out Customer Catcher state. The opaque claim token is kept by the storefront server, never in this shape. */
export type StorePublicSpinRewards = Omit<StoreSpinRewards, 'object' | 'mode' | 'reason'> & {
  object: 'public_spin_rewards';
  reason: string | null;
  claim_expires_at: string;
};

export type StorePublicSpinResult = { spin: StoreSpin; status: StorePublicSpinRewards };

/** A saved visitor win shown once after sign-up/sign-in, or the reason it was invalidated. */
export type StorePublicSpinClaim = {
  object: 'public_spin_claim';
  status: 'active' | 'claimed' | 'invalidated' | 'expired';
  reason: string | null;
  message?: string | null;
  /** Active: what the visitor won, in `won_currency`'s minor units. Claimed: what was credited, in `currency`'s. */
  amount?: number;
  won_currency?: string;
  usd?: string;
  spins?: number;
  currencies?: Array<{ currency: string; amount: number }>;
  id?: string;
  currency?: string;
};

/** A gift card customers of BitoCard's own stores can sell, at its rate after BitoCard's margin (`GET /v1/store/gift-card-sales/offers`). */
export type GiftCardSellOffer = {
  id: string;
  name: string;
  /** The buyer's category for the card (Amazon, iTunes, Steam…): the Sell screen picks it first. */
  category?: string;
  /** The card's own country, null when it takes any. */
  country?: string | null;
  country_label?: string;
  /** How the card is taken: photos of a physical card, its code, or either. */
  form: "physical" | "ecode" | "both";
  /** The smallest and largest card value taken, in the card's own units. */
  minimum: number;
  maximum: number;
  /** The customer's wallet currency. */
  currency: string;
  /** What the customer gets per unit of the card's value, in minor units of `currency`. */
  rate: number;
  terms: string | null;
};

export type GiftCardSellOptions = {
  object: "gift_card_sell_options";
  available: boolean;
  /** Why selling is closed: country_unsupported, not_enabled, not_configured or not_sellable. */
  reason: string | null;
  currency: string | null;
  offers: GiftCardSellOffer[];
  count?: number;
};

export type GiftCardSaleQuote = { object: "gift_card_sale_quote"; offer_id: string; amount: number; currency: string; payout: number };

/** A gift card the customer sold: credited to their wallet once accepted, never before. */
export type GiftCardSale = {
  object: "gift_card_sale";
  id: string;
  number: string;
  mode: "live" | "test";
  status: "pending" | "completed" | "rejected" | "failed";
  card: { name: string; brand: string | null; brand_slug: string | null; country: string | null };
  form: "physical" | "ecode";
  amount: number;
  currency: string;
  /** What they were told they would get, and what they got (minor units). */
  quoted: number;
  paid: number | null;
  code_hint: string | null;
  photos: number;
  reason: string | null;
  created_at: string;
  decided_at: string | null;
};
