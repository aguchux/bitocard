import { recordSources } from './sources.js';

/**
 * Every table in BitoCard's database, and whether Helen reads it. A table is either indexed by a source in
 * `sources.ts` (found from its `model`), or listed here with why it is left out. `test/helen-coverage.test.mjs` reads
 * `prisma/schema.prisma` and fails while a model is in neither, so a migration adding a table must decide: a new
 * source, or a line here.
 */
export type LeftOutReason =
  /** Read as part of another source's record (its messages, attempts, members…). */
  | 'part_of'
  /** Holds secrets, hashes or credentials that must never reach the index or an AI provider. */
  | 'secret'
  /** Sessions, idempotency, locks, cursors, counters and queues: plumbing with nothing to ask about. */
  | 'plumbing'
  /** High-volume logs kept briefly, counted on their own admin pages. */
  | 'log'
  /** The ledger: amounts are read through the records that moved them (payments, orders, payouts…). */
  | 'ledger'
  /** Settings or presentation read live by the pages that edit them. */
  | 'settings'
  /** Helen's own index, conversations and settings. */
  | 'helen'
  /** BitoCard Shop and B2B reselling: Udozo's, in its own repository since 3 December 2026; unused here. */
  | 'udozo';

export const reasonText: Record<LeftOutReason, string> = {
  part_of: 'read as part of another record',
  secret: 'holds secrets or hashes',
  plumbing: 'plumbing',
  log: 'high-volume log, kept briefly',
  ledger: 'the ledger (read through the records that moved the money)',
  settings: 'settings read live',
  helen: 'Helen’s own',
  udozo: 'Udozo’s (BitoCard Shop and reselling)',
};

