import { bitocardApi } from '../base';
import { type Patch, settleOptimistic } from '../optimistic';
import type {
  AdminOrder,
  AdminOrderDetail,
  AdminProduct,
  AdminProductFilter,
  AdminProductList,
  AdminSession,
  AdminStepUp,
  AuditEntry,
  Country,
  IdentityProvider,
  TwoStepMethod,
  Integration,
  IntegrationTest,
  List,
  MfaChallenge,
  MfaSetup,
  AdminAuthenticatorOn,
  AdminPasswordLink,
  AdminSignInStart,
  AdminPasswordSet,
  Mode,
  OrderStatus,
  Overview,
  Plan,
  CreatePlanInput,
  PlanSettings,
  PricingRule,
  PricingRuleInput,
  AdminPricePreview,
  AdminPricePreviewArgs,
  ProductCategory,
  ProductCountry,
  GiftCardFacets,
  GiftCardCategory,
  GiftCardRedemptionChannel,
  ResellerDetail,
  ResellerStatus,
  ResellerSummary,
  ResellerWallet,
  Supplier,
  SupplierWebhook,
  SupplierWebhookStatus,
  Switches,
  Verification,
  ResellerEmails,
  VerificationStatus,
  TaxRate,
  UpdatePlanInput,
} from './types';

export * from './types';

/** Drops empty values so query strings stay clean. */
const params = (values: Record<string, string | number | boolean | undefined | null>) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''));

/** Cursor pages: the next page starts after the last item, while the API says there is more. */
const cursorPages = {
  initialPageParam: '',
  getNextPageParam: (last: { data: Array<{ id: string }>; has_more?: boolean }) => (last.has_more ? last.data.at(-1)?.id : undefined),
};

