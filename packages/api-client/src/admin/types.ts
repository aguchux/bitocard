/**
 * Response shapes of the admin API (`/v1/admin/...`). Admin endpoints are left out of the public OpenAPI document,
 * so these mirror the API presenters by hand; the API tests pin the presenters. Money is in integer minor units.
 */
export type Mode = 'test' | 'live';
export type List<T> = { object: 'list'; data: T[]; has_more?: boolean };

/** A country's sales tax. Live sales in its taxable categories need it confirmed (after tax advice). */
export type TaxRate = { object: 'tax_rate'; country: string; name: string; rate_bps: number; prices_include_tax: boolean; confirmed: boolean; updated_at: string };
export type Page = { limit?: number; starting_after?: string };

export const productCategories = ['gift_cards', 'airtime', 'data', 'bills', 'pay_tv', 'software', 'vpn', 'rdp', 'mobile_money'] as const;
export type ProductCategory = (typeof productCategories)[number];

export const adminRoles = ['super_admin', 'operations', 'finance', 'support'] as const;
export type AdminRole = (typeof adminRoles)[number];

// -- Sign-in -------------------------------------------------------------------------------------------------------

/**
 * `authenticator`: whether they use an authenticator app; `authenticator_required`: whether they must (Udozo's team
 * members other than super admins choose). Both are absent from BitoCard's API, where every admin has one.
 */
/** Udozo's API also names the admin apart (`first_name`, `last_name`, as on their ID) and says whether they confirmed it. */
type NamedApart = { first_name?: string; last_name?: string | null; name_confirmed?: boolean };

export type Admin = { object: 'admin'; id: string; name: string; email: string; /** Udozo's API: their profile photo, or null for their initials. */ avatar_url?: string | null; roles: AdminRole[]; authenticator?: boolean; authenticator_required?: boolean } & NamedApart;
/** `step_up_until`: sensitive and money actions are open on this session until then (after the authenticator code), else null. */
export type AdminSession = { object: 'admin_session'; admin: Admin; recovery_codes?: string[]; step_up_until?: string | null };
export type AdminStepUp = { object: 'admin_step_up'; step_up_until: string };
/** `mfa_optional`: setting the authenticator up can be skipped ("Not now", `mfa/skip`) and done later from their account. */
export type MfaChallenge = { object: 'mfa_challenge'; challenge_token: string; mfa_setup_required: boolean; mfa_optional?: boolean; expires_in: number };
/** 2-step verification turned on from the admin's account: the recovery codes, shown once. */
export type AdminAuthenticatorOn = { object: 'admin_authenticator'; authenticator: true; recovery_codes: string[] };
export type MfaSetup = { object: 'mfa_setup'; secret: string; otpauth_uri: string };
/** An emailed set-password link (admin:create or admin:reset-password), before it is used. */
export type AdminPasswordLink = { object: 'admin_password_link'; email: string; name: string; kind: 'create' | 'reset'; authenticator_set_up: boolean; expires_at: string } & NamedApart;
/** Sign-in step 1: `link_sent` when an address in ADMIN_SETUP_EMAILS was set up and emailed a set-password link. */
export type AdminSignInStart = { object: 'admin_sign_in'; next: 'password' | 'link_sent' };
export type AdminPasswordSet = { object: 'admin_password_set'; email: string; authenticator_reset: boolean };

// -- Overview and activity ----------------------------------------------------------------------------------------

export type SupplierHealth = 'operational' | 'degraded' | 'disabled';
export type Overview = {
  object: 'admin_overview';
  mode: Mode;
  days: number;
  from: string;
  to: string;
  currencies: string[];
  totals: Array<{ currency: string; gross: number; orders: number; previous_gross: number; previous_orders: number }>;
  series: Array<{ currency: string; points: Array<{ date: string; gross: number; orders: number }> }>;
  wallet_float: Array<{ currency: string; amount: number }>;
  /** Every market converted to USD (minor units, cents) at the latest reference rates, for reporting. */
  usd: {
    currency: 'USD';
    rates_as_of: string | null;
    /** Currencies left out because no exchange rate is stored for them. */
    unconverted: string[];
    total: { gross: number; orders: number; previous_gross: number; previous_orders: number };
    series: Array<{ date: string; gross: number; orders: number }>;
    wallet_float: number;
  };
  resellers: { active: number; pending: number; joined: number; previously_joined: number };
  attention: { orders_needing_review: number; orders_processing: number; verifications_in_review: number; supplier_problems: number };
  suppliers: Array<{ code: string; name: string; categories: ProductCategory[]; enabled: boolean; configured: boolean; health: SupplierHealth; last_synced_at: string | null; last_sync_error: string | null }>;
  recent_orders: Array<{
    id: string;
    receipt_number: string | null;
    reseller: { id: string; name: string };
    product: { name: string; category: ProductCategory; country: string };
    customer_reference: string | null;
    price: number;
    currency: string;
    status: OrderStatus;
    needs_review: boolean;
    created_at: string;
  }>;
};