/** The tables Helen does not index, by Prisma model name, with why (and where the record is read instead). */
export const notIndexed: Record<string, { reason: LeftOutReason; note?: string }> = {
  IdempotencyKey: { reason: 'plumbing' },
  OAuthAccount: { reason: 'secret' },
  OAuthState: { reason: 'secret' },
  Session: { reason: 'secret' },
  VerificationCode: { reason: 'secret' },
  SignupVerification: { reason: 'secret' },
  TotpCredential: { reason: 'secret' },
  Invitation: { reason: 'secret', note: 'invitation tokens' },
  UserEmail: { reason: 'part_of', note: 'the admin and reseller sources' },
  UserPhone: { reason: 'part_of', note: 'the reseller source' },
  ResellerMember: { reason: 'part_of', note: 'reseller' },
  FeeCharge: { reason: 'ledger', note: 'fee rules are indexed' },
  FeeCarry: { reason: 'ledger' },
  LedgerAccount: { reason: 'ledger' },
  JournalEntry: { reason: 'ledger' },
  LedgerPosting: { reason: 'ledger' },
  Hold: { reason: 'ledger' },
  EarningsLot: { reason: 'ledger' },
  IntegrationOffer: { reason: 'settings', note: 'Settings > Integrations' },
  IntegrationSetting: { reason: 'secret', note: 'service keys' },
  ResellerOffer: { reason: 'part_of', note: 'resellers’ own suppliers’ offers; the product source' },
  ResellerConnection: { reason: 'secret', note: 'resellers’ own credentials' },
  CountryCategory: { reason: 'part_of', note: 'market' },
  CountryOption: { reason: 'part_of', note: 'market' },
  ResellerOption: { reason: 'settings' },
  ExchangeRate: { reason: 'settings', note: 'refreshed every hour' },
  CurrencySetting: { reason: 'settings' },
  ReservedAccount: { reason: 'secret', note: 'account numbers; reserved_account_request is indexed' },
  BankAccount: { reason: 'secret', note: 'bank account numbers; payouts are indexed' },
  CustomerBankAccount: { reason: 'secret', note: 'bank account numbers; customer payouts are indexed' },
  DepositBankAccount: { reason: 'settings', note: 'Settings > Markets > Bank deposits' },
  SupplierMarket: { reason: 'part_of', note: 'supplier' },
  SupplierProduct: { reason: 'part_of', note: 'product' },
  ResellerListing: { reason: 'plumbing', note: 'which products a reseller lists' },
  ResellerMarkup: { reason: 'settings' },
  StockCode: { reason: 'secret', note: 'gift card codes and licence keys' },
  Quote: { reason: 'part_of', note: 'order and checkout' },
  OrderDelivery: { reason: 'secret', note: 'codes, PINs and tokens' },
  OrderAttempt: { reason: 'part_of', note: 'order' },
  OrderAccess: { reason: 'secret' },
  OrderAccessCode: { reason: 'secret' },
  VpnReconciliation: { reason: 'log', note: 'Orders > VPN access' },
  CatalogueRun: { reason: 'log', note: 'the nightly catalogue sync, Catalog > Suppliers' },
  CatalogueRunSupplier: { reason: 'part_of', note: 'catalogue run' },
  Event: { reason: 'log', note: 'webhook events, 30 days' },
  WebhookDelivery: { reason: 'log' },
  WebhookAttempt: { reason: 'log' },
  IdentityVerification: { reason: 'part_of', note: 'the reseller and customer sources and kyc_case' },
  SupplierWebhook: { reason: 'secret', note: 'raw supplier bodies, kept sealed' },
  CardWebhook: { reason: 'secret', note: 'raw card issuer bodies, kept sealed' },
  Cardholder: { reason: 'part_of', note: 'card' },
  CardMovement: { reason: 'part_of', note: 'card (its latest loads and unloads)' },
  CardTransaction: { reason: 'part_of', note: 'card (its latest transactions)' },
  CardDispute: { reason: 'part_of', note: 'card (its disputes), and the dispute itself' },
  CardProgram: { reason: 'settings', note: 'Settings > Markets > Virtual cards' },
  CardReconciliation: { reason: 'log', note: 'Orders > Cards, reconciliation' },
  CardReveal: { reason: 'log', note: 'counted on each card' },
  Notification: { reason: 'log', note: 'inboxes, 90 days' },
  Device: { reason: 'secret', note: 'push subscriptions' },
  PushDelivery: { reason: 'log' },
  NotificationPreference: { reason: 'settings' },
  StorefrontPage: { reason: 'settings', note: 'Storefront Manager' },
  StorefrontPageVersion: { reason: 'settings' },
  SetupFee: { reason: 'settings', note: 'retired with reseller plans' },
  SiteTheme: { reason: 'settings' },
  CategoryPresentation: { reason: 'settings' },
  MediaAsset: { reason: 'settings', note: 'Storefront > Media library' },
  BrandAsset: { reason: 'part_of', note: 'brand' },
  PaymentMethod: { reason: 'part_of', note: 'market' },
  CustomerHandoff: { reason: 'secret' },
  CustomerWalletCurrency: { reason: 'part_of', note: 'customer' },
  CustomerSession: { reason: 'secret' },
  CustomerPhone: { reason: 'part_of', note: 'customer (its numbers are refs)' },
  ContactLookupDay: { reason: 'plumbing' },
  CustomerCode: { reason: 'secret' },
  GiftCardReview: { reason: 'part_of', note: 'checkout' },
  DisputeMessage: { reason: 'part_of', note: 'dispute' },
  Spin: { reason: 'part_of', note: 'spin_allowance' },
  PublicSpinClaim: { reason: 'secret', note: 'visitors’ claim tokens' },
  SpinExchange: { reason: 'ledger' },
  KycDocument: { reason: 'secret', note: 'ID photos and document numbers' },
  KycSession: { reason: 'secret' },
  StoreVisitDay: { reason: 'log', note: 'store traffic' },
  StoreVisitor: { reason: 'secret', note: 'visitor hashes' },
  StoreVisitSalt: { reason: 'secret' },
  StoreHomeVersion: { reason: 'settings' },
  SupportTicketMessage: { reason: 'part_of', note: 'ticket' },
  SupportChatMessage: { reason: 'part_of', note: 'chat' },
  SupportChatAttachment: { reason: 'secret', note: 'private files' },
  SupportVisitor: { reason: 'part_of', note: 'chat' },
  AiKey: { reason: 'secret' },
  AiUsage: { reason: 'log', note: 'Support > AI usage' },
  SupportBot: { reason: 'settings', note: 'Support > Assistants' },
  SupportBotKnowledge: { reason: 'settings' },
  ShopBotAssignment: { reason: 'udozo' },
  AssistantThread: { reason: 'udozo' },
  AssistantMessage: { reason: 'udozo' },
  ShopBotEval: { reason: 'udozo' },
  InvoiceLine: { reason: 'part_of', note: 'invoice' },
  ClassifiedFeature: { reason: 'udozo' },
  ClassifiedCategory: { reason: 'udozo' },
  ClassifiedFeatureSuggestion: { reason: 'udozo' },
  ClassifiedCategoryFeature: { reason: 'udozo' },
  ClassifiedCategoryCountry: { reason: 'udozo' },
  ClassifiedArea: { reason: 'udozo' },
  ClassifiedSafePaySettings: { reason: 'udozo' },
  ClassifiedResaleSettings: { reason: 'udozo' },
  ClassifiedMarketSettings: { reason: 'udozo' },
  ClassifiedListing: { reason: 'udozo' },
  ClassifiedListingFeature: { reason: 'udozo' },
  ClassifiedMedia: { reason: 'udozo' },
  ClassifiedPriceHistory: { reason: 'udozo' },
  ClassifiedProhibitedWord: { reason: 'udozo' },
  ClassifiedReport: { reason: 'udozo' },
  ClassifiedTermsAcceptance: { reason: 'udozo' },
  ClassifiedSeller: { reason: 'udozo' },
  ClassifiedFavourite: { reason: 'udozo' },
  ClassifiedConversation: { reason: 'udozo' },
  ClassifiedMessage: { reason: 'udozo' },
  ClassifiedOffer: { reason: 'udozo' },
  ClassifiedLead: { reason: 'udozo' },
  ClassifiedOrder: { reason: 'udozo' },
  ClassifiedDispute: { reason: 'udozo' },
  ClassifiedDisputeMessage: { reason: 'udozo' },
  ClassifiedShipmentEvent: { reason: 'udozo' },
  ClassifiedDispatchPhoto: { reason: 'udozo' },
  ResaleListing: { reason: 'udozo' },
  ResaleRule: { reason: 'udozo' },
  ResaleRelationship: { reason: 'udozo' },
  ResaleMessage: { reason: 'udozo' },
  ResaleDeal: { reason: 'udozo' },
  ResaleClaimPhrase: { reason: 'udozo' },
  ResaleOrderMessage: { reason: 'udozo' },
  ResaleBuyerDetailView: { reason: 'udozo' },
  ResaleStoreReport: { reason: 'udozo' },
  AirtimeSellerStanding: { reason: 'part_of', note: 'airtime_sale' },
  AirtimeNetwork: { reason: 'part_of', note: 'airtime_line (its rates and limits)' },
  AirtimePool: { reason: 'settings', note: 'Orders > Airtime exchange, live' },
  PromotionSettings: { reason: 'settings', note: 'Storefront > Promotions' },
  ReferralVisitDay: { reason: 'log' },
  GiftBackground: { reason: 'part_of', note: 'gift' },
  GiftClaimCode: { reason: 'secret', note: 'texted codes' },
  GiftSetting: { reason: 'settings' },
  HelenChunk: { reason: 'helen' },
  HelenSource: { reason: 'helen' },
  HelenThread: { reason: 'helen' },
  HelenMessage: { reason: 'helen' },
  ResellerHelenThread: { reason: 'helen' },
  ResellerHelenMessage: { reason: 'helen' },
  HelenAccountChunk: { reason: 'helen', note: 'resellers’ own index' },
  HelenAccountSync: { reason: 'helen' },
  HelenSettings: { reason: 'helen' },
  FraudSettings: { reason: 'settings', note: 'Settings > Fraud controls' },
  RecipientUse: { reason: 'log', note: 'counted for recipient_flag, which is indexed' },
  HumanCheckSettings: { reason: 'settings', note: 'Settings > Bot protection' },
  HumanChallenge: { reason: 'secret', note: 'the codes shown' },
  HumanCheckEvent: { reason: 'log', note: 'Settings > Bot protection, 90 days' },
  BlockedEmail: { reason: 'secret', note: 'addresses kept only as HMACs; fraud_reserve and suspect are indexed' },
  ApiRequestLog: { reason: 'log', note: 'sandbox calls, 30 days; Helen in SHQ reads each reseller’s own' },
  ImplementationGuideVersion: { reason: 'part_of', note: 'implementation_guide (the published version)' },
};

/** The models Helen's sources index, by Prisma model name. */
export const indexedModels = () => new Map(recordSources.filter(source => source.model).map(source => [source.model![0]!.toUpperCase() + source.model!.slice(1), source.kind]));

/**
 * Helen's coverage of the database for her index page: how many tables, which she reads and which she leaves out
 * and why. `schemaModels` are the Prisma model names (the test reads them from the schema).
 */
export function coverage(schemaModels: string[]) {
  const indexed = indexedModels();
  const unclassified = schemaModels.filter(model => !indexed.has(model) && !notIndexed[model]);
  const leftOut = Object.entries(notIndexed).filter(([model]) => schemaModels.includes(model));
  return {
    tables: schemaModels.length,
    indexed: [...indexed].filter(([model]) => schemaModels.includes(model)).map(([model, kind]) => ({ model, kind })),
    left_out: Object.entries(
      leftOut.reduce<Record<string, string[]>>((groups, [model, entry]) => {
        (groups[entry.reason] ??= []).push(model);
        return groups;
      }, {}),
    ).map(([reason, models]) => ({ reason, label: reasonText[reason as LeftOutReason], models })),
    unclassified,
  };
}
