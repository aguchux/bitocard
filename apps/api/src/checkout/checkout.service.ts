import { FraudService } from '../fraud/fraud.js';
import { InvoicesService } from '../billing/invoices.service.js';
import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { offersInclude } from '../catalogue/catalogue.service.js';
import { PricingService } from '../catalogue/pricing.service.js';
import { emailedCategories, QuotesService } from '../catalogue/quotes.service.js';
import { maskEmail } from '../orders/order-access.service.js';
import { ApiError } from '../common/errors/api-error.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { StorefrontService } from '../storefront/storefront.service.js';
import { PlatformFeesService } from '../fees/platform-fees.service.js';
import { FxService } from '../fx/fx.service.js';
import { type Brand, type Checkout, type CheckoutStatus, type GiftCardReview, type Order, type OrderDelivery, type Payment, Prisma, type Product, type ProductCategory, type Store } from '../generated/prisma/client.js';
import { IdentityService } from '../identity/identity.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { minor } from '../ledger/mode.js';
import { currencyNotHeld, WalletService } from '../ledger/wallet.service.js';
import { InboxService } from '../notifications/inbox.service.js';
import { formatMoney } from '../notifications/templates.js';
import { OrdersService, receiptNumber } from '../orders/orders.service.js';
import { presentMethod } from '../payments/payment-methods.service.js';
import { isPaymentGateway } from '../payments/payment-providers.js';
import { paymentRef, PaymentsService } from '../payments/payments.service.js';
import { ProviderError } from '../payments/provider-error.js';
import { CustomerWalletsService, walletMethod } from './customer-wallets.js';
import { HouseService } from './house.service.js';
import { type CustomerReceipt, paymentReceiptNumber, sellerOfRecord } from './receipts.js';
import { type HouseAwareStore, type PaymentOption, StoreSellers } from './store-sellers.js';
import { templateSells } from '../stores/templates.js';

const minute = 60 * 1000;
/** Refunds that fail this many times are left for an admin (they stay `refund_pending`, and admins are told). */
const maxRefundAttempts = 5;

/** How customers' orders are grouped in their account (`GET /v1/store/checkouts?show=`, and the summary's "on the way"). */
export const checkoutGroups = {
  progress: ['awaiting_payment', 'paid', 'refund_pending'],
  delivered: ['completed'],
  refunded: ['refunded'],
} as const satisfies Record<string, readonly CheckoutStatus[]>;
export type CheckoutGroup = keyof typeof checkoutGroups;

type CheckoutFull = Checkout & {
  payment: Payment | null;
  quote: { product: Product; faceValueMinor: bigint; faceCurrency: string; quantity: number; taxMinor: bigint; taxName: string | null; recipient: unknown };
  order: (Order & { product: Product; deliveries: OrderDelivery[] }) | null;
  giftCardReview: GiftCardReview | null;
  /** The product's brand settings, when an admin set the brand up (its logo and colour on the order). */
  brand?: Brand | null;
};

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such order.');
const cannotSell = () => new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'store_checkout_unavailable', 'This store cannot take this order right now. Try again later.');

export type CheckoutInput = {
  product_id: string;
  face_value: number;
  quantity?: number;
  country?: string;
  method?: string;
  recipient?: { phone?: string; account_number?: string; transaction_type?: 'change' | 'renew'; email?: string };
  return_url: string;
  /** Paying from the wallet: only quote the price (nothing is paid), for the customer to confirm. */
  preview?: boolean;
  /** Paying from the wallet: the quote the customer confirmed (from `preview`). */
  quote_id?: string;
  /** Paying from the wallet: which one (the customer's country's currency by default, or `USD`). */
  wallet_currency?: string;
};

const quoteGone = () =>
  new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'quote_expired', 'The price has changed or expired. Check the new price and confirm again.', 'quote_id');

/**
 * Customers buying on a store: the price is quoted and locked, the customer pays it on the gateway's payment page, and
 * only once the gateway confirms the payment is the order placed.
 *
 * - **Through BitoCard's gateway** (bitocard.com, and resellers' stores using the market's checkout methods): the cost is
 *   held from what the customer paid (never the reseller's wallet); when it is delivered the wholesale and tax go to
 *   BitoCard and the margin to the store's earnings; if it fails, the customer is refunded in full to how they paid.
 * - **Through the reseller's own gateway** (their connection): the money goes into their account and never through
 *   BitoCard's ledger. BitoCard holds its `gateway_payment` fee from their wallet when the payment starts (charged once
 *   paid, released if not), and the order's cost comes from their wallet like any order. Refunds go back through their
 *   account, and BitoCard's fee is returned when nothing was delivered.
 *
 * bitocard.com sells through BitoCard's house account for the customer's market; a reseller's store through the
 * reseller (`StoreSellers`). Customers must have confirmed their email, and pass the identity check where the market
 * requires it for the category.
 */
@Injectable()
export class CheckoutService implements OnModuleInit {
  private readonly logger = new Logger('Checkout');
  /** Sandbox only: the order outcome to simulate for a checkout being paid now (see `simulate`). */
  private readonly sandboxOrders = new Map<string, 'completed' | 'failed'>();
  /** Gifts (`GiftsService`): told when a gift's checkout is delivered, or failed and its money is back in the lock. */
  private giftHooks: { settled(giftId: string, checkoutId: string, outcome: 'completed' | 'failed'): Promise<void> } | null = null;

  constructor(
    private readonly invoices: InvoicesService,
    private readonly prisma: PrismaService,
    private readonly stores: StoreSellers,
    private readonly quotes: QuotesService,
    private readonly payments: PaymentsService,
    private readonly orders: OrdersService,
    private readonly ledger: LedgerService,
    private readonly wallets: WalletService,
    private readonly fees: PlatformFeesService,
    private readonly identity: IdentityService,
    private readonly inbox: InboxService,
    private readonly customerWallets: CustomerWalletsService,
    private readonly fx: FxService,
    private readonly house: HouseService,
    private readonly pricing: PricingService,
    private readonly storefront: StorefrontService,
    @Optional() private readonly fraud?: FraudService,
  ) {}

  /** Gifts register here (their module imports this one). */
  onGift(hooks: NonNullable<CheckoutService['giftHooks']>) {
    this.giftHooks = hooks;
  }

  onModuleInit() {
    this.payments.onCheckout({ paid: id => this.paid(id), failed: id => this.unpaid(id) });
    this.payments.onOwnGateway((connectionId, gateway) => this.stores.ownProvider(connectionId, gateway));
    this.orders.onCheckoutOrder({
      settled: (id, outcome) => this.orderSettled(id, outcome),
      checkoutOf: async orderId => {
        const checkout = await this.prisma.checkout.findUnique({ where: { orderId } });
        return checkout ? { id: checkout.id, ownGateway: Boolean(checkout.connectionId) } : null;
      },
      refundDelivered: orderId => this.refundDelivered(orderId),
    });
  }

  // -- Presenting ------------------------------------------------------------------------------------------------