export type AuditEntry = {
  object: 'audit_entry';
  id: string;
  action: string;
  target_type: string;
  target_id: string;
  actor: { id: string; name: string | null; email: string | null } | null;
  before: unknown;
  after: unknown;
  created_at: string;
};

// -- Resellers and identity checks --------------------------------------------------------------------------------

export type ResellerStatus = 'pending' | 'active' | 'suspended';
export type Plan = { object: 'plan'; code: string; name: string; price: { amount: number; currency: string; interval: string }; features: string[] };
/** Where a plan feature sits: on every plan (`free`) or on paid plans only (`premium`). */
/** Settings > Plans: every plan with its prices per market currency and features, and the feature catalogue. */
export type PlanSettings = {
  object: 'plan_settings';
  plans: Array<
    Plan & {
      description: string | null;
      /** The free plan: every reseller starts on it; never charged, hidden or deleted. */
      free: boolean;
      /** Resellers can choose it; a hidden plan keeps those on it but takes no one new. */
      available: boolean;
      /** Its place in the list, lowest first. */
      sort_order: number;
      /** BitoCard's margin on usage billed as it goes (AI replies beyond the allowance, mobile money deposit fees), in basis points. */
      usage_margin_bps: number;
      api_restrictions: string[];
      /** Resellers on the plan now. */
      resellers: number;
      /** How much the plan allows, per limit (null: unlimited). */
      limits: Record<string, number | null>;
      /** The limits the plan sets itself; the others have their default. */
      limits_set: string[];
      local_prices: Array<{
        currency: string;
        /** The markets that use the currency. */
        markets: string[];
        /** The fixed monthly price in minor units; null when the US dollar price is converted. */
        fixed: number | null;
        /** What a charge would take today (null without an exchange rate). */
        charged: number | null;
      }>;
    }
  >;
  groups: Array<{ code: string; name: string }>;
  /** Every feature a plan can include; each plan's `features` say which it has. `scope`: per store or per account. */
  features: Array<{ code: string; scope: 'store' | 'account'; group: string; name: string; description: string }>;
  /** Every limit a plan sets, with its default (null: unlimited) and the most it can be. */
  limits: Array<{ code: string; scope: 'store' | 'account'; group: string; name: string; unit: string; description: string; default: number | null; max: number }>;
};
export type UpdatePlanInput = { code: string; name?: string; description?: string | null; price_cents?: number; local_prices?: Record<string, number | null>; available?: boolean; sort_order?: number; usage_margin_bps?: number };
export type CreatePlanInput = { code: string; name: string; description?: string | null; price_cents: number; features?: string[]; available?: boolean };
export type ResellerSummary = { object: 'reseller'; id: string; name: string; country: string | null; status: ResellerStatus; verified_at: string | null; /** BitoCard: marked a test account by an admin. */ test_account?: boolean; /** Udozo only: BitoCard has no plans. */ plan?: string; created_at: string };
export type ResellerDetail = {
  object: 'reseller';
  id: string;
  name: string;
  country: string | null;
  status: ResellerStatus;
  verified_at: string | null;
  verified_name: string | null;
  /** The mobile number the owner gave when opening the account (E.164), never confirmed; null when none. Missing on older API versions. */
  signup_phone?: string | null;
  /** BitoCard: sells as an individual or a business; a live account switched to business is paused until its KYB passes. */
  account_type?: 'individual' | 'business';
  paused_for_kyb?: boolean;
  /** The profile the reseller keeps (never checked). */
  business_profile?: { legal_name: string | null; address: string | null; phone: string | null; description: string | null };
  /** The registered business as KYB verified it. */
  verified_business?: { registered_name: string | null; registration_number: string | null; business_address: string | null; verified_at: string } | null;
  /** Udozo only: an admin let the reseller go live without the identity check (BitoCard always requires it). */
  identity_waiver?: { waived_at: string; waived_by: { id: string; name: string } | null; reason: string | null } | null;
  /** BitoCard: an admin marked it a test account (activated without the identity check, never moving money out). */
  test_account?: { marked_at: string; marked_by: { id: string; name: string } | null; reason: string | null } | null;
  /** Udozo only: BitoCard has no plans. */
  plan?: Plan;
  /** BitoCard: how many stores the reseller may run, their own ceiling (null: everyone's) and what applies now (null: no limit). */
  max_stores?: number | null;
  stores_allowed?: number | null;
  /** `two_step`: the member's two-step sign-in method, or null when off; `phone`: their confirmed primary mobile number. Missing on older API versions. */
  members: Array<{ user_id: string; name: string; email: string | null; role: string; two_step?: TwoStepMethod | null; phone?: string | null }>;
  /** `vpn_username_prefix`: what the store's VPN usernames start with; null for `bito`. */
  stores: Array<{ id: string; name: string; subdomain: string; status: string; vpn_username_prefix?: string | null }>;
  options: Record<string, { value: string; allowed: string[] } | unknown>;
  features: Record<string, boolean>;
  created_at: string;
};
/** One of a reseller's wallets (live): their country's currency, or `USD`; `wallets` lists both. */
export type ResellerWallet = Record<string, unknown> & {
  currency: string;
  available: number;
  wallets: Array<{ currency: string; primary: boolean; available: number; reserved: number }>;
};