/** Every admin endpoint, as RTK Query hooks. Mutations invalidate the lists and details they change. */
export const adminApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    // -- Sign-in ----------------------------------------------------------------------------------------------------
    adminSession: build.query<AdminSession, void>({ query: () => '/v1/admin/auth/session', providesTags: ['Session'] }),
    adminSignIn: build.mutation<MfaChallenge, { email: string; password: string }>({ query: body => ({ url: '/v1/admin/auth/signin', method: 'POST', body }) }),
    adminMfaSetup: build.mutation<MfaSetup, { challenge_token: string }>({ query: body => ({ url: '/v1/admin/auth/mfa/setup', method: 'POST', body }) }),
    adminMfaVerify: build.mutation<AdminSession, { challenge_token: string; code: string }>({
      query: body => ({ url: '/v1/admin/auth/mfa/verify', method: 'POST', body }),
      invalidatesTags: ['Session'],
    }),
    /** "Not now": signs in a team member who need not use an authenticator without setting one up. */
    adminMfaSkip: build.mutation<AdminSession, { challenge_token: string }>({
      query: body => ({ url: '/v1/admin/auth/mfa/skip', method: 'POST', body }),
      invalidatesTags: ['Session'],
    }),
    /** From their account: a new authenticator secret to scan, then its first code turns 2-step verification on. */
    adminAuthenticatorSetup: build.mutation<MfaSetup, void>({ query: () => ({ url: '/v1/admin/auth/authenticator/setup', method: 'POST' }) }),
    adminAuthenticatorConfirm: build.mutation<AdminAuthenticatorOn, { code: string }>({
      query: body => ({ url: '/v1/admin/auth/authenticator/confirm', method: 'POST', body }),
      invalidatesTags: ['Session', 'AdminTeam'],
    }),
    adminSignInStart: build.mutation<AdminSignInStart, { email: string }>({ query: body => ({ url: '/v1/admin/auth/start', method: 'POST', body }) }),
    adminForgotPassword: build.mutation<{ object: 'admin_password_reset_requested' }, { email: string }>({ query: body => ({ url: '/v1/admin/auth/password/forgot', method: 'POST', body }) }),
    adminPasswordLink: build.mutation<AdminPasswordLink, { token: string }>({ query: body => ({ url: '/v1/admin/auth/password-link', method: 'POST', body }) }),
    /** `name` on BitoCard's API; `first_name` and `last_name` on Udozo's. */
    adminCompletePasswordLink: build.mutation<AdminPasswordSet, { token: string; password: string; reset_authenticator?: boolean; name?: string; first_name?: string; last_name?: string }>({
      query: body => ({ url: '/v1/admin/auth/password-link/complete', method: 'POST', body }),
    }),
    /** Udozo's API, Your account: the admin's first and last name, as on their ID (saving confirms them). */
    adminUpdateProfile: build.mutation<AdminSession, { first_name: string; last_name: string }>({
      query: body => ({ url: '/v1/admin/auth/profile', method: 'PATCH', body }),
      invalidatesTags: ['Session', 'AdminTeam'],
    }),
    adminSignOut: build.mutation<void, void>({ query: () => ({ url: '/v1/admin/auth/signout', method: 'POST' }), invalidatesTags: ['Session'] }),
    /** Opens 5 minutes of sensitive and money actions on this session with the authenticator code. */
    adminStepUp: build.mutation<AdminStepUp, { code: string }>({ query: body => ({ url: '/v1/admin/auth/step-up', method: 'POST', body }), invalidatesTags: ['Session'] }),

    // -- Overview and activity --------------------------------------------------------------------------------------
    overview: build.query<Overview, { days: number; mode: Mode }>({ query: args => ({ url: '/v1/admin/overview', params: args }), providesTags: ['Overview'] }),
    activity: build.infiniteQuery<List<AuditEntry>, { target_type?: string; q?: string }, string>({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({ url: '/v1/admin/activity', params: params({ ...queryArg, limit: 50, starting_after: pageParam }) }),
      providesTags: ['Activity'],
    }),

    // -- Resellers and identity checks ------------------------------------------------------------------------------
    resellers: build.query<List<ResellerSummary>, { status?: ResellerStatus; country?: string; q?: string }>({
      query: args => ({ url: '/v1/admin/resellers', params: params(args) }),
      providesTags: result => [...(result?.data.map(reseller => ({ type: 'Reseller' as const, id: reseller.id })) ?? []), { type: 'Reseller', id: 'LIST' }],
    }),
    reseller: build.query<ResellerDetail, string>({ query: id => `/v1/admin/resellers/${id}`, providesTags: (_result, _error, id) => [{ type: 'Reseller', id }] }),
    resellerHistory: build.query<List<Omit<AuditEntry, 'id' | 'target_type' | 'target_id' | 'actor'> & { actor_id: string | null }>, string>({
      query: id => `/v1/admin/resellers/${id}/history`,
      providesTags: (_result, _error, id) => [{ type: 'Reseller', id }],
    }),
    updateReseller: build.mutation<ResellerDetail, { id: string; status?: ResellerStatus; plan?: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}`, method: 'PATCH', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity', 'Fee'],
    }),
    /** Operations: what a store's VPN usernames start with (`ada` gives `ada_7YUXFR`); null goes back to `bito`. Audited. */
    setStoreVpnPrefix: build.mutation<{ store_id: string; vpn_username_prefix: string | null; example: string }, { id: string; resellerId: string; prefix: string | null; reason: string }>({
      query: ({ id, prefix, reason }) => ({ url: `/v1/admin/stores/${id}/vpn-username-prefix`, method: 'PUT', body: { prefix, reason } }),
      invalidatesTags: (_result, _error, { resellerId }) => [{ type: 'Reseller', id: resellerId }, 'Activity'],
    }),
    /** Operations (BitoCard): how many stores the reseller may run; null follows everyone's ceiling. Audited. */
    setResellerStoreLimit: build.mutation<ResellerDetail, { id: string; max_stores: number | null; reason: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}/store-limit`, method: 'PUT', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, 'Activity'],
    }),
    /** Udozo operations: lets the reseller go live without the owner's identity check (activating at once if asked). Audited. */
    waiveResellerIdentity: build.mutation<ResellerDetail, { id: string; reason: string; activate?: boolean }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}/identity-waiver`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity'],
    }),
    /** Udozo operations: asks for the identity check again; an unverified active reseller goes back to pending. Audited. */
    removeResellerIdentityWaiver: build.mutation<ResellerDetail, { id: string; reason: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}/identity-waiver/remove`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity'],
    }),
    /** BitoCard operations: marks a test account, activated without the identity check but never moving money out. Audited. */
    markResellerTestAccount: build.mutation<ResellerDetail, { id: string; reason: string; activate?: boolean }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}/test-account`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity'],
    }),
    /** BitoCard operations: no longer a test account; an unverified active one goes back to pending. Audited. */
    unmarkResellerTestAccount: build.mutation<ResellerDetail, { id: string; reason: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}/test-account/remove`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity'],
    }),
    /** Operations: lifts a suspension (active again when verified, waived or a test account, else pending). Audited with the reason. */
    unsuspendReseller: build.mutation<ResellerDetail, { id: string; reason: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}/unsuspend`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity'],
    }),
    /** Operations: turns a team member's two-step sign-in off and signs them out everywhere (a lost phone). Audited with the reason. */
    resetMemberTwoStep: build.mutation<{ object: 'two_step_reset'; user_id: string }, { id: string; user: string; reason: string }>({
      query: ({ id, user, ...body }) => ({ url: `/v1/admin/resellers/${id}/members/${user}/two-step/reset`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }, 'Activity'],
    }),
    resellerWallet: build.query<ResellerWallet, string>({ query: id => `/v1/admin/resellers/${id}/wallet`, providesTags: (_result, _error, id) => [{ type: 'Reseller', id }] }),
    /** Every plan, hidden ones too (for choosing a reseller's plan and fee rules). */
    plans: build.query<List<PlanSettings['plans'][number]>, void>({
      query: () => '/v1/admin/plans',
      transformResponse: (settings: PlanSettings) => ({ object: 'list', data: settings.plans, has_more: false }),
      providesTags: ['Plan'],
    }),
    /** Settings > Plans: every plan with its prices per market currency and features, and the feature catalogue. */
    planSettings: build.query<PlanSettings, void>({ query: () => '/v1/admin/plans', providesTags: ['Plan'] }),
    /** Finance: name, description, US dollar price and fixed prices per currency (null goes back to converting). */
    updatePlan: build.mutation<Plan, UpdatePlanInput>({
      query: ({ code, ...body }) => ({ url: `/v1/admin/plans/${code}`, method: 'PATCH', body }),
      invalidatesTags: ['Plan', 'Reseller', 'Activity'],
    }),
    /** Finance: a new paid plan with its features. */
    createPlan: build.mutation<PlanSettings, CreatePlanInput>({
      query: body => ({ url: '/v1/admin/plans', method: 'POST', body }),
      invalidatesTags: ['Plan', 'Activity'],
    }),
    /** Finance: one feature on or off for one plan; resellers on it follow at once. */
    setPlanFeature: build.mutation<PlanSettings, { code: string; feature: string; enabled: boolean }>({
      query: ({ code, feature, enabled }) => ({ url: `/v1/admin/plans/${code}/features/${feature}`, method: 'PUT', body: { enabled } }),
      invalidatesTags: ['Plan', 'Reseller', 'Activity'],
    }),
    /** Finance: how much of a limit a plan allows (a number, null for unlimited, or `reset` to the default). */
    setPlanLimit: build.mutation<PlanSettings, { code: string; limit: string; value?: number | null; reset?: boolean }>({
      query: ({ code, limit, ...body }) => ({ url: `/v1/admin/plans/${code}/limits/${limit}`, method: 'PUT', body }),
      invalidatesTags: ['Plan', 'Reseller', 'Activity'],
    }),
    /** Finance: deletes a plan nobody is on. */
    deletePlan: build.mutation<PlanSettings, { code: string }>({
      query: ({ code }) => ({ url: `/v1/admin/plans/${code}`, method: 'DELETE' }),
      invalidatesTags: ['Plan', 'Activity'],
    }),

    verifications: build.infiniteQuery<List<Verification>, { status?: VerificationStatus; subject?: 'reseller' | 'customer'; reseller_id?: string }, string>({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({ url: '/v1/admin/verifications', params: params({ ...queryArg, limit: 50, starting_after: pageParam }) }),
      providesTags: [{ type: 'Verification', id: 'LIST' }],
    }),
    decideVerification: build.mutation<Verification, { id: string; decision: 'approved' | 'declined'; reason: string; verified_name?: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/verifications/${id}/decide`, method: 'POST', body }),
      invalidatesTags: [{ type: 'Verification', id: 'LIST' }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity'],
    }),

    /** Closes an unfinished check (or a provider's stuck in review) so its owner can start again from scratch. */
    cancelVerification: build.mutation<Verification, { id: string; reason: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/verifications/${id}/cancel`, method: 'POST', body }),
      invalidatesTags: [{ type: 'Verification', id: 'LIST' }, { type: 'Reseller', id: 'LIST' }, 'Overview', 'Activity'],
    }),

    /** Quick and custom emails to a reseller's owner: which apply now, and what was sent. */
    resellerEmails: build.query<ResellerEmails, string>({
      query: id => `/v1/admin/resellers/${id}/emails`,
      providesTags: (_result, _error, id) => [{ type: 'Reseller', id: `emails:${id}` }],
    }),
    sendResellerEmail: build.mutation<ResellerEmails, { id: string; template: string; subject?: string; message?: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/resellers/${id}/emails`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Reseller', id: `emails:${id}` }, { type: 'Reseller', id }, 'Activity'],
    }),

    // -- Orders -----------------------------------------------------------------------------------------------------
    orders: build.infiniteQuery<List<AdminOrder>, { status?: OrderStatus; needs_review?: boolean; reseller_id?: string }, string>({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({ url: '/v1/admin/orders', params: params({ ...queryArg, limit: 50, starting_after: pageParam }) }),
      providesTags: [{ type: 'Order', id: 'LIST' }],
    }),
    supplierWebhooks: build.infiniteQuery<List<SupplierWebhook>, { status?: SupplierWebhookStatus; supplier?: string; connection_id?: string }, string>({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({ url: '/v1/admin/supplier-webhooks', params: params({ ...queryArg, limit: 50, starting_after: pageParam }) }),
      providesTags: [{ type: 'Order', id: 'NOTIFICATIONS' }],
    }),
    retrySupplierWebhook: build.mutation<SupplierWebhook, string>({
      query: id => ({ url: `/v1/admin/supplier-webhooks/${id}/retry`, method: 'POST' }),
      invalidatesTags: [{ type: 'Order', id: 'NOTIFICATIONS' }, { type: 'Order', id: 'LIST' }, 'Activity'],
    }),
    order: build.query<AdminOrderDetail, string>({ query: id => `/v1/admin/orders/${id}`, providesTags: (_result, _error, id) => [{ type: 'Order', id }] }),
    requeryOrder: build.mutation<AdminOrderDetail, string>({
      query: id => ({ url: `/v1/admin/orders/${id}/requery`, method: 'POST' }),
      invalidatesTags: (_result, _error, id) => [{ type: 'Order', id }, { type: 'Order', id: 'LIST' }, 'Overview'],
    }),
    resolveOrder: build.mutation<
      AdminOrderDetail,
      { id: string; outcome: 'completed' | 'failed'; reason: string; deliveries?: Array<{ kind: 'gift_card' | 'licence_key' | 'token' | 'confirmation' | 'vpn_account'; code?: string; pin?: string; serial?: string }> }
    >({
      query: ({ id, ...body }) => ({ url: `/v1/admin/orders/${id}/resolve`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Order', id }, { type: 'Order', id: 'LIST' }, 'Overview', 'Activity', 'Fee'],
    }),
    refundOrder: build.mutation<AdminOrderDetail, { id: string; reason: string; supplier_refunded: boolean }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/orders/${id}/refund`, method: 'POST', body }),
      // Refunding an own-supplier order refunds BitoCard's fee.
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Order', id }, { type: 'Order', id: 'LIST' }, 'Overview', 'Activity', 'Fee'],
    }),

    // -- Catalogue and suppliers ------------------------------------------------------------------------------------
    suppliers: build.query<List<Supplier>, void>({ query: () => '/v1/admin/suppliers', providesTags: [{ type: 'Supplier', id: 'LIST' }] }),
    supplier: build.query<Supplier, string>({ query: code => `/v1/admin/suppliers/${code}`, providesTags: (_result, _error, code) => [{ type: 'Supplier', id: code }] }),
    /** Shown at once in the list and on the supplier; the saved supplier replaces both, so neither is refetched. */
    updateSupplier: build.mutation<Supplier, { code: string } & Partial<{ enabled: boolean; status: string; notes: string | null; resale_approved: boolean; logo_url: string | null; customer_verification: boolean }>>({
      query: ({ code, ...body }) => ({ url: `/v1/admin/suppliers/${code}`, method: 'PATCH', body }),
      async onQueryStarted({ code, resale_approved, ...change }, { dispatch, queryFulfilled }) {
        const apply = (supplier: Supplier) => {
          Object.assign(supplier, change as Partial<Supplier>);
          if (resale_approved !== undefined) supplier.funding.resale_approved = resale_approved;
        };
        const saved = await settleOptimistic(patchSupplier(dispatch, code, apply), queryFulfilled, () => dispatch(adminApi.util.invalidateTags([{ type: 'Supplier', id: code }, { type: 'Supplier', id: 'LIST' }])));
        if (saved) patchSupplier(dispatch, code, supplier => void Object.assign(supplier, saved));
      },
      invalidatesTags: ['Overview', 'Activity', 'Media'],
    }),
    /** Shown at once; the saved supplier (with its markets) replaces the cached one. */
    setSupplierMarket: build.mutation<Supplier, { code: string; country: string; category: ProductCategory; enabled: boolean }>({
      query: ({ code, country, category, enabled }) => ({ url: `/v1/admin/suppliers/${code}/markets/${country}/${category}`, method: 'PUT', body: { enabled } }),
      async onQueryStarted({ code, country, category, enabled }, { dispatch, queryFulfilled }) {
        const apply = (supplier: Supplier) => {
          // Only where the markets are loaded (the supplier's own card, not every list).
          const markets = supplier.markets;
          if (!markets) return;
          const market = markets.find(item => item.country === country && item.category === category);
          if (market) market.enabled = enabled;
          else markets.push({ country, category, enabled });
        };
        const saved = await settleOptimistic(patchSupplier(dispatch, code, apply), queryFulfilled, () => dispatch(adminApi.util.invalidateTags([{ type: 'Supplier', id: code }, { type: 'Supplier', id: 'LIST' }])));
        if (saved) patchSupplier(dispatch, code, supplier => void Object.assign(supplier, saved));
      },
      invalidatesTags: ['Activity'],
    }),
    /** `note` says why a sync brought back nothing (what the supplier returned and what was left out). */
    syncSupplier: build.mutation<{ object: 'supplier_sync'; supplier: string; products_created: number; offers_updated: number; offers_withdrawn: number; note: string | null; /** Still going after the reply: its outcome shows on the supplier later. */ running?: boolean; sync_run?: import('./types').SupplierSyncRun }, string>({
      query: code => ({ url: `/v1/admin/suppliers/${code}/sync`, method: 'POST' }),
      invalidatesTags: (_result, _error, code) => [{ type: 'Supplier', id: code }, { type: 'Supplier', id: 'LIST' }, { type: 'Product', id: 'LIST' }, 'Overview'],
    }),
    products: build.infiniteQuery<AdminProductList, AdminProductFilter, string>({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({ url: '/v1/admin/products', params: params({ ...queryArg, limit: 50, starting_after: pageParam }) }),
      providesTags: [{ type: 'Product', id: 'LIST' }],
    }),
    giftCardCountries: build.query<List<ProductCountry>, void>({
      query: () => '/v1/admin/products/gift-card-countries',
      providesTags: [{ type: 'Product', id: 'COUNTRIES' }],
    }),
    giftCardFacets: build.query<GiftCardFacets, void>({
      query: () => '/v1/admin/products/gift-card-facets',
      providesTags: [{ type: 'Product', id: 'FACETS' }],
    }),
    updateProduct: build.mutation<
      Partial<AdminProduct> & { id: string },
      { id: string; active?: boolean; listed?: boolean; name?: string; description?: string | null; image_url?: string | null; gift_card_primary_category?: GiftCardCategory | null; gift_card_categories?: GiftCardCategory[]; gift_card_redemption_channels?: GiftCardRedemptionChannel[]; gift_card_countries?: string[] }
    >({
      query: ({ id, ...body }) => ({ url: `/v1/admin/products/${id}`, method: 'PATCH', body }),
      // Shown at once in every loaded product list (with the listed count), then the saved fields replace it: one
      // product changing never refetches every page loaded. A product that no longer matches a filter stays in view
      // until the list is next refreshed, so it does not jump away under the pointer.
      async onQueryStarted({ id, ...change }, { dispatch, getState, queryFulfilled }) {
        const patches = patchProducts(dispatch, getState, product => product.id === id, product => void Object.assign(product, change));
        const saved = await settleOptimistic(patches, queryFulfilled, () => dispatch(adminApi.util.invalidateTags([{ type: 'Product', id: 'LIST' }])));
        if (saved) patchProducts(dispatch, getState, product => product.id === id, product => void Object.assign(product, saved));
      },
      invalidatesTags: ['Activity', 'Media'],
    }),
    /** Lists or unlists products on BitoCard's store: these IDs, or everything matching the filters. */
    setProductListing: build.mutation<{ object: 'product_listing'; listed: boolean; updated: number; blocked: { product_id: string; name: string; country: string; reseller_discount_bps: number; supplier_discount_bps: number }[] }, { listed: boolean; product_ids?: string[]; filter?: AdminProductFilter }>({
      query: body => ({ url: '/v1/admin/products/listing', method: 'POST', body }),
      // Chosen products show the change at once; "everything matching" cannot be drawn ahead, so the lists refetch.
      async onQueryStarted({ listed, product_ids }, { dispatch, getState, queryFulfilled }) {
        const ids = new Set(product_ids ?? []);
        const patches = ids.size ? patchProducts(dispatch, getState, product => ids.has(product.id), product => void (product.listed = listed)) : [];
        await settleOptimistic(patches, queryFulfilled);
      },
      invalidatesTags: [{ type: 'Product', id: 'LIST' }, 'Activity'],
    }),
    updateOffer: build.mutation<{ id: string; discount_bps: number; priority: number; available: boolean }, { id: string; discount_bps?: number; priority?: number; available?: boolean }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/supplier-products/${id}`, method: 'PATCH', body }),
      // Shown at once on the product that holds the offer; the saved values replace it, with no list refetch.
      async onQueryStarted({ id, ...change }, { dispatch, getState, queryFulfilled }) {
        const holds = (product: AdminProduct) => product.offers.some(offer => offer.id === id);
        const update = (values: object) => (product: AdminProduct) => void Object.assign(product.offers.find(offer => offer.id === id)!, values);
        const patches = patchProducts(dispatch, getState, holds, update(change));
        const saved = await settleOptimistic(patches, queryFulfilled, () => dispatch(adminApi.util.invalidateTags([{ type: 'Product', id: 'LIST' }])));
        if (saved) patchProducts(dispatch, getState, holds, update(saved));
      },
      invalidatesTags: ['Activity'],
    }),
    pricingRules: build.query<List<PricingRule>, void>({ query: () => '/v1/admin/pricing-rules', providesTags: [{ type: 'PricingRule', id: 'LIST' }] }),
    adminPricePreview: build.query<AdminPricePreview, AdminPricePreviewArgs>({
      query: params => ({ url: '/v1/admin/pricing-rules/preview', params }),
      providesTags: [{ type: 'PricingRule', id: 'LIST' }],
    }),
    setPricingRule: build.mutation<PricingRule, PricingRuleInput>({
      query: body => ({ url: '/v1/admin/pricing-rules', method: 'PUT', body }),
      invalidatesTags: [{ type: 'PricingRule', id: 'LIST' }, 'Activity'],
    }),
    deletePricingRule: build.mutation<{ id: string; removed: true }, string>({
      query: id => ({ url: `/v1/admin/pricing-rules/${id}`, method: 'DELETE' }),
      invalidatesTags: [{ type: 'PricingRule', id: 'LIST' }, 'Activity'],
    }),

    // -- Settings ---------------------------------------------------------------------------------------------------
    switches: build.query<Switches, void>({ query: () => '/v1/admin/switches', providesTags: ['Switch'] }),
    /** Shown at once; `enabled: null` removes the setting at that scope (the wider one applies again). */
    setSwitch: build.mutation<unknown, { key: string; enabled: boolean | null; country_code?: string; reseller_id?: string }>({
      query: ({ key, ...body }) => ({ url: `/v1/admin/switches/${key}`, method: 'PUT', body }),
      async onQueryStarted({ key, enabled, country_code, reseller_id }, { dispatch, queryFulfilled }) {
        const scope = reseller_id ? 'reseller' : country_code ? 'country' : 'global';
        const patch = dispatch(
          adminApi.util.updateQueryData('switches', undefined, draft => {
            const at = draft.data.findIndex(row => row.key === key && row.scope === scope && (row.country_code ?? undefined) === country_code && (row.reseller_id ?? undefined) === reseller_id);
            if (enabled === null) {
              if (at >= 0) draft.data.splice(at, 1);
            } else if (at >= 0) draft.data[at].enabled = enabled;
            else draft.data.push({ object: 'switch', key, scope, country_code: country_code ?? null, reseller_id: reseller_id ?? null, enabled });
          }),
        );
        await settleOptimistic([patch], queryFulfilled);
      },
      // The list is small: refetched after the change (and after a refusal) so it matches the server exactly. A reseller's
      // own switch also changes what their page shows as on.
      invalidatesTags: (_result, _error, { reseller_id }) => ['Switch', 'Activity', ...(reseller_id ? [{ type: 'Reseller' as const, id: reseller_id }] : [])],
    }),
    countries: build.query<List<Country>, void>({ query: () => '/v1/admin/countries', providesTags: ['Country'] }),
    /** Tax BitoCard collects per country; live sales in taxable categories need a confirmed rate. */
    taxRates: build.query<List<TaxRate>, void>({ query: () => '/v1/admin/tax-rates', providesTags: ['Country'] }),
    setTaxRate: build.mutation<TaxRate, { country: string; name: string; rate_bps: number; prices_include_tax: boolean; confirmed: boolean }>({
      query: ({ country, ...body }) => ({ url: `/v1/admin/tax-rates/${country}`, method: 'PUT', body }),
      invalidatesTags: ['Country', 'Activity'],
    }),
    /** Country-wide settings, such as who runs its identity checks (`identity_provider`). */
    updateCountry: build.mutation<
      Country,
      { code: string; dva_gateway_priority?: Country['dva_gateway_priority']; identity_provider?: IdentityProvider; sms_provider?: 'termii' | 'africas_talking' | null; sms_fallback_provider?: 'termii' | 'africas_talking' | null; sms_providers?: Array<'termii' | 'africas_talking'>; spin_daily_limit?: number; spin_slots?: number[]; spin_total_minor?: number | null; public_spins_enabled?: boolean; public_spin_limit?: number; reseller_two_step_methods?: TwoStepMethod[]; whatsapp_group_url?: string | null }
    >({
      query: ({ code, ...body }) => ({ url: `/v1/admin/countries/${code}`, method: 'PATCH', body }),
      invalidatesTags: ['Country', 'Activity'],
    }),
    /** Shown at once; the saved country replaces the cached one, so nothing is refetched. */
    updateCountryCategory: build.mutation<Country, { code: string; category: ProductCategory; enabled?: boolean; customer_verification?: boolean; taxable?: boolean }>({
      query: ({ code, category, ...body }) => ({ url: `/v1/admin/countries/${code}/categories/${category}`, method: 'PUT', body }),
      async onQueryStarted({ code, category, ...change }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          adminApi.util.updateQueryData('countries', undefined, draft => {
            const row = draft.data.find(country => country.code === code)?.categories.find(item => item.category === category);
            if (row) Object.assign(row, change);
          }),
        );
        const saved = await settleOptimistic([patch], queryFulfilled, () => dispatch(adminApi.util.invalidateTags(['Country'])));
        if (saved) {
          dispatch(
            adminApi.util.updateQueryData('countries', undefined, draft => {
              const at = draft.data.findIndex(country => country.code === code);
              if (at >= 0) draft.data[at] = saved;
            }),
          );
        }
      },
      invalidatesTags: ['Activity'],
    }),
    integrations: build.query<List<Integration>, void>({ query: () => '/v1/admin/integrations', providesTags: ['Integration'] }),
    /** Sets fields (null clears an admin value). Needs the admin's current authenticator code. */
    updateIntegration: build.mutation<Integration, { id: string; values: Record<string, string | number | boolean | null>; code: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/integrations/${id}`, method: 'PUT', body }),
      invalidatesTags: ['Integration', 'Activity', 'Supplier'],
    }),
    /** Tests the saved credentials at the sandbox or live address; changes nothing. */
    testIntegration: build.mutation<IntegrationTest, string>({
      query: id => ({ url: `/v1/admin/integrations/${id}/test`, method: 'POST' }),
      invalidatesTags: ['Activity'],
    }),
  }),
});

type Dispatch = (action: unknown) => unknown;

/** Changes every loaded product list's matching products (keeping each page's listed count right); returns the patches. */
function patchProducts(dispatch: Dispatch, getState: () => unknown, matches: (product: AdminProduct) => boolean, apply: (product: AdminProduct) => void): Patch[] {
  const state = getState() as Parameters<typeof adminApi.util.selectCachedArgsForQuery>[0];
  return adminApi.util.selectCachedArgsForQuery(state, 'products').map(
    args =>
      dispatch(
        adminApi.util.updateQueryData('products', args, draft => {
          let listedChange = 0;
          for (const product of draft.pages.flatMap(page => page.data)) {
            if (!matches(product)) continue;
            const before = product.listed;
            apply(product);
            listedChange += Number(product.listed) - Number(before);
          }
          if (listedChange) for (const page of draft.pages) page.listed = Math.max(0, page.listed + listedChange);
        }),
      ) as Patch,
  );
}

/** Changes the supplier in the suppliers list and its own detail, where cached; returns the patches. */
function patchSupplier(dispatch: Dispatch, code: string, apply: (supplier: Supplier) => void): Patch[] {
  return [
    dispatch(
      adminApi.util.updateQueryData('suppliers', undefined, draft => {
        const supplier = draft.data.find(item => item.code === code);
        if (supplier) apply(supplier);
      }),
    ) as Patch,
    dispatch(adminApi.util.updateQueryData('supplier', code, apply)) as Patch,
  ];
}

export const {
  useResellerWalletQuery,
  useAdminSessionQuery,
  useAdminSignInMutation,
  useAdminMfaSetupMutation,
  useAdminMfaVerifyMutation,
  useAdminMfaSkipMutation,
  useAdminAuthenticatorSetupMutation,
  useAdminAuthenticatorConfirmMutation,
  useAdminSignOutMutation,
  useAdminStepUpMutation,
  useAdminSignInStartMutation,
  useAdminForgotPasswordMutation,
  useAdminPasswordLinkMutation,
  useAdminCompletePasswordLinkMutation,
  useAdminUpdateProfileMutation,
  useOverviewQuery,
  useActivityInfiniteQuery,
  useResellersQuery,
  useResellerQuery,
  useResellerHistoryQuery,
  useUpdateResellerMutation,
  useSetResellerStoreLimitMutation,
  useSetStoreVpnPrefixMutation,
  useWaiveResellerIdentityMutation,
  useRemoveResellerIdentityWaiverMutation,
  useMarkResellerTestAccountMutation,
  useUnmarkResellerTestAccountMutation,
  useUnsuspendResellerMutation,
  useResetMemberTwoStepMutation,
  usePlansQuery,
  usePlanSettingsQuery,
  useUpdatePlanMutation,
  useCreatePlanMutation,
  useSetPlanFeatureMutation,
  useSetPlanLimitMutation,
  useDeletePlanMutation,
  useVerificationsInfiniteQuery,
  useDecideVerificationMutation,
  useCancelVerificationMutation,
  useResellerEmailsQuery,
  useSendResellerEmailMutation,
  useOrdersInfiniteQuery,
  useOrderQuery,
  useSupplierWebhooksInfiniteQuery,
  useRetrySupplierWebhookMutation,
  useRequeryOrderMutation,
  useResolveOrderMutation,
  useRefundOrderMutation,
  useSuppliersQuery,
  useSupplierQuery,
  useUpdateSupplierMutation,
  useSetSupplierMarketMutation,
  useSyncSupplierMutation,
  useProductsInfiniteQuery,
  useGiftCardCountriesQuery,
  useGiftCardFacetsQuery,
  useUpdateProductMutation,
  useSetProductListingMutation,
  useUpdateOfferMutation,
  usePricingRulesQuery,
  useAdminPricePreviewQuery,
  useSetPricingRuleMutation,
  useDeletePricingRuleMutation,
  useSwitchesQuery,
  useSetSwitchMutation,
  useCountriesQuery,
  useUpdateCountryMutation,
  useUpdateCountryCategoryMutation,
  useTaxRatesQuery,
  useSetTaxRateMutation,
  useIntegrationsQuery,
  useUpdateIntegrationMutation,
  useTestIntegrationMutation,
} = adminApi;
export * from './reseller-integrations';
export * from './fees';
export * from './chargebacks';
export * from './disputes';
export * from './support';
export * from './helen';
export * from '../support-bots';
export * from './storefront';
export * from './spins';
export * from './account-switch';
export * from './stock';
export * from './payment-methods';
export * from './customer-payouts';
export * from './kyc';
export * from './classifieds';
export * from './shop-assistants';
export * from './top-ups';
export * from './airtime';
export * from './bank-deposits';
export * from './team';
export * from './marketing';
export * from './contact-messages';
export * from './reseller-report';
export * from './connect';
export * from './signup-journeys';
export * from './posting-journeys';
export * from './discovery';
export * from './vpn';
export * from './domains';
export * from './reports';
export * from './supplier-funding';
export * from './wallet-leaderboard';
export * from './email-domains';
export * from './prestmit-sandbox';
export * from './vtpass-sandbox';
export * from './tremendous';
export * from './cards';
export * from './catalogue-runs';
export * from './reserved-accounts';
export * from './fundings';
export * from './udozo';
export * from './udozo-home';
export * from './udozo-banners';
export * from './udozo-board';
export * from './udozo-traffic';
export * from './udozo-hero-slides';
export * from './udozo-whatsapp';
export * from './udozo-watermark';
export * from './udozo-buy-orders';
export * from './udozo-reviews';
export * from './udozo-scores';
export * from './udozo-pos';
export * from './promotions';
export * from './glance';
export * from './fraud';
export * from './human-check';
export * from './guides';