  private load(where: { id: string } | { paymentId: string } | { orderId: string }) {
    return this.prisma.checkout.findFirst({ where, include: { payment: true } }).then(async checkout => {
      if (!checkout) return null;
      const quote = await this.prisma.quote.findUniqueOrThrow({ where: { id: checkout.quoteId }, include: { product: true } });
      const [order, giftCardReview, brand] = await Promise.all([
        checkout.orderId ? this.prisma.order.findUnique({ where: { id: checkout.orderId }, include: { product: true, deliveries: true } }) : null,
        this.prisma.giftCardReview.findUnique({ where: { checkoutId: checkout.id } }),
        this.prisma.brand.findUnique({ where: { slug: quote.product.brand } }),
        this.storefront.refreshBrandAssets(),
      ]);
      return { ...checkout, quote, order, giftCardReview, brand } as CheckoutFull;
    });
  }

  /** What the customer sees: the price they paid, never the wholesale cost, margin or supplier. Codes only on one checkout. */
  present(checkout: CheckoutFull, withDeliveries = false) {
    const product = checkout.quote.product;
    const delivered = checkout.order?.status === 'completed' ? checkout.order : null;
    const brand = this.storefront.presentBrand(product.brand, checkout.brand);
    return {
      object: 'checkout' as const,
      id: checkout.id,
      mode: checkout.mode,
      status: checkout.status,
      product: {
        id: product.id,
        key: product.key,
        name: product.name,
        category: product.category,
        brand: product.brand,
        /** BitoCard's own picture for it (the admin's product image, else the brand's logo), never a supplier's; null shows initials. */
        logo_url: product.imageUrl ?? brand.logo_url,
        brand_name: brand.name,
        color: brand.color,
        initials: brand.initials,
      },
      face_value: minor(checkout.quote.faceValueMinor),
      face_currency: checkout.quote.faceCurrency,
      quantity: checkout.quote.quantity,
      amount: minor(checkout.amountMinor),
      currency: checkout.currency,
      /** Charged by the gateway in another currency (cards in US dollars where Stripe cannot take this one); null otherwise. */
      charged:
        checkout.walletCurrency && checkout.walletAmountMinor
          ? { amount: minor(checkout.walletAmountMinor), currency: checkout.walletCurrency }
          : checkout.payment?.chargeCurrency && checkout.payment.chargeAmountMinor
            ? { amount: minor(checkout.payment.chargeAmountMinor), currency: checkout.payment.chargeCurrency }
            : null,
      tax: checkout.quote.taxName ? { name: checkout.quote.taxName, amount: minor(checkout.quote.taxMinor) } : null,
      method: isPaymentGateway(checkout.gateway)
        ? presentMethod(checkout.gateway)
        : checkout.gateway === 'wallet'
          ? walletMethod
          : checkout.gateway === 'gift'
            ? { object: 'payment_method' as const, id: 'gift', label: 'Gift', description: 'Paid when the gift was sent', networks: [] as string[] }
            : { object: 'payment_method' as const, id: checkout.gateway, label: 'Sandbox', description: 'Simulated payment', networks: [] as string[] },
      checkout_url: checkout.status === 'awaiting_payment' && checkout.payment?.status === 'pending' ? checkout.payment.checkoutUrl : null,
      recipient: giftRecipient(checkout.quote.recipient, Boolean(checkout.giftId)),
      gift_card_review: checkout.giftCardReview ? { rating: checkout.giftCardReview.rating, review: checkout.giftCardReview.review, updated_at: checkout.giftCardReview.updatedAt.toISOString() } : null,
      order: checkout.order
        ? {
            id: checkout.order.id,
            status: checkout.order.status,
            receipt_number: receiptNumber(checkout.order.receiptNumber),
            completed_at: checkout.order.completedAt?.toISOString() ?? null,
            // A gift card's codes are its claimer's: emailed to them, never shown on the sender's order.
            ...(withDeliveries && delivered && !(checkout.giftId && emailedCategories.has(product.category)) ? { deliveries: this.orders.present(delivered, true).deliveries ?? [], redeem_instructions: product.redeemInstructions } : {}),
          }
        : null,
      failure_reason: checkout.failureReason,
      refunded_at: checkout.refundedAt?.toISOString() ?? null,
      created_at: checkout.createdAt.toISOString(),
      updated_at: checkout.updatedAt.toISOString(),
    };
  }

  // -- Customers -------------------------------------------------------------------------------------------------

  /**
   * How customers can pay on a store, best first (bitocard.com: in the country given; a reseller's store: theirs). With
   * wallets on (`wallet_required`), only the wallet: customers top it up (the wallet's own methods) and buy from it.
   */
  async methodsFor(store: HouseAwareStore, countryCode: string) {
    const mode = this.stores.mode(store);
    const seller = await this.sellerOrNull(store, countryCode);
    if (seller && (await this.customerWallets.enabled(seller, mode))) return { object: 'list' as const, mode, wallet_required: true, data: [walletMethod] };
    const options = seller ? await this.stores.paymentOptions(store, seller, mode) : [];
    const country = seller?.country ? await this.prisma.country.findUnique({ where: { code: seller.country } }) : null;
    const shown = options.filter(option => option.gateway !== 'sandbox');
    return { object: 'list' as const, mode, wallet_required: false, data: country ? await Promise.all(shown.map(option => this.stores.describe(option, country))) : [] };
  }

  /**
   * A gift card's rate on the store (no sign-in needed, for its page): what the store's customers pay per unit of the
   * card's currency and for each of its values, sold by whoever checkout would sell it through (`country` is the
   * shopper's market on bitocard.com). `rate` is null where the card is not sold by rate or cannot be priced here.
   */
  async rateFor(store: HouseAwareStore, key: string, countryCode: string) {
    const none = { object: 'store_rate' as const, rate: null };
    const mode = this.stores.mode(store);
    const home = await this.sellerOrNull(store, countryCode);
    const product = await this.prisma.product.findUnique({ where: { key }, include: offersInclude });
    if (!home || !product) return none;
    const seller = await this.stores.sellerForProduct(store, product, home);
    const listed = this.stores.isHouse(store) ? product.listed : await this.prisma.resellerListing.findUnique({ where: { resellerId_productId: { resellerId: seller.id, productId: product.id } } });
    if (!listed || (!this.stores.isHouse(store) && !templateSells(store, product))) return none;
    // As at checkout: the reseller's own supplier only when their own gateway would collect the payment.
    const walletsOn = await this.customerWallets.enabled(seller, mode);
    const own = !walletsOn && Boolean((await this.stores.paymentOptions(store, seller, mode))[0]?.own);
    return (await this.pricing.customerRate(seller.id, mode, product, { ownSources: own })) ?? none;
  }

  private async sellerOrNull(store: HouseAwareStore, countryCode: string) {
    try {
      return await this.stores.seller(store, countryCode);
    } catch (error) {
      if (error instanceof ApiError) return null;
      throw error;
    }
  }