export type VerificationStatus = 'in_progress' | 'approved' | 'declined' | 'in_review' | 'expired';
/** A quick email the team can send a reseller's owner; `suggested` says why it applies now, or null. */
export type ResellerQuickEmail = {
  key: string;
  kind: 'onboarding' | 'growth';
  label: string;
  description: string;
  subject: string;
  suggested: string | null;
  /** False where it cannot be sent to this reseller (the WhatsApp group email without a link for their market). */
  available?: boolean;
  unavailable_reason?: string | null;
  last_sent_at: string | null;
};
export type ResellerEmails = {
  object: 'reseller_emails';
  to: { name: string; email: string } | null;
  templates: ResellerQuickEmail[];
  sent: Array<{ object: 'reseller_email'; template: string | null; subject: string | null; to: string | null; sent_by: { name: string } | null; sent_at: string }>;
};

export type Verification = {
  object: 'verification';
  id: string;
  subject: 'reseller' | 'customer';
  reseller_id: string;
  reseller_name: string | null;
  mode: Mode;
  customer_reference: string | null;
  /** The store customer checked, where the reference is one (Udozo's API); null otherwise. */
  customer?: { id: string; name: string; email: string } | null;
  method: 'document' | 'bvn';
  provider: string;
  provider_reference: string;
  status: VerificationStatus;
  country: string;
  expected_name: string | null;
  verified_name: string | null;
  document_country: string | null;
  reason: string | null;
  consent_at: string;
  decided_by_id: string | null;
  decided_at: string | null;
  created_at: string;
};

// -- Orders -------------------------------------------------------------------------------------------------------

export type OrderStatus = 'processing' | 'completed' | 'failed' | 'refunded';
export type Order = {
  object: 'order';
  id: string;
  mode: Mode;
  status: OrderStatus;
  quote_id: string;
  product: { id: string; name: string; category: ProductCategory };
  face_value: number;
  face_currency: string;
  quantity: number;
  currency: string;
  wholesale: number;
  tax: number;
  charged: number;
  price: number;
  reseller_profit: number;
  recipient: Record<string, string> | null;
  customer_reference: string | null;
  failure_reason: string | null;
  receipt_number: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};
export type AdminOrder = Order & { reseller_id: string; needs_review: boolean; supplier: string };
/**
 * Whose account an order was placed from: the store customer who bought it at checkout, or the reseller account's
 * owner (their own systems or the API). `phone_verified` says whether the mobile was confirmed.
 */
export type AdminOrderAccount =
  | {
      kind: 'customer';
      id: string;
      name: string;
      email: string;
      phone: string | null;
      phone_verified: boolean;
      /** The store they bought from: bitocard.com (`house`) or a reseller's. */
      store?: { id: string; name: string; subdomain: string; house: boolean };
    }
  | { kind: 'reseller'; id: string; business: string; name: string; email: string; phone: string | null; phone_verified: boolean };

export type AdminOrderDetail = Order & {
  reseller_id: string;
  /** Who the order belongs to; BitoCard's own market accounts are `house`. */
  reseller?: { id: string; name: string; house: boolean; country: string | null; status: string } | null;
  needs_review: boolean;
  /** Null on API versions before it, or when the account cannot be found. */
  account?: AdminOrderAccount | null;
  /** `reported_cost`: what the supplier said it charged; `cost_mismatch`: it differs from `cost` (a changed discount or commission). */
  supplier: { code: string; reference: string; transaction_id: string | null; cost: number; currency: string; reported_cost: number | null; cost_mismatch: boolean };
  checks: number;
  next_check_at: string | null;
  /** A store customer paid for it at checkout: refunds go back to them, through how they paid. */
  checkout: {
    id: string;
    status: 'awaiting_payment' | 'paid' | 'completed' | 'failed' | 'refund_pending' | 'refunded';
    store_id: string;
    gateway: string;
    /** Paid into the reseller's own gateway account, not BitoCard's. */
    own_gateway: boolean;
    amount: number;
    currency: string;
    refund_attempts: number;
    refunded_at: string | null;
  } | null;
  /**
   * Payments into BitoCard's gateways a chargeback about this order could be against (finance records it from the
   * order's page): the checkout's own payment, or the buyer's top-ups of the 180 days before a wallet-paid order.
   * Never Stripe's (Stripe reports them) or a reseller's own gateway's.
   */
  chargeable_payments: Array<{ id: string; reference: string; purpose: 'wallet_top_up' | 'customer_top_up' | 'checkout'; gateway: string; amount: number; currency: string; paid_at: string | null; disputed: boolean }>;
  attempts: Array<{ supplier: string; reference: string; action: 'place' | 'check'; outcome: string; detail: string | null; at: string }>;
  /** Supplier notifications about this order (never their bodies). */
  notifications: Array<{ id: string; supplier: string; event_type: string | null; status: SupplierWebhookStatus; received_at: string }>;
  ledger: Array<{ type: string; reference: string; at: string; postings: Array<{ account: string; owner: string; currency: string; amount: number }> }>;
};

// -- Catalogue and suppliers --------------------------------------------------------------------------------------