  /** The payment option asked for, else the store's first; the sandbox in test mode when nothing is switched on. */
  private choose(options: PaymentOption[], mode: string, asked?: string): PaymentOption {
    if (asked) {
      const found = options.find(option => option.gateway === asked);
      if (found) return found;
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'payment_method_unavailable', 'This payment method is not available here. List the methods offered first.', 'method');
    }
    if (options[0]) return options[0];
    if (mode === 'test') return { gateway: 'sandbox' };
    throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Payments are not available in your country yet.');
  }

  async start(customer: CustomerWithStore, input: CheckoutInput) {
    if (!customer.emailVerifiedAt) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'email_not_verified', 'Confirm your email before buying: enter the code we emailed you.');
    }
    const store = customer.store;
    const mode = this.stores.mode(store);
    // Fixes an older account's country first (`country_required`), whatever country was sent.
    const home = await this.stores.sellerFor(customer, input.country);
    const product = await this.prisma.product.findUnique({ where: { id: input.product_id } });
    // On bitocard.com the product decides who sells it (docs/BITOCARD_MULTI_WALLETS_PLAN.md): its own market, when it
    // is one of BitoCard's, else the customer's home market. The customer pays from any wallet at BitoCard's rate.
    const seller = product ? await this.stores.sellerForProduct(store, product, home) : home;
    const listed = product && (this.stores.isHouse(store) ? product.listed : await this.prisma.resellerListing.findUnique({ where: { resellerId_productId: { resellerId: seller.id, productId: product.id } } }));
    if (!product || !listed) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'resource_missing', 'No such product.', 'product_id');
    // A reseller's store sells only what its template allows (its categories, or its one product).
    if (!this.stores.isHouse(store) && !templateSells(store, product)) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'resource_missing', 'No such product.', 'product_id');

    // Wallets on: the customer buys only from their wallet. Off: at checkout, or from a balance they still have.
    const walletsOn = await this.customerWallets.enabled(seller, mode);
    if (walletsOn && input.method && input.method !== 'wallet') {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'payment_method_unavailable', 'This store takes payment from your wallet: top it up, then buy.', 'method');
    }
    const fromWallet = walletsOn || input.method === 'wallet';
    const option: PaymentOption = fromWallet ? { gateway: 'sandbox' } : this.choose(await this.stores.paymentOptions(store, seller, mode), mode, input.method);

    // Codes and licence keys are also emailed to the customer, unless they named another address.
    const recipient = { ...input.recipient };
    if (emailedCategories.has(product.category) && !recipient.email) recipient.email = customer.email;
    if ((input.preview || input.quote_id || input.wallet_currency) && !fromWallet) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'Prices are confirmed on the payment page when paying by another method.', input.quote_id ? 'quote_id' : 'preview');
    }
    let quote;
    if (input.quote_id) {
      // The price the customer saw and confirmed: still theirs, for this product, open and unexpired.
      quote = await this.prisma.quote.findUnique({ where: { id: input.quote_id } });
      if (!quote || quote.resellerId !== seller.id || quote.mode !== mode || quote.customerReference !== customer.id || quote.productId !== product.id || quote.status !== 'open' || quote.expiresAt <= new Date()) {
        throw quoteGone();
      }
    } else {
      const presented = await this.quotes.create(
        seller.id,
        mode,
        { product_id: product.id, face_value: input.face_value, quantity: input.quantity, recipient, customer_reference: customer.id },
        // Products from the reseller's own supplier can only be paid into their own gateway.
        { ownSources: Boolean(option.own), storeId: store.id },
      );
      quote = await this.prisma.quote.findUniqueOrThrow({ where: { id: presented.id } });
    }
    // Asked after quoting: on bitocard.com it can depend on the supplier the order is routed to.
    if ((await this.identityCheckNeeded(customer, seller, product.category, quote.supplierCode)) && !(await this.identity.isCustomerVerified(seller.id, mode, customer.id))) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'customer_verification_required', 'Verify your identity before buying this. It takes a few minutes and is needed once.');
    }

    // One number topped up from many accounts is a sign of abuse (farmed promotions cashed out to one phone): refused
    // past the admins' limit, and blocked numbers never (Settings > Fraud controls).
    const sendsTo = product.recipientType === 'phone' ? (quote.recipient as { phone?: string } | null)?.phone : undefined;
    if (sendsTo && this.fraud) await this.fraud.checkRecipient({ phone: sendsTo, customerId: customer.id });
    const counted = () => (sendsTo && this.fraud ? this.fraud.recordRecipient({ phone: sendsTo, customerId: customer.id, storeId: store.id }) : Promise.resolve());

    const payable = fromWallet ? await this.payableWallets(customer, quote.currency) : [quote.currency];
    const walletCurrency = fromWallet ? this.walletCurrencyFor(payable, quote.currency, input.wallet_currency) : quote.currency;
    if (input.preview) {
      const options = await this.walletOptions(customer.id, mode, quote, payable);
      return {
        object: 'checkout_preview' as const,
        quote_id: quote.id,
        amount: minor(quote.priceMinor),
        currency: quote.currency,
        tax: quote.taxName ? { name: quote.taxName, amount: minor(quote.taxMinor) } : null,
        expires_at: quote.expiresAt.toISOString(),
        /** Who it goes to, as the quote checked it: a meter or smartcard's account name and details, for the customer to confirm before paying. */
        recipient: (quote.recipient ?? null) as Record<string, string> | null,
        wallet_balance: options.find(option => option.currency === quote.currency)?.balance ?? 0,
        /** What each of the customer's wallets would pay: the price itself, or converted at BitoCard's rate. */
        wallet_options: options,
      };
    }
    const id = randomUUID();
    if (fromWallet) {
      const paid = await this.payFromWallet({ id, store, customer, seller, mode, quote, productName: product.name, walletCurrency });
      await counted();
      return paid;
    }
    const paymentId = randomUUID();
    let feeChargeId: string | null = null;
    if (option.own) feeChargeId = await this.holdGatewayFee(seller.id, mode, quote, paymentId, product.name, store.id);

    await this.prisma.checkout.create({
      data: {
        id,
        storeId: store.id,
        customerId: customer.id,
        resellerId: seller.id,
        mode,
        quoteId: quote.id,
        gateway: option.gateway,
        amountMinor: quote.priceMinor,
        currency: quote.currency,
        connectionId: option.own?.connectionId ?? null,
        feeChargeId,
      },
    });
    await counted();
    const returnUrl = new URL(input.return_url);
    returnUrl.searchParams.set('checkout', id);
    try {
      await this.payments.openPayment({
        id: paymentId,
        resellerId: seller.id,
        mode,
        purpose: 'checkout',
        gateway: option.gateway,
        own: option.own,
        reference: `bc_chk_${id.replaceAll('-', '')}`,
        amount: quote.priceMinor,
        country: seller.country!,
        currency: quote.currency,
        payer: { email: customer.email, name: customer.name },
        returnUrl: returnUrl.toString(),
        description: quote.quantity > 1 ? `${quote.quantity} x ${product.name}` : product.name,
        category: product.category,
      });
      await this.prisma.checkout.update({ where: { id }, data: { paymentId } });
    } catch (error) {
      await this.prisma.checkout.update({ where: { id }, data: { status: 'failed', failureReason: 'The payment could not be started.' } });
      if (feeChargeId) await this.fees.release(feeChargeId).catch(err => this.logger.error({ err, checkoutId: id }, 'Fee hold not released'));
      throw error;
    }
    return this.present((await this.load({ id }))!);
  }

  /** The wallets a purchase can be paid from: the price's own currency first, then every wallet the customer holds. */
  private async payableWallets(customer: CustomerWithStore, priceCurrency: string) {
    const { held } = await this.customerWallets.walletsOf(customer);
    return [...new Set([priceCurrency, ...held])];
  }

  /** The wallet a purchase is paid from: the price's own currency by default, else any the customer holds. */
  private walletCurrencyFor(payable: string[], priceCurrency: string, asked?: string) {
    const currency = asked ? asked.toUpperCase() : priceCurrency;
    if (!payable.includes(currency)) throw currencyNotHeld(currency);
    return currency;
  }

  /** Each wallet's balance and what it would pay for this quote (at BitoCard's rate; null while a rate is paused). */
  private async walletOptions(customerId: string, mode: Checkout['mode'], quote: { priceMinor: bigint; currency: string }, payable: string[]) {
    return Promise.all(
      payable.map(async currency => {
        const amount = currency === quote.currency ? quote.priceMinor : ((await this.fx.covering(quote.priceMinor, quote.currency, currency).catch(() => null))?.amount ?? null);
        const balance = await this.customerWallets.balance(customerId, mode, currency);
        return { currency, amount: amount === null ? null : minor(amount), balance: minor(balance), enough: amount !== null && balance >= amount };
      }),
    );
  }

  /**
   * Pays a checkout from the customer's wallet: in one step the price leaves their wallet for the seller's
   * `customer_payments` (exactly as a gateway payment arrives) and the checkout is paid; then the order is placed as
   * usual. From another wallet, the price is converted at BitoCard's rate (`FxService.covering`, rounded up)
   * through BitoCard's currency exchange accounts, and recorded on the checkout so a refund goes back exactly. A
   * wallet too low refuses it, saying how much to add, and nothing is kept.
   */
  private async payFromWallet(input: {
    id: string;
    store: Store;
    customer: CustomerWithStore;
    seller: { id: string };
    mode: Checkout['mode'];
    quote: { id: string; priceMinor: bigint; currency: string; quantity: number };
    productName: string;
    walletCurrency: string;
  }) {
    const { id, customer, seller, mode, quote, walletCurrency } = input;
    const converted = walletCurrency !== quote.currency;
    const cost = converted ? (await this.fx.covering(quote.priceMinor, quote.currency, walletCurrency)).amount : quote.priceMinor;
    const balance = await this.customerWallets.balance(customer.id, mode, walletCurrency);
    const short = () =>
      new ApiError(
        HttpStatus.PAYMENT_REQUIRED,
        'invalid_request_error',
        'wallet_balance_low',
        `Your ${walletCurrency === quote.currency ? '' : walletCurrency === 'USD' ? 'US dollar ' : `${walletCurrency} `}wallet has ${formatMoney(balance, walletCurrency)}. Add ${formatMoney(cost - balance > 0n ? cost - balance : cost, walletCurrency)} to buy this.`,
      );
    if (balance < cost) throw short();
    const entry = await this.ledger.prepare({
      mode,
      type: 'wallet_purchase',
      reference: `wallet_purchase:${id}`,
      resellerId: seller.id,
      description: quote.quantity > 1 ? `Paid from wallet: ${quote.quantity} x ${input.productName}` : `Paid from wallet: ${input.productName}`,
      metadata: converted ? { checkout_id: id, conversion: { from: { amount: String(cost), currency: walletCurrency }, to: { amount: String(quote.priceMinor), currency: quote.currency } } } : { checkout_id: id },
      lines: converted
        ? [
            { account: { kind: 'customer_wallet', currency: walletCurrency, customerId: customer.id }, debit: cost },
            { account: { kind: 'currency_exchange', currency: walletCurrency }, credit: cost },
            { account: { kind: 'currency_exchange', currency: quote.currency }, debit: quote.priceMinor },
            { account: { kind: 'customer_payments', currency: quote.currency, resellerId: seller.id }, credit: quote.priceMinor },
          ]
        : [
            { account: { kind: 'customer_wallet', currency: quote.currency, customerId: customer.id }, debit: quote.priceMinor },
            { account: { kind: 'customer_payments', currency: quote.currency, resellerId: seller.id }, credit: quote.priceMinor },
          ],
    });
    try {
      await this.prisma.$transaction(async tx => {
        await tx.checkout.create({
          data: {
            id,
            storeId: input.store.id,
            customerId: customer.id,
            resellerId: seller.id,
            mode,
            quoteId: quote.id,
            gateway: 'wallet',
            amountMinor: quote.priceMinor,
            currency: quote.currency,
            ...(converted ? { walletCurrency, walletAmountMinor: cost } : {}),
            status: 'paid',
          },
        });
        await this.ledger.write(tx, entry);
      });
    } catch (error) {
      // Spent meanwhile (another purchase): nothing was written.
      if (error instanceof ApiError && error.code === 'insufficient_funds') throw short();
      // The same quote paid twice at once: the first one won.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw quoteGone();
      throw error;
    }
    await this.placeOrder(id);
    return this.present((await this.load({ id }))!);
  }

  /**
   * A gift being claimed (docs/BITOCARD_GIFTS_PLAN.md): an ordinary checkout on the sender's account, the claimer's
   * number its recipient, paid from what the sender locked when making the gift. Only the price leaves the lock (to the
   * seller's `customer_payments`, as a wallet purchase); the rest stays there until the gift settles. Refused, with
   * nothing taken, when the price now is more than was locked (`gift_price_changed`) or the product cannot be sold.
   * Returns the checkout once its order is placed (delivered, failed or still on its way).
   */
  async claimGift(input: {
    giftId: string;
    store: Store;
    senderId: string;
    sellerId: string;
    mode: Checkout['mode'];
    productId: string;
    faceValue: bigint;
    /** Airtime and data: the claimer's number. Gift cards: the email the code goes to. */
    recipient: { phone: string } | { email: string };
    lockedMinor: bigint;
    currency: string;
    productName: string;
    /** A giveaway's claim names its checkout first, so the claim is found again when it settles (perhaps at once). */
    checkoutId?: string;
  }) {
    const presented = await this.quotes.create(
      input.sellerId,
      input.mode,
      { product_id: input.productId, face_value: Number(input.faceValue), recipient: input.recipient, customer_reference: input.senderId },
      { ownSources: false, storeId: input.store.id },
    );
    let quote = await this.prisma.quote.findUniqueOrThrow({ where: { id: presented.id } });
    if ('email' in input.recipient) {
      // The codes are the claimer's: their order page is proved by a code emailed to them, never by the sender's sign-in.
      quote = await this.prisma.quote.update({ where: { id: quote.id }, data: { recipient: { ...(quote.recipient as Record<string, string>), gift: 'claimer' } } });
    }
    if (quote.currency !== input.currency || quote.priceMinor > input.lockedMinor) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'gift_price_changed', 'This gift cannot be claimed right now: its price has changed. Its sender has been told.');
    }
    const id = input.checkoutId ?? randomUUID();
    const entry = await this.ledger.prepare({
      mode: input.mode,
      type: 'gift_claim',
      reference: `gift:${input.giftId}:pay:${id}`,
      resellerId: input.sellerId,
      description: `Gift claimed: ${input.productName}${'phone' in input.recipient ? ` for ${input.recipient.phone}` : ''}`,
      metadata: { gift_id: input.giftId, checkout_id: id },
      lines: [
        { account: { kind: 'customer_wallet_locked', currency: quote.currency, customerId: input.senderId }, debit: quote.priceMinor },
        { account: { kind: 'customer_payments', currency: quote.currency, resellerId: input.sellerId }, credit: quote.priceMinor },
      ],
    });
    await this.prisma.$transaction(async tx => {
      await tx.checkout.create({
        data: {
          id,
          storeId: input.store.id,
          customerId: input.senderId,
          resellerId: input.sellerId,
          mode: input.mode,
          quoteId: quote.id,
          gateway: 'gift',
          giftId: input.giftId,
          amountMinor: quote.priceMinor,
          currency: quote.currency,
          status: 'paid',
        },
      });
      await this.ledger.write(tx, entry);
    });
    await this.placeOrder(id);
    return this.prisma.checkout.findUniqueOrThrow({ where: { id } });
  }

  /**
   * Whether this purchase needs the customer's identity check. The market's category rule decides first; then the
   * store's owner can have turned checks off for this customer or for the whole store (a reseller for their store's
   * customers, BitoCard for bitocard.com's). BitoCard's other settings are for bitocard.com only: a supplier whose
   * products need no check, and asking only once some days have passed since the customer's first paid purchase.
   */
  async identityCheckNeeded(customer: CustomerWithStore, seller: { country: string | null }, category: ProductCategory, supplierCode: string | null) {
    const rule = await this.prisma.countryCategory.findUnique({ where: { countryCode_category: { countryCode: seller.country!, category } } });
    if (!rule?.customerVerification || !customer.identityCheck || !customer.store.customerVerification) return false;
    if (!this.stores.isHouse(customer.store)) return true;
    if (supplierCode) {
      const supplier = await this.prisma.supplier.findUnique({ where: { code: supplierCode }, select: { customerVerification: true } });
      if (supplier && !supplier.customerVerification) return false;
    }
    const days = customer.store.verificationGraceDays;
    if (!days) return true;
    const first = await this.prisma.checkout.findFirst({
      where: { customerId: customer.id, status: { in: ['paid', 'completed', 'refund_pending', 'refunded'] } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    return first !== null && Date.now() >= first.createdAt.getTime() + days * 86_400_000;
  }

  /**
   * Before a customer pays into the reseller's own gateway: BitoCard's `gateway_payment` fee is held from their wallet,
   * and the wallet must also cover the order's cost (BitoCard-sourced products) so the customer is never charged for
   * an order that cannot be placed. Customers are told only that the store cannot take the order; the reseller is told why.
   */
  private async holdGatewayFee(resellerId: string, mode: Checkout['mode'], quote: { id: string; priceMinor: bigint; wholesaleMinor: bigint; taxMinor: bigint; source: string; feeMaxMinor: bigint | null }, paymentId: string, name: string, storeId: string) {
    let fee: { id: string } | null = null;
    try {
      // At the credit limit, own-gateway payments wait until what is owed is paid.
      if (mode === 'live') await this.invoices.requireCredit(resellerId);
      fee = await this.fees.hold({ resellerId, storeId, mode, kind: 'gateway_payment', baseMinor: quote.priceMinor, source: { type: 'payment', id: paymentId }, description: `Store payment: ${name}` });
      const cost = quote.source === 'own' ? (quote.feeMaxMinor ?? 0n) : quote.wholesaleMinor + quote.taxMinor;
      const wallet = await this.wallets.wallet(resellerId, mode);
      if (BigInt(wallet.available) < cost) throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'invalid_request_error', 'insufficient_funds', 'The wallet balance is too low for this.');
      return fee.id;
    } catch (error) {
      if (fee) await this.fees.release(fee.id);
      if (error instanceof ApiError && error.code === 'insufficient_funds') {
        await this.inbox.reseller(resellerId, 'store.checkout_refused', {
          // Once a day at most.
          subject: `${mode}:${new Date().toISOString().slice(0, 10)}`,
          title: 'A customer could not buy from your store',
          body: `Your wallet could not cover the cost of ${name} and BitoCard's fee, so the order was turned away before the customer paid. Top up your wallet to keep selling.`,
          link: '/wallet',
          mode,
        });
        throw cannotSell();
      }
      throw error;
    }
  }

  async list(customer: CustomerWithStore, page: { limit?: number; starting_after?: string; show?: CheckoutGroup }) {
    const limit = page.limit ?? 25;
    const rows = await this.prisma.checkout.findMany({
      where: { customerId: customer.id, NOT: { status: 'failed', orderId: null }, ...(page.show ? { status: { in: [...checkoutGroups[page.show]] } } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(page.starting_after ? { cursor: { id: page.starting_after }, skip: 1 } : {}),
      select: { id: true },
    });
    const data = await Promise.all(rows.slice(0, limit).map(async row => this.present((await this.load({ id: row.id }))!)));
    return { object: 'list' as const, data, has_more: rows.length > limit };
  }

  /**
   * The customer's figures for their account home: what they spent (delivered orders, by currency; refunds left out),
   * how many orders they have and how many are on their way, and how many were delivered this calendar month (UTC).
   */
  async summary(customer: CustomerWithStore, now = new Date()) {
    const rows = await this.prisma.checkout.findMany({
      where: { customerId: customer.id, NOT: { status: 'failed', orderId: null } },
      select: { status: true, amountMinor: true, currency: true },
    });
    const spent = new Map<string, bigint>();
    const delivered = rows.filter(item => item.status === 'completed');
    for (const row of delivered) spent.set(row.currency, (spent.get(row.currency) ?? 0n) + row.amountMinor);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const deliveredThisMonth = await this.prisma.order.count({ where: { customerId: customer.id, status: 'completed', completedAt: { gte: monthStart } } });
    return {
      object: 'customer_summary' as const,
      // Most delivered orders first: amounts in different currencies cannot be compared.
      orders_total: [...spent]
        .map(([currency, amount]) => ({ amount: minor(amount), currency, count: delivered.filter(row => row.currency === currency).length }))
        .sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency))
        .map(({ amount, currency }) => ({ amount, currency })),
      orders: {
        total: rows.length,
        in_progress: rows.filter(row => (checkoutGroups.progress as readonly string[]).includes(row.status)).length,
      },
      delivered_this_month: deliveredThisMonth,
    };
  }

  /** One checkout, with its codes once delivered. A checkout still waiting for payment is checked with the gateway first. */
  /** The order a customer's own checkout placed (its VPN access, for example); not found until it has one. */
  async orderFor(customer: CustomerWithStore, id: string) {
    const checkout = await this.prisma.checkout.findUnique({ where: { id }, select: { customerId: true, orderId: true } });
    if (!checkout || checkout.customerId !== customer.id || !checkout.orderId) throw notFound();
    return this.prisma.order.findUniqueOrThrow({ where: { id: checkout.orderId } });
  }

  async get(customer: CustomerWithStore, id: string) {
    let checkout = await this.load({ id });
    if (!checkout || checkout.customerId !== customer.id) throw notFound();
    if (checkout.status === 'awaiting_payment' && checkout.payment?.status === 'pending' && checkout.mode === 'live') {
      await this.payments.requery(checkout.payment).catch(error => this.logger.warn({ err: error, checkoutId: id }, 'Payment check failed'));
      checkout = (await this.load({ id }))!;
    }
    return this.present(checkout, true);
  }

  /**
   * The customer's receipt for a paid checkout: a receipt once the order is delivered (its receipt number), else a
   * payment receipt (paid and on its way, or refunded). Unpaid checkouts have none.
   */
  async receipt(customer: CustomerWithStore, id: string): Promise<CustomerReceipt> {
    const checkout = await this.load({ id });
    if (!checkout || checkout.customerId !== customer.id) throw notFound();
    if (checkout.status === 'awaiting_payment' || checkout.status === 'failed') {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'receipt_unavailable', 'A receipt is issued once the order is paid.');
    }
    const [store, reseller] = await Promise.all([
      this.prisma.store.findUniqueOrThrow({ where: { id: checkout.storeId }, select: { name: true } }),
      this.prisma.reseller.findUniqueOrThrow({ where: { id: checkout.resellerId }, select: { house: true } }),
    ]);
    const order = checkout.order;
    const delivered = order?.status === 'completed' && order.receiptNumber !== null && checkout.status === 'completed';
    const presented = this.present(checkout);
    const paidAt = (checkout.payment?.completedAt ?? checkout.createdAt).toISOString();
    const quantity = checkout.quote.quantity;
    const amount = Number(checkout.amountMinor);
    const tax = checkout.quote.taxName ? { name: checkout.quote.taxName, amount: Number(checkout.quote.taxMinor) } : null;
    const recipient = checkout.quote.recipient as Record<string, unknown> | null;
    const to = recipient ? [recipient.phone, recipient.account, recipient.meter, recipient.smartcard, recipient.email].find(value => typeof value === 'string' && value) : null;
    const refunded = checkout.status === 'refunded' || checkout.status === 'refund_pending';
    return {
      object: 'customer_receipt',
      kind: delivered ? 'receipt' : 'payment_receipt',
      number: delivered ? receiptNumber(order!.receiptNumber)! : paymentReceiptNumber('PAY', checkout.id),
      issued_at: (delivered ? (order!.completedAt ?? order!.updatedAt) : checkout.refundedAt ?? checkout.payment?.completedAt ?? checkout.createdAt).toISOString(),
      mode: checkout.mode,
      status: checkout.status === 'completed' ? 'delivered' : checkout.status === 'paid' ? 'paid' : checkout.status === 'refund_pending' ? 'refund_pending' : 'refunded',
      seller: sellerOfRecord(order?.source === 'own' ? { store: store.name } : null),
      sold_through: store.name,
      logo: reseller.house ? 'bitocard' : null,
      customer: { name: customer.name, email: customer.email },
      items: [
        {
          description: checkout.quote.product.name,
          detail: typeof to === 'string' ? `For ${to}` : null,
          quantity,
          unit_price: Math.round(amount / quantity),
          amount,
        },
      ],
      currency: checkout.currency,
      subtotal: amount - (tax?.amount ?? 0),
      tax,
      total: amount,
      paid: {
        method: presented.method.label,
        amount: presented.charged?.amount ?? amount,
        currency: presented.charged?.currency ?? checkout.currency,
        reference: checkout.payment?.reference ?? paymentReceiptNumber('W', checkout.id),
        paid_at: paidAt,
      },
      refund: refunded ? { amount: presented.charged?.amount ?? amount, currency: presented.charged?.currency ?? checkout.currency, refunded_at: checkout.refundedAt?.toISOString() ?? null } : null,
      for: { type: 'order', id: checkout.id },
    };
  }

  /** A verified-purchase rating: only the customer who received a live, completed gift-card order can leave one. */
  async reviewGiftCard(customer: CustomerWithStore, id: string, input: { rating: number; review?: string }) {
    const checkout = await this.load({ id });
    if (!checkout || checkout.customerId !== customer.id) throw notFound();
    if (checkout.mode !== 'live' || checkout.status !== 'completed' || checkout.quote.product.category !== 'gift_cards') {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'review_unavailable', 'Only a delivered gift card can be rated.');
    }
    const saved = await this.prisma.giftCardReview.upsert({
      where: { checkoutId: id },
      create: { checkoutId: id, customerId: customer.id, productId: checkout.quote.product.id, rating: input.rating, review: input.review?.trim() || null },
      update: { rating: input.rating, review: input.review?.trim() || null },
    });
    const aggregate = await this.prisma.giftCardReview.aggregate({ where: { productId: saved.productId }, _avg: { rating: true }, _count: { rating: true } });
    await this.prisma.product.update({ where: { id: saved.productId }, data: { giftCardRatingAverage: aggregate._avg.rating, giftCardRatingCount: aggregate._count.rating } });
    return { object: 'gift_card_review' as const, rating: saved.rating, review: saved.review, updated_at: saved.updatedAt.toISOString() };
  }

  /**
   * The customer gave up on the payment page: its payment is closed as cancelled, which closes the checkout. Paid after
   * all, it is settled and the order placed instead. A checkout no longer waiting for payment is returned unchanged.
   */
  async cancel(customer: CustomerWithStore, id: string) {
    const checkout = await this.load({ id });
    if (!checkout || checkout.customerId !== customer.id) throw notFound();
    if (checkout.status === 'awaiting_payment' && checkout.payment?.status === 'pending') await this.payments.cancel(checkout.payment);
    return this.present((await this.load({ id }))!, true);
  }

  /** Sandbox checkouts only: finish the payment as paid or failed, and the order it places as delivered or failed. */
  async simulate(customer: CustomerWithStore, id: string, outcome: 'succeeded' | 'failed', order: 'completed' | 'failed' = 'completed') {
    const checkout = await this.load({ id });
    if (!checkout || checkout.customerId !== customer.id) throw notFound();
    if (!checkout.payment) throw notFound();
    this.sandboxOrders.set(id, order);
    try {
      await this.payments.simulate(checkout.payment, outcome);
    } finally {
      this.sandboxOrders.delete(id);
    }
    return this.present((await this.load({ id }))!, true);
  }

  // -- Payments and orders ---------------------------------------------------------------------------------------

  /** The customer paid: charge BitoCard's fee on an own-gateway payment, then place the order (once). */
  private async paid(paymentId: string) {
    const checkout = await this.prisma.checkout.findUnique({ where: { paymentId } });
    if (!checkout) return;
    await this.prisma.checkout.updateMany({ where: { id: checkout.id, status: 'awaiting_payment' }, data: { status: 'paid' } });
    if (checkout.feeChargeId) await this.fees.settle(checkout.feeChargeId);
    await this.placeOrder(checkout.id);
  }

  private async placeOrder(checkoutId: string) {
    const checkout = await this.prisma.checkout.findUniqueOrThrow({ where: { id: checkoutId } });
    if (checkout.status !== 'paid' || checkout.orderId) return;
    const existing = await this.prisma.order.findUnique({ where: { quoteId: checkout.quoteId } });
    if (existing) {
      // Placed by an earlier attempt that stopped before recording it.
      await this.prisma.checkout.update({ where: { id: checkout.id }, data: { orderId: existing.id } });
      if (existing.status !== 'processing') await this.orderSettled(existing.id, existing.status === 'completed' ? 'completed' : 'failed');
      return;
    }
    try {
      const simulate = checkout.mode === 'test' ? (this.sandboxOrders.get(checkout.id) ?? 'completed') : undefined;
      const order = await this.orders.create(
        checkout.resellerId,
        checkout.mode,
        { quote_id: checkout.quoteId, simulate },
        // Paid into the reseller's own gateway, the cost comes from their wallet; otherwise from what the customer paid.
        { customerId: checkout.customerId, funding: checkout.connectionId ? 'wallet' : 'customer' },
      );
      await this.prisma.checkout.update({ where: { id: checkout.id }, data: { orderId: order.id } });
      // An order that settled at once was reported before its ID was recorded here.
      if (order.status !== 'processing') await this.orderSettled(order.id, order.status === 'completed' ? 'completed' : 'failed');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // Another run (the request and the checkout job) may have placed the order with this quote meanwhile: follow
      // that order instead of refunding a customer whose order is going ahead.
      const placed = await this.prisma.order.findUnique({ where: { quoteId: checkout.quoteId } });
      if (placed) {
        await this.prisma.checkout.updateMany({ where: { id: checkout.id, orderId: null }, data: { orderId: placed.id } });
        if (placed.status !== 'processing') await this.orderSettled(placed.id, placed.status === 'completed' ? 'completed' : 'failed');
        return;
      }
      // Refused before anything was bought (the product is no longer available, or the reseller's wallet is short):
      // the customer gets their money back.
      this.logger.warn({ checkoutId, code: error.code }, 'Paid checkout could not be ordered; refunding');
      const moved = await this.prisma.checkout.updateMany({
        where: { id: checkout.id, status: 'paid', orderId: null },
        data: { status: 'refund_pending', refundKind: 'undelivered', failureReason: 'The product could not be supplied. Your payment is being refunded.' },
      });
      if (moved.count === 1 && error.code === 'insufficient_funds') {
        await this.inbox.reseller(checkout.resellerId, 'store.checkout_refused', {
          subject: `${checkout.mode}:${new Date().toISOString().slice(0, 10)}`,
          title: 'A paid store order could not be placed',
          body: 'Your wallet could not cover the cost of an order a customer had paid for, so the customer is being refunded. Top up your wallet to keep selling.',
          link: '/wallet',
          mode: checkout.mode,
        });
      }
      await this.refund(checkout.id);
    }
  }

  /** The payment failed or was abandoned: nothing was taken, and BitoCard's fee hold goes back. */
  private async unpaid(paymentId: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    const checkout = await this.prisma.checkout.findUnique({ where: { paymentId } });
    await this.prisma.checkout.updateMany({
      where: { paymentId, status: 'awaiting_payment' },
      data: { status: 'failed', failureReason: payment?.failureReason ?? 'The payment was not completed.' },
    });
    if (checkout?.feeChargeId) await this.returnFee(checkout.feeChargeId, 'The customer did not pay');
  }

  /** BitoCard's gateway fee when the sale came to nothing: a hold is released, a charged fee refunded. */
  private async returnFee(chargeId: string, reason: string) {
    const charge = await this.prisma.feeCharge.findUnique({ where: { id: chargeId } });
    if (charge?.status === 'held') await this.fees.release(chargeId);
    else if (charge?.status === 'charged') await this.fees.refund(chargeId, null, reason);
  }

  private async orderSettled(orderId: string, outcome: 'completed' | 'failed' | 'refunded') {
    const checkout = await this.load({ orderId });
    if (!checkout) return;
    const product = checkout.quote.product;
    const recipient = { customerId: checkout.customerId, storeId: checkout.storeId };
    if (outcome === 'completed') {
      const done = await this.prisma.checkout.updateMany({ where: { id: checkout.id, status: 'paid' }, data: { status: 'completed' } });
      // A gift's sender hears from the gift itself, not as an order of their own.
      if (done.count === 1 && checkout.giftId) await this.giftHooks?.settled(checkout.giftId, checkout.id, 'completed');
      else if (done.count === 1) {
        await this.inbox.customer(recipient, 'customer.order.completed', {
          subject: checkout.id,
          title: `${product.name} delivered`,
          body: emailedCategories.has(product.category) ? 'Your order is ready. Open it to see your codes; we have also emailed them to you.' : 'Your order has been delivered.',
          link: `/account/orders/${checkout.id}`,
          mode: checkout.mode,
        });
      }
      return;
    }
    // Failed after payment.
    const moved = await this.prisma.checkout.updateMany({
      where: { id: checkout.id, status: { in: ['paid', 'completed'] } },
      data: { status: 'refund_pending', refundKind: 'undelivered', failureReason: 'Your order could not be completed. Your payment is being refunded.' },
    });
    if (moved.count === 1 && checkout.giftId) await this.refund(checkout.id);
    else if (moved.count === 1) {
      await this.inbox.customer(recipient, 'customer.order.failed', {
        subject: checkout.id,
        title: `${product.name} could not be delivered`,
        body: `We could not complete your order, so we are refunding ${formatMoney(checkout.amountMinor, checkout.currency)} to ${checkout.gateway === 'wallet' ? 'your wallet' : 'how you paid'}.`,
        link: `/account/orders/${checkout.id}`,
        mode: checkout.mode,
      });
      await this.refund(checkout.id);
    }
  }

  /**
   * A finance admin refunded the delivered order (the order service has already reversed the sale): the customer's
   * payment goes back in full to how they paid.
   */
  private async refundDelivered(orderId: string) {
    const checkout = await this.prisma.checkout.findUnique({ where: { orderId } });
    if (!checkout) return;
    // `paid` too: a checkout whose delivery was not recorded (the request stopped after the order completed).
    await this.prisma.checkout.updateMany({ where: { id: checkout.id, status: { in: ['completed', 'paid'] } }, data: { status: 'refund_pending', refundKind: 'admin', failureReason: null } });
    await this.refund(checkout.id);
  }

  /**
   * Returns the customer's payment in full to how they paid (BitoCard's gateway, or the reseller's own account). Sent
   * once (the refund's ID is kept), checked until the gateway confirms it, then booked. Never throws.
   */
  async refund(checkoutId: string) {
    const found = await this.prisma.checkout.findUnique({ where: { id: checkoutId }, include: { payment: true } });
    // Paid from the wallet (or a gift's lock): straight back to it (no gateway).
    if (found?.status === 'refund_pending' && (found.gateway === 'wallet' || found.gateway === 'gift')) {
      await this.refunded(found.id);
      return (await this.prisma.checkout.findUniqueOrThrow({ where: { id: found.id } })).status;
    }
    const checkout = found;
    if (!checkout || checkout.status !== 'refund_pending' || !checkout.payment) return checkout?.status ?? null;
    const payment = checkout.payment;
    const provider = await this.payments.providerFor(payment);
    if (!provider) {
      this.logger.error({ checkoutId, provider: payment.provider, own: Boolean(payment.connectionId) }, 'Refund needs a payment gateway that is no longer set up');
      await this.prisma.checkout.update({ where: { id: checkout.id }, data: { refundAttempts: { increment: 1 } } });
    } else {
      // Only one run sends or checks a refund at a time: claim the row by its last change (the request that settled the
      // order and the checkout job can both get here).
      const claimed = await this.prisma.checkout.updateMany({ where: { id: checkout.id, status: 'refund_pending', updatedAt: checkout.updatedAt }, data: { updatedAt: new Date() } });
      if (claimed.count === 0) return (await this.prisma.checkout.findUniqueOrThrow({ where: { id: checkout.id } })).status;
      // The same reference on every retry, so the gateway recognises a refund it already made after a timeout; a new one
      // only after the gateway refused (`refundAttempts` counts refusals), since a refused reference cannot be reused.
      const base = `bc_rf_${checkout.id.replaceAll('-', '')}`;
      const ref = { ...paymentRef(payment), refundReference: checkout.refundAttempts > 0 ? `${base}_${checkout.refundAttempts}` : base };
      try {
        const result = checkout.refundReference ? await provider.refundStatus({ ...ref, providerRefundId: checkout.refundReference }) : await provider.refund(ref);
        if (!checkout.refundReference || result.status === 'failed') {
          await this.prisma.checkout.update({
            where: { id: checkout.id },
            data: { refundReference: result.status === 'failed' ? null : result.providerRefundId, refundAttempts: { increment: result.status === 'failed' ? 1 : 0 } },
          });
        }
        if (result.status === 'refunded') await this.refunded(checkout.id);
        if (result.status === 'failed') this.logger.error({ checkoutId, reason: result.failureReason }, 'Refund refused by the provider');
      } catch (error) {
        const definite = error instanceof ProviderError && error.definite;
        if (definite) await this.prisma.checkout.update({ where: { id: checkout.id }, data: { refundAttempts: { increment: 1 } } });
        this.logger.warn({ err: error instanceof Error ? error.message : 'unknown', checkoutId }, 'Refund not sent yet; the checkout job retries');
      }
    }
    const after = await this.prisma.checkout.findUniqueOrThrow({ where: { id: checkout.id } });
    if (after.status === 'refund_pending' && after.refundAttempts >= maxRefundAttempts && checkout.refundAttempts < maxRefundAttempts) {
      const where = payment.connectionId ? `the reseller's own ${payment.provider} account` : payment.provider;
      await this.inbox.admins('admin.checkout.refund_stuck', {
        subject: checkout.id,
        title: 'A customer refund needs attention',
        body: `A refund of ${formatMoney(checkout.amountMinor, checkout.currency)} through ${where} failed ${maxRefundAttempts} times. Refund the customer by hand.`,
        link: '/orders',
        mode: checkout.mode,
      });
    }
    return after.status;
  }

  private async refunded(checkoutId: string) {
    const checkout = await this.prisma.checkout.findUniqueOrThrow({ where: { id: checkoutId }, include: { payment: true } });
    // Paid through BitoCard's gateway: what the customer paid leaves `customer_payments` (to the gateway, or back to the
    // customer's wallet when they paid from it). The reseller's own gateway never touched BitoCard's ledger.
    const toWallet = checkout.gateway === 'wallet';
    // A gift's undelivered claim goes back into the sender's lock (the gift reopens); a delivered one an admin refunded
    // goes to their spendable wallet, as the gift is over.
    const toLock = checkout.gateway === 'gift' && checkout.refundKind !== 'admin';
    const toSender = checkout.gateway === 'gift' && !toLock;
    const entry = checkout.connectionId
      ? null
      : await this.ledger.prepare({
          mode: checkout.mode,
          type: 'checkout_refund',
          reference: `checkout_refund:${checkout.id}`,
          resellerId: checkout.resellerId,
          description: checkout.refundKind === 'admin' ? 'Customer refunded: order refunded' : 'Customer refunded: order not delivered',
          metadata: { checkout_id: checkout.id, payment_id: checkout.paymentId },
          lines: [
            { account: { kind: 'customer_payments', currency: checkout.currency, resellerId: checkout.resellerId }, debit: checkout.amountMinor },
            ...(toWallet && checkout.walletCurrency && checkout.walletAmountMinor
              ? // Paid from the US dollar wallet: exactly what left it goes back, through the same exchange accounts.
                [
                  { account: { kind: 'currency_exchange' as const, currency: checkout.currency }, credit: checkout.amountMinor },
                  { account: { kind: 'currency_exchange' as const, currency: checkout.walletCurrency }, debit: checkout.walletAmountMinor },
                  { account: { kind: 'customer_wallet' as const, currency: checkout.walletCurrency, customerId: checkout.customerId }, credit: checkout.walletAmountMinor },
                ]
              : [
                  toLock
                    ? { account: { kind: 'customer_wallet_locked' as const, currency: checkout.currency, customerId: checkout.customerId }, credit: checkout.amountMinor }
                    : toWallet || toSender
                      ? { account: { kind: 'customer_wallet' as const, currency: checkout.currency, customerId: checkout.customerId }, credit: checkout.amountMinor }
                      : { account: { kind: 'provider_balance' as const, currency: checkout.currency, provider: checkout.payment!.provider }, credit: checkout.amountMinor },
                ]),
          ],
        });
    const done = await this.prisma.$transaction(async tx => {
      const claimed = await tx.checkout.updateMany({ where: { id: checkout.id, status: 'refund_pending' }, data: { status: 'refunded', refundedAt: new Date() } });
      if (claimed.count === 1 && entry) await this.ledger.write(tx, entry);
      return claimed.count === 1;
    });
    if (!done) return;
    if (toLock) {
      await this.giftHooks?.settled(checkout.giftId!, checkout.id, 'failed');
      return;
    }
    // BitoCard keeps its gateway fee only for a sale that was delivered.
    if (checkout.feeChargeId && checkout.refundKind !== 'admin') {
      await this.returnFee(checkout.feeChargeId, 'The order was not delivered').catch(error => this.logger.error({ err: error, checkoutId }, 'Gateway fee not returned'));
    }
    await this.inbox.customer({ customerId: checkout.customerId, storeId: checkout.storeId }, 'customer.order.refunded', {
      subject: checkout.id,
      title: `${checkout.walletCurrency && checkout.walletAmountMinor ? formatMoney(checkout.walletAmountMinor, checkout.walletCurrency) : formatMoney(checkout.amountMinor, checkout.currency)} refunded`,
      body: toWallet || toSender ? 'Your refund is back in your wallet, ready to spend.' : 'Your refund has been sent to how you paid. Banks and mobile money providers can take a few days to show it.',
      link: `/account/orders/${checkout.id}`,
      mode: checkout.mode,
    });
  }

  /**
   * The `checkout` job: places orders for paid checkouts whose order was not placed (the request stopped), retries
   * and checks refunds, and closes checkouts whose payment failed. Safe to run twice or late.
   */
  async job(now = new Date()) {
    const outcome = { ordered: 0, refunds: 0, closed: 0 };
    const stalled = await this.prisma.checkout.findMany({ where: { status: 'paid', orderId: null, updatedAt: { lt: new Date(now.getTime() - minute) } }, take: 50 });
    for (const checkout of stalled) {
      try {
        // A fee left held by an interrupted request is charged before the order (settling twice is harmless).
        if (checkout.feeChargeId) await this.fees.settle(checkout.feeChargeId);
        await this.placeOrder(checkout.id);
      } catch (error) {
        this.logger.error({ err: error, checkoutId: checkout.id }, 'Could not place the order');
      }
      outcome.ordered += 1;
    }
    const refunds = await this.prisma.checkout.findMany({ where: { status: 'refund_pending', refundAttempts: { lt: maxRefundAttempts } }, take: 50 });
    for (const checkout of refunds) {
      if ((await this.refund(checkout.id)) === 'refunded') outcome.refunds += 1;
    }
    const unpaid = await this.prisma.checkout.findMany({ where: { status: 'awaiting_payment', payment: { status: 'failed' } }, select: { paymentId: true }, take: 100 });
    for (const checkout of unpaid) {
      if (checkout.paymentId) await this.unpaid(checkout.paymentId);
      outcome.closed += 1;
    }
    return outcome;
  }
}

/** A gift claim's recipient as its sender sees it: the claimer's email masked, nothing BitoCard added. */
function giftRecipient(recipient: unknown, gift: boolean) {
  if (!recipient || !gift) return recipient ?? null;
  const rest = { ...(recipient as Record<string, string>) };
  delete rest.gift;
  return { ...rest, ...(rest.email ? { email: maskEmail(rest.email) } : {}) };
}