export type SupplierStatus = 'mvp_live' | 'mvp_qualify' | 'pilot' | 'later' | 'backup';
export type Supplier = {
  object: 'supplier';
  code: string;
  name: string;
  /** Admin-only logo; never shown to customers. */
  logo_url: string | null;
  categories: ProductCategory[];
  coverage: string;
  status: SupplierStatus;
  enabled: boolean;
  configured: boolean;
  /** BitoCard's account is switched to the supplier's sandbox: tested only, never synced or used live. */
  sandbox: boolean;
  funding: {
    billing_model: string | null;
    currency: string | null;
    min_first_deposit_minor: number | null;
    min_top_up_minor: number | null;
    fees: string | null;
    refunds: string | null;
    resale_approved: boolean;
  };
  requires_ip_allowlist: boolean | null;
  notes: string | null;
  /** bitocard.com customers buying its products are asked for the identity check where the market requires it. */
  customer_verification: boolean;
  markets?: Array<{ country: string; category: ProductCategory; enabled: boolean }>;
  last_synced_at: string | null;
  last_sync_error: string | null;
  /** The latest chunked sync (Prestmit's whole catalogue, a chunk at a time): how far it got. Null for suppliers synced in one go. */
  sync_run?: SupplierSyncRun | null;
};
export type SupplierSyncRun = {
  /** What the chunks found so far, in words. */
  summary: string | null;
  status: 'running' | 'done' | 'failed';
  pages_done: number;
  pages_total: number | null;
  offers_saved: number;
  products_created: number;
  offers_withdrawn: number;
  error: string | null;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
};
export type SupplierOffer = {
  id: string;
  supplier: string;
  sku: string;
  cost_currency: string;
  cost_ratio: string;
  cost_fee_minor: number;
  discount_bps: number;
  priority: number;
  available: boolean;
  synced_at: string;
};
export type AdminProduct = {
  object: 'admin_product';
  id: string;
  key: string;
  category: ProductCategory;
  country: string;
  name: string;
  brand: string;
  /** From the supplier's catalogue. */
  logo_url: string | null;
  /** Set by an admin; shown instead of the supplier's logo. */
  image_url: string | null;
  face_currency: string;
  gift_card_primary_category: GiftCardCategory | null;
  gift_card_categories: GiftCardCategory[];
  gift_card_redemption_channels: GiftCardRedemptionChannel[];
  gift_card_countries: string[];
  gift_card_redemption_scope: 'single_country' | 'multiple_countries' | 'global' | 'unknown' | null;
  gift_card_classification_status: 'needs_review' | 'inferred' | 'reviewed' | null;
  rating: { average: number; count: number } | null;
  active: boolean;
  /** Shown on BitoCard's own store (bitocard.com). Resellers' catalogues are not affected. */
  listed: boolean;
  listed_at: string | null;
  /** An enabled supplier offered it at the last nightly sync, and since when that holds. */
  supplied: boolean;
  supplied_changed_at: string | null;
  /** The brand's gift card design (uploaded, registry or bundled), shown when the product has no image of its own. */
  card_url: string | null;
  offers: SupplierOffer[];
};
/** Admin product filters: a supplier's offers and BitoCard store listing among them. */
export type GiftCardCategory = 'online_marketplaces' | 'travel' | 'food_groceries' | 'restaurants_delivery' | 'gaming' | 'gasoline_automotive' | 'transportation' | 'electronics' | 'fashion' | 'privacy_tools' | 'ai' | 'department_stores' | 'multi_brand' | 'entertainment' | 'music_streaming' | 'home_diy' | 'health_beauty' | 'sports_outdoors' | 'gifts_experiences' | 'kids' | 'crypto_payments' | 'app_stores_mobile' | 'books_learning';
export type GiftCardRedemptionChannel = 'online' | 'in_store' | 'app' | 'phone';
export type GiftCardFacets = { object: 'gift_card_facets'; categories: Array<{ code: GiftCardCategory; name: string; products: number }>; redemption_channels: Array<{ code: GiftCardRedemptionChannel; name: string; products: number }>; ratings: Array<{ minimum: number; products: number }>; unclassified: number };
export type AdminProductFilter = { category?: ProductCategory; country?: string; gift_category?: GiftCardCategory; redeemable?: GiftCardRedemptionChannel; rating_min?: number; q?: string; supplier?: string; listed?: boolean; /** An enabled supplier offers it now (read live), or none does. */ supplied?: boolean };
export type ProductCountry = { code: string; name: string };
/** Products, with how many match the filters and how many of those are listed. */
export type AdminProductList = List<AdminProduct> & { total: number; listed: number };
/**
 * How BitoCard prices: `auto` (discount where the supplier gives one, else markup; local airtime, data, bills and
 * pay-TV are always discount), `discount` (the supplier's discount split: `reseller_share_bps` of it to resellers, the rest BitoCard's), `markup`
 * (`margin_bps` on supplier cost) or `fixed` (a wholesale price, for single-value products).
 */
export type PriceKind = 'auto' | 'discount' | 'markup' | 'fixed';
export type PricingRule = {
  object: 'pricing_rule';
  id: string;
  category: ProductCategory | null;
  country: string | null;
  supplier_code: string | null;
  product_id: string | null;
  kind: PriceKind;
  margin_bps: number;
  reseller_discount_bps: number;
  /** Discount: the resellers' part of the supplier's discount, out of 10,000 (BitoCard keeps the rest); null when not set (half). */
  reseller_share_bps: number | null;
  fixed_price: number | null;
  fixed_currency: string | null;
  updated_at: string;
};
export type PricingRuleInput = {
  category?: ProductCategory;
  country?: string;
  supplier_code?: string;
  product_id?: string;
  kind: PriceKind;
  margin_bps?: number;
  reseller_discount_bps?: number;
  reseller_share_bps?: number | null;
  fixed_price?: number;
  fixed_currency?: string;
};
/** The rule an offer resolved to, and its level. */
export type ResolvedPriceRule = {
  kind: PriceKind;
  level: 'product' | 'supplier' | 'category' | 'country' | 'general' | 'default';
  rule_id: string | null;
  margin_bps: number;
  reseller_discount_bps: number;
  /** Discount: the resellers' part of the supplier's discount, out of 10,000 (BitoCard keeps the rest); null when not set (half). */
  reseller_share_bps: number | null;
  fixed_price: number | null;
  fixed_currency: string | null;
};
/** How a product sells in a market: every supplier offer, BitoCard's discount from it and its profit per sale. */
export type AdminPricePreview = {
  object: 'admin_price_preview';
  product_id: string;
  country: string;
  currency: string;
  face_value: number;
  face_price: number;
  /** The face values to choose from (minor units of the product's face currency), or null for a range. */
  face_values: number[] | null;
  range: { min: number; max: number } | null;
  single_value: boolean;
  current: ResolvedPriceRule;
  trial: ResolvedPriceRule | null;
  offers: Array<{
    offer_id: string;
    supplier_code: string;
    supplier_name: string;
    /** The face value this offer was priced at: the one asked, or its own when it sells one value only. */
    face_value: number;
    /** That face value in the market's currency. */
    face_price: number | null;
    /** Sells the face value asked; only these can be used for it. */
    covers: boolean;
    /** What the supplier charges, in its own currency. */
    supplier_cost_original: number;
    supplier_currency: string;
    /** The same in the market's currency. */
    supplier_cost: number | null;
    supplier_discount_bps: number | null;
    rule: ResolvedPriceRule;
    scheme: 'discount' | 'markup' | null;
    sellable: boolean;
    reason:
      | 'not_offered'
      | 'category_off'
      | 'offer_unavailable'
      | 'supplier_off'
      | 'supplier_not_in_market'
      | 'supplier_domestic_only'
      | 'supplier_not_set_up'
      | 'cost_above_face_value'
      | 'price_below_cost'
      | 'no_exchange_rate'
      | 'not_priced'
      | null;
    /** Gift cards: what one unit of the card's currency costs BitoCard here, and BitoCard's rate to resellers (minor units of the market's currency). Missing on older API versions. */
    supplier_rate?: number | null;
    bitocard_rate?: number | null;
    wholesale: number | null;
    bitocard_profit: number | null;
    reseller_discount: number | null;
    chosen: boolean;
  }>;
  /** Why nothing can be sold in this market, in words. Missing on older API versions. */
  unavailable_reason?: string | null;
  /** Gift cards: sold by rate. Missing on older API versions and for other categories. */
  rate?: GiftCardRate | null;
};
/** A gift card's rate in one market: per unit of the card's currency, in the market's minor units. */
export type GiftCardRate = {
  face_currency: string;
  margin_bps: number;
  level: ResolvedPriceRule['level'];
  supplier_rate: number | null;
  bitocard_rate: number | null;
  values: Array<{ face_value: number; cost: number; wholesale: number; bitocard_profit: number }>;
};
export type AdminPricePreviewArgs = {
  product_id: string;
  country: string;
  face_value?: number;
  kind?: PriceKind;
  margin_bps?: number;
  reseller_discount_bps?: number;
  reseller_share_bps?: number | null;
  fixed_price?: number;
  fixed_currency?: string;
};

// -- Settings -----------------------------------------------------------------------------------------------------

export type SwitchRow = { object: 'switch'; key: string; scope: 'global' | 'country' | 'reseller'; country_code: string | null; reseller_id: string | null; enabled: boolean };
/** `default`: the switch's value where no admin has set it. */
export type Switches = List<SwitchRow> & { definitions: Record<string, { scopes: string[]; description: string; default: boolean; /** `market_and_reseller`: on only when switched on for both the reseller's market and the reseller. */ gate?: 'market_and_reseller' }> };
export type DvaGateway = 'flutterwave' | 'paystack';

export type Country = {
  object: 'country';
  code: string;
  name: string;
  currency: string;
  reseller_signup: boolean;
  reserved_accounts: boolean;
  dva_gateway_priority?: DvaGateway[];
  markup_cap_percent: number | null;
  payout_hold_days: number;
  min_withdrawal_minor: number;
  /** Who runs identity checks here: BitoCard Verify (Africa by default) or Didit. Missing on older API versions. */
  identity_provider?: IdentityProvider;
  sms_provider?: 'termii' | 'africas_talking' | null;
  /** Phone codes go through the first of these that is set up, then the next when one refuses. Empty: none here. */
  sms_providers?: Array<'termii' | 'africas_talking'>;
  /** Udozo: the second SMS provider, taking a code the first could not send, and resends. Missing on BitoCard's API. */
  sms_fallback_provider?: 'termii' | 'africas_talking' | null;
  /** Spin and win: spins per customer per day here (1 to 10). Missing on older API versions. */
  spin_daily_limit?: number;
  /** Spin and win: the wheel's 10 slots in the market's currency (minor units); empty while not set (closed here). */
  spin_slots?: number[];
  /** Spin and win: what each customer can win in all here (minor units); null while not set (closed here). */
  spin_total_minor?: number | null;
  /** Customer Catcher public page: signed-out spins enabled here, and its first-visit allowance. */
  public_spins_enabled?: boolean;
  public_spin_limit?: number;
  /** The two-step sign-in methods resellers based here may choose. Missing on older API versions. */
  reseller_two_step_methods?: TwoStepMethod[];
  /** The market’s reseller WhatsApp group invite link (admin only). Missing on older API versions. */
  whatsapp_group_url?: string | null;
  categories: Array<{ category: ProductCategory; enabled: boolean; customer_verification: boolean; taxable: boolean }>;
};

export type TwoStepMethod = 'authenticator' | 'email' | 'sms';

export type IdentityProvider = 'bitocard' | 'didit';

/** How an admin confirms a money action: their authenticator app (when set up), or the code emailed to them (always). */
export type ConfirmMethod = 'authenticator' | 'email';

/** Where a setting's value comes from: set in the admin app, the API's environment, the built-in default, or nowhere. */
export type IntegrationSource = 'admin' | 'environment' | 'default' | 'unset';
export type IntegrationField = {
  key: string;
  label: string;
  kind: 'text' | 'url' | 'email' | 'number' | 'flag' | 'data_plans';
  /** Secrets are write-only: `value` is always null and `hint` shows the last four characters. */
  secret: boolean;
  required: boolean;
  help: string | null;
  source: IntegrationSource;
  value: string | number | boolean | null;
  hint: string | null;
  updated_at: string | null;
};
export type Integration = {
  object: 'integration';
  id: string;
  name: string;
  description: string;
  status: 'connected' | 'incomplete' | 'not_connected';
  section: 'platform' | 'suppliers' | 'blockchain';
  /** False while the supplier's adapter is not built: credentials are saved for later and not used yet. */
  adapter_ready: boolean;
  /** The address to paste into the provider's dashboard, when it sends webhooks. */
  webhook_url: string | null;
  /** The Sandbox switch: true while BitoCard's account uses the provider's sandbox (tested only, never live); null without one. */
  sandbox: boolean | null;
  /** Whether Test connection can check the saved credentials. */
  testable: boolean;
  /** Resellers' own accounts: `available` once the adapter can take them, `enabled` when an admin allows it. */
  reseller_access: { available: boolean; enabled: boolean };
  /** Where to sign up with the provider and find the credentials. */
  links: Array<{ label: string; url: string }>;
  updated_at: string | null;
  fields: IntegrationField[];
};

/** The outcome of Test connection: the provider's sandbox or live address, as the Sandbox switch said. */
export type IntegrationTest = { object: 'integration_test'; integration: string; environment: 'live' | 'sandbox'; ok: boolean; message: string | null; tested_at: string };

export type SupplierWebhookStatus = 'received' | 'processed' | 'unmatched' | 'failed';
/** A notification a supplier sent (for example a Reloadly transaction status), and what became of it. */
export type SupplierWebhook = {
  object: 'supplier_webhook';
  id: string;
  supplier: string;
  /** A reseller's own connection it was sent to; null for BitoCard's own account. */
  connection_id: string | null;
  event_type: string | null;
  reference: string | null;
  supplier_transaction_id: string | null;
  order_id: string | null;
  status: SupplierWebhookStatus;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string | null;
  received_at: string;
  processed_at: string | null;
};
