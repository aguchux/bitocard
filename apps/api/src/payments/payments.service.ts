import { InvoicesService } from '../billing/invoices.service.js';
import { Encryption } from '../common/encryption.js';
import { SettingsService } from '../settings/settings.service.js';
import { createHmac, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { type LedgerMode, type Payment, Prisma, type ReservedAccount } from '../generated/prisma/client.js';

const Decimal = Prisma.Decimal;
import { type Line, LedgerService, type Tx } from '../ledger/ledger.service.js';
import { minor } from '../ledger/mode.js';
import { WalletService } from '../ledger/wallet.service.js';
import { FxService } from '../fx/fx.service.js';
import { PaymentMethodsService } from './payment-methods.service.js';
import { type PaymentGateway, paymentGateways, PaymentProviders, providerUnavailable, routeHasPaystack, routeNeedsBvn } from './payment-providers.js';
import { ProviderError } from './provider-error.js';
import { EventsService } from '../webhooks/events.service.js';
import { InboxService } from '../notifications/inbox.service.js';
import { formatMoney } from '../notifications/templates.js';
import type { ChargeResult, CheckoutProvider, PaymentRef, ReservedAccountProvider } from './providers.js';
import { PaystackProvider, PaystackValidationPending, paystackValidationFailed, paystackValidationPending } from './paystack.provider.js';
import { releaseHeldPayment } from './funding-hold.js';

/** What a payment record gives its provider to look it up: what the gateway charged (another currency, if it did). */
export const paymentRef = (payment: Payment): PaymentRef => ({
  reference: payment.reference,
  providerTransactionId: payment.providerTransactionId,
  amount: payment.chargeAmountMinor ?? payment.amountMinor,
  currency: payment.chargeCurrency ?? payment.currency,
});

/** An amount the gateway reported in the payment's charge currency, in the payment's own currency (proportionally). */
export function inPaymentCurrency(payment: Pick<Payment, 'amountMinor' | 'chargeAmountMinor'>, charged: bigint) {
  if (!payment.chargeAmountMinor) return charged;
  return (charged * payment.amountMinor) / payment.chargeAmountMinor;
}

/** Told when a checkout payment is confirmed or fails (the checkout then places the order or closes). */
export type CheckoutListener = { paid(paymentId: string): Promise<void>; failed(paymentId: string): Promise<void> };

/** Finds the provider for a payment taken through a reseller's own gateway connection (null when it is no longer usable). */
export type OwnGatewayResolver = (connectionId: string, gateway: string) => Promise<CheckoutProvider | null>;

/** Refusals before finance is asked to refund unmatched money by hand. */
const maxUnmatchedRefundAttempts = 5;

/** Why a payment page was closed: the payer cancelled it, or it was not paid within the timeout. */
export const cancelled = 'You cancelled this payment.';
const notCompleted = 'The payment was not completed in time.';

const paymentInProgress = () =>
  new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'payment_in_progress', 'This payment has been made and is still being confirmed, so it cannot be cancelled.');

const cannotCheckPayment = () =>
  new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'payment_check_unavailable', 'We could not check this payment with the payment provider just now. Try again in a minute.');

export const testModeOnly = () =>
  new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'livemode_not_allowed', 'Simulations work only in test mode (the sandbox).');

export const resellerNotVerified = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'reseller_not_verified', 'Live money movements are available once your business is verified. Use the sandbox until then.');

const notFound = (what: string) => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', `No such ${what}.`);

export function presentTopUp(payment: Payment) {
  return {
    object: 'top_up' as const,
    id: payment.id,
    mode: payment.mode,
    status: payment.status,
    /** checkout (card or other payment page) or bank_transfer (into a reserved bank account). */
    source: payment.purpose === 'reserved_account_deposit' ? ('bank_transfer' as const) : ('checkout' as const),
    amount: minor(payment.amountMinor),
    currency: payment.currency,
    /** The gateway the payer used (`stripe`, `flutterwave`, `monnify`, `pawapay`, `paystack`, `paypal`; `sandbox` in test mode); bank transfers name the account's provider. */
    method: payment.provider,
    checkout_url: payment.status === 'pending' ? payment.checkoutUrl : null,
    failure_reason: payment.failureReason,
    created_at: payment.createdAt.toISOString(),
    completed_at: payment.completedAt?.toISOString() ?? null,
  };
}

const reservedAccountBusy = () =>
  new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'reserved_account_in_progress', 'Your account number is being opened. Refresh in a minute.');

export function presentReservedAccount(account: ReservedAccount) {
  return {
    object: 'reserved_account' as const,
    id: account.id,
    mode: account.mode,
    currency: account.currency,
    bank_name: account.bankName,
    account_number: account.accountNumber,
    account_name: account.accountName,
    created_at: account.createdAt.toISOString(),
  };
}

/**
 * Money coming into reseller wallets: checkout top-ups and transfers into reserved bank accounts.
 * A wallet is credited only after the provider confirms the payment, and each provider transaction exactly once.
 */
/** A name as the first word and the rest (the bank asks for first and last names). */
/** A request to open reserved accounts is claimed for this long while the provider is asked (its calls time out at 15 s). */
const reservedClaimMs = 60_000;
/** How far back the sweep looks for transfers whose notification never came, and how many pages it reads. */
const depositSweepDays = 3;
const depositSweepPages = 20;

type AccountAsk = { email: string; name: string; bvn?: string; firstName?: string; lastName?: string; phone?: string; bankCode?: string; bankAccountNumber?: string };

/** Nigeria through Paystack: the bank account linked to the BVN, required live where Paystack is in the market's order. */
type LinkedBank = { bank_code?: string; account_number?: string };

/** Paystack's validation of a wallet's owner, while it is being checked or after it was refused (with Paystack's reason). */
export type AccountValidation = { status: 'checking' } | { status: 'failed'; reason: string } | null;

const validatingError = () =>
  new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'reserved_account_validating', 'Paystack is checking the BVN and bank account. The account number appears here once they pass, usually within a few minutes.');

function linkedBank(input: LinkedBank, required: boolean) {
  if (!required) return {};
  if (!input.bank_code) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Choose the bank of an account linked to the BVN: Paystack checks the BVN with it.', 'bank_code');
  if (!input.account_number) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Enter the number of a bank account linked to the BVN: Paystack checks the BVN with it.', 'account_number');
  return { bankCode: input.bank_code, bankAccountNumber: input.account_number };
}

const dayKey = (date: Date) => date.toISOString().slice(0, 10);

const sandboxBanks = [
  { code: '044', name: 'Access Bank' },
  { code: '058', name: 'Guaranty Trust Bank' },
  { code: '999992', name: 'OPay' },
  { code: '057', name: 'Zenith Bank' },
];
let bankCache: { at: number; banks: Array<{ code: string; name: string }> } | null = null;

function splitName(name: string) {
  const [first, ...rest] = name.trim().split(/\s+/);
  return { firstName: first, lastName: rest.join(' ') || first };
}

/** A Ghanaian phone number in international form (+233 and nine digits), or the refusal asking for it. */
export function ghanaPhone(phone: string | null | undefined) {
  const digits = (phone ?? '').replace(/[^\d+]/g, '');
  const normalised = digits.startsWith('+233') ? digits : digits.startsWith('233') ? `+${digits}` : digits.startsWith('0') ? `+233${digits.slice(1)}` : digits;
  if (!/^\+233\d{9}$/.test(normalised)) {
    throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Enter a Ghanaian phone number: the bank needs it to open the account.', 'phone');
  }
  return normalised;
}

/** Refused: the wallet's own currency is funded only by transfer to the person's own account number here. */
export const bankAccountRequired = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'conflict_error',
    'bank_account_required',
    'Add money to this wallet by bank transfer to your own account number. Get one on the wallet page.',
    'method',
  );

/**
 * A date of birth (`YYYY-MM-DD`) for opening a bank account number: a real date, at least 18 years ago and at most
 * 120. Refused with `date_of_birth_invalid`.
 */
export function birthDateOf(value: string | undefined | null, required: boolean) {
  if (!value) {
    if (!required) return null;
    throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Enter your date of birth: it is needed to open your account number.', 'date_of_birth');
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  const invalid = () => new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'date_of_birth_invalid', 'Enter a real date of birth: you must be at least 18.', 'date_of_birth');
  if (!date || date.toISOString().slice(0, 10) !== value) throw invalid();
  const now = new Date();
  const years = (from: number) => new Date(Date.UTC(now.getUTCFullYear() - from, now.getUTCMonth(), now.getUTCDate()));
  if (date > years(18) || date < years(120)) throw invalid();
  return date;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');
  private checkoutListener: CheckoutListener | null = null;
  private walletFunded: ((event: { sourceId: string; customerId: string; mode: LedgerMode; currency: string; amountMinor: bigint }) => Promise<unknown>) | null = null;
  private ownGateway: OwnGatewayResolver = async () => null;

  /** Admin integration settings over the environment, read fresh on every use. */
  private get config() {
    return this.integrations.config;
  }

  constructor(
    private readonly invoices: InvoicesService,
    private readonly integrations: IntegrationsService,
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly wallets: WalletService,
    private readonly providers: PaymentProviders,
    private readonly events: EventsService,
    private readonly settings: SettingsService,
    private readonly inbox: InboxService,
    private readonly methods: PaymentMethodsService,
    private readonly fx: FxService,
  ) {}

  /** How long a payment page may stay unpaid before it is closed (admin: Settings > Integrations > Customer checkout). */
  private get timeoutMs() {
    return this.config.PAYMENT_TIMEOUT_MINUTES * 60_000;
  }

  private expired(payment: Payment) {
    return Date.now() - payment.createdAt.getTime() > this.timeoutMs;
  }

  /** Promotions hear of money added to a customer's wallet (registered once at start-up), for the top-up bonus. */
  onWalletFunded(listener: NonNullable<PaymentsService['walletFunded']>) {
    this.walletFunded = listener;
  }

  /** The checkout service listens for its payments (registered once at start-up). */
  onCheckout(listener: CheckoutListener) {
    this.checkoutListener = listener;
  }

  /** The checkout service builds providers for resellers' own gateway connections (registered once at start-up). */
  onOwnGateway(resolver: OwnGatewayResolver) {
    this.ownGateway = resolver;
  }

  /**
   * The provider that took a payment: the sandbox, BitoCard's gateway, or the reseller's own account for payments
   * through their connection. Null when it is no longer set up (it is then left pending, never guessed).
   */
  async providerFor(payment: Pick<Payment, 'provider' | 'connectionId' | 'mode'>): Promise<CheckoutProvider | null> {
    if (payment.provider === 'sandbox') return this.providers.sandbox;
    if (payment.connectionId) return this.ownGateway(payment.connectionId, payment.provider);
    return this.providers.checkoutByName(payment.provider);
  }

  /** Tells the owner and finance that money reached the wallet. */
  private async toppedUp(payment: { id: string; resellerId: string; mode: LedgerMode; amountMinor: bigint; currency: string }, how: string) {
    // A live top-up pays what the reseller owes first.
    if (payment.mode === 'live') await this.invoices.payFromTopUps(payment.resellerId);
    return this.inbox.reseller(payment.resellerId, 'top_up.credited', {
      subject: payment.id,
      title: `${formatMoney(payment.amountMinor, payment.currency)} added to your wallet`,
      body: `Your ${how} has been confirmed and added to your wallet.`,
      link: '/wallet',
      mode: payment.mode,
    });
  }

  /**
   * Whether a wallet in `currency` is funded through its owner's own account number: the market's own currency where
   * `static_account_funding` is on (Nigeria and Ghana). Every customer and reseller there may open one, the date of birth
   * is asked, and manual bank deposits are not offered. US dollars and other currencies never are.
   */
  async staticFunding(country: { code: string; currency: string }, currency: string) {
    return currency === country.currency && (await this.settings.isOnForCountry('static_account_funding', country.code));
  }

  /**
   * The gateways a wallet funded through its account number may still use beside it: Paystack where
   * `static_account_paystack` is on (Nigeria and Ghana), pawaPay's mobile money where `static_account_pawapay` is on
   * (Ghana). Null: the wallet is not funded that way, so every gateway the market offers.
   */
  async staticGateways(country: { code: string; currency: string }, currency: string): Promise<PaymentGateway[] | null> {
    if (!(await this.staticFunding(country, currency))) return null;
    const beside: PaymentGateway[] = [];
    if (await this.settings.isOnForCountry('static_account_paystack', country.code)) beside.push('paystack');
    if (await this.settings.isOnForCountry('static_account_pawapay', country.code)) beside.push('pawapay');
    return beside;
  }

  /** The market's offered gateways, narrowed to those a wallet funded through its account number may use. */
  async walletGateways(offered: PaymentGateway[], country: { code: string; currency: string }, currency: string) {
    const allowed = await this.staticGateways(country, currency);
    return allowed ? offered.filter(gateway => allowed.includes(gateway)) : offered;
  }

  /** Whether a wallet is funded only by bank transfer to its owner's own account number, with no gateway beside it. */
  async staticAccountOnly(country: { code: string; currency: string }, currency: string) {
    const allowed = await this.staticGateways(country, currency);
    return allowed !== null && allowed.length === 0;
  }

  /** An HMAC of a BVN (keyed with `ENCRYPTION_KEY`): lets BitoCard tell one BVN opened an account without keeping it. */
  bvnFingerprint(bvn: string) {
    const key = this.integrations.env.ENCRYPTION_KEY;
    if (!key) throw new Error('ENCRYPTION_KEY is not configured');
    return createHmac('sha256', key).update(`bvn:${bvn}`).digest('hex');
  }

  /** Who the provider should treat as the payer: the signed-in person, or the business owner for API keys. */
  async contactFor(resellerId: string, userId: string | null) {
    const user = userId
      ? await this.prisma.user.findUniqueOrThrow({ where: { id: userId } })
      : (await this.prisma.resellerMember.findFirstOrThrow({ where: { resellerId, role: 'owner' }, include: { user: true } })).user;
    return { email: user.email, name: user.name, phone: user.phoneVerifiedAt ? user.phone : null };
  }

  // -- Checkout top-ups ------------------------------------------------------------------------------------------

  /**
   * The ways a reseller can top up a wallet now, best first (the market's methods an admin switched on that take the
   * wallet's currency: their country's, or US dollars).
   */
  async topUpMethods(resellerId: string, mode: LedgerMode, asked?: string) {
    const { country, currency } = await this.wallets.walletCurrency(resellerId, asked);
    const payer = { code: country.code, currency };
    // Funded through the reseller's own account number here: only the gateways allowed beside it (Paystack in Nigeria), or none.
    const offered = await this.walletGateways(await this.methods.offered('wallet_top_up', payer, mode), country, currency);
    return { object: 'list' as const, data: await Promise.all(offered.map(gateway => this.methods.describe(gateway, payer))) };
  }

  async createTopUp(resellerId: string, mode: LedgerMode, payer: { email: string; name: string }, input: { amount: number; method?: string; return_url?: string; currency?: string }) {
    const { reseller, country, currency } = await this.wallets.walletCurrency(resellerId, input.currency);
    if (mode === 'live' && reseller.status !== 'active') throw resellerNotVerified();
    const allowed = await this.staticGateways(country, currency);
    let gateway: PaymentGateway | 'sandbox';
    if (allowed) {
      // Funded through the reseller's own account number: only Paystack beside it where allowed (Nigeria), else refused.
      const offered = await this.walletGateways(await this.methods.offered('wallet_top_up', { code: country.code, currency }, mode), country, currency);
      if (input.method && !offered.includes(input.method as PaymentGateway)) throw bankAccountRequired();
      if (!offered[0]) throw bankAccountRequired();
      gateway = (input.method as PaymentGateway | undefined) ?? offered[0];
    } else gateway = await this.methods.choose('wallet_top_up', { code: country.code, currency }, mode, input.method);
    const payment = await this.openPayment({
      resellerId,
      mode,
      purpose: 'wallet_top_up',
      gateway,
      reference: `bc_top_${randomUUID().replaceAll('-', '')}`,
      amount: BigInt(input.amount),
      country: country.code,
      currency,
      payer: { email: payer.email, name: reseller.name },
      returnUrl: input.return_url ?? this.config.PAYMENT_RETURN_URL,
      description: 'Wallet top-up',
    });
    return presentTopUp(payment);
  }

  /**
   * Records a payment and opens its payment page with the gateway (the sandbox in test mode). If the page cannot be
   * opened no money can have moved, so the payment is closed as failed and the caller told to try again.
   */
  async openPayment(input: {
    resellerId: string;
    mode: LedgerMode;
    purpose: 'wallet_top_up' | 'checkout' | 'customer_top_up';
    /** A customer's wallet top-up: whose wallet it is credited to. */
    customerId?: string;
    gateway: string;
    reference: string;
    amount: bigint;
    country: string;
    currency: string;
    payer: { email: string; name: string };
    returnUrl: string;
    description: string;
    /** A store checkout's product category (gateways that need a product tax code read it); none for top-ups. */
    category?: string | null;
    /** A reseller's own gateway: its connection and provider (their account). The payment never enters BitoCard's ledger. */
    own?: { connectionId: string; provider: CheckoutProvider };
    id?: string;
  }) {
    const provider: CheckoutProvider =
      input.mode === 'test' || input.gateway === 'sandbox' ? this.providers.sandbox : (input.own?.provider ?? (await this.providers.checkout(input.mode, input.gateway, input.country, input.currency)));
    // Below the gateway's least charge (Stripe: $0.50) no page can open: say so before anything is recorded.
    const least = await this.leastCharge(provider, input.currency);
    if (least !== null && input.amount < least) throw tooSmall(least, input.currency);
    const payment = await this.prisma.payment.create({
      data: {
        id: input.id,
        connectionId: input.own?.connectionId ?? null,
        resellerId: input.resellerId,
        customerId: input.customerId ?? null,
        mode: input.mode,
        purpose: input.purpose,
        provider: provider.name,
        reference: input.reference,
        amountMinor: input.amount,
        currency: input.currency,
        returnUrl: input.returnUrl,
      },
    });
    const open = (charge: { amount: bigint; currency: string }) =>
      provider.createCheckout({
        reference: payment.reference,
        amount: charge.amount,
        currency: charge.currency,
        country: input.country,
        email: input.payer.email,
        name: input.payer.name,
        returnUrl: input.returnUrl,
        description: input.description,
        category: input.category ?? null,
        expiresAt: new Date(payment.createdAt.getTime() + this.timeoutMs),
      });
    try {
      const fallback = provider.fallbackCurrency && provider.fallbackCurrency !== input.currency.toUpperCase() ? provider.fallbackCurrency : null;
      let charge: { amount: bigint; currency: string } | null = fallback && provider.takesCurrency?.(input.currency) === false ? await this.convertCharge(input.amount, input.currency, fallback) : null;
      let page;
      try {
        page = await open(charge ?? { amount: input.amount, currency: input.currency });
      } catch (error) {
        // The gateway cannot take the local currency: charge its fallback (Stripe: US dollars) instead.
        if (charge || !fallback || !(error instanceof ProviderError) || error.code !== 'currency_unsupported') throw error;
        charge = await this.convertCharge(input.amount, input.currency, fallback);
        page = await open(charge);
      }
      return await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          checkoutUrl: page.checkoutUrl,
          providerTransactionId: page.providerTransactionId ?? null,
          ...(charge ? { chargeAmountMinor: charge.amount, chargeCurrency: charge.currency } : {}),
        },
      });
    } catch (error) {
      this.logger.warn({ err: error, paymentId: payment.id, provider: provider.name }, 'Could not start a payment');
      // The gateway's own minimum, in a currency missing from its table: the payer's amount, never an admin's problem.
      if (error instanceof ProviderError && error.code === 'amount_too_small') {
        await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed', failureReason: 'The amount is below the least this payment method takes.', completedAt: new Date() } });
        throw tooSmall(null, input.currency);
      }
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed', failureReason: 'The payment could not be started.', completedAt: new Date() } });
      // A clear refusal (bad credentials, a disabled product) needs an admin: say why, once a day per gateway and mode.
      if (error instanceof ProviderError && error.definite && !input.own) {
        await this.inbox.admins('admin.payment.gateway_refused', {
          subject: `${provider.name}:${input.mode}:${new Date().toISOString().slice(0, 10)}`,
          title: `${paymentGateways[provider.name as PaymentGateway]?.name ?? provider.name} refused to open a payment`,
          body: `${error.message} Customers and resellers paying with it see "The payment could not be started" until this is fixed.`,
          link: '/settings/integrations',
          mode: input.mode,
        });
      }
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'provider_error', 'The payment could not be started. Try again shortly, or choose another payment method.');
    }
  }

  /**
   * The least the payer can pay through this gateway, in their own currency (minor units): the gateway's minimum in that
   * currency, or, where it charges its fallback instead, that minimum converted back at the rate a charge is made at.
   * Null when the gateway does not say or the rate is unavailable (the gateway then decides).
   */
  private async leastCharge(provider: CheckoutProvider, currency: string): Promise<bigint | null> {
    if (!provider.minimumCharge) return null;
    const code = currency.toUpperCase();
    const fallback = provider.fallbackCurrency && provider.fallbackCurrency !== code ? provider.fallbackCurrency : null;
    if (!fallback || provider.takesCurrency?.(code) !== false) return provider.minimumCharge(code);
    const least = provider.minimumCharge(fallback);
    if (least === null || fallback !== 'USD') return null;
    const rate = await this.fx.rate(code).catch(() => null);
    if (!rate) return null;
    return BigInt(new Decimal(least.toString()).mul(rate.receive).toDecimalPlaces(0, Decimal.ROUND_UP).toFixed(0));
  }

  /**
   * The amount to charge in another currency for an amount owed: converted at the `receive` rate (what BitoCard gets
   * when converting the charge back), rounded up, so the charge always covers what is owed. Only US dollars for now.
   */
  private async convertCharge(amount: bigint, currency: string, to: string) {
    if (to !== 'USD') throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'This payment method cannot take your currency.');
    const rate = await this.fx.rate(currency.toUpperCase());
    const usd = new Decimal(amount.toString()).div(rate.receive).toDecimalPlaces(0, Decimal.ROUND_UP);
    return { amount: BigInt(usd.toFixed(0)) > 0n ? BigInt(usd.toFixed(0)) : 1n, currency: to };
  }

  async listTopUps(resellerId: string, mode: LedgerMode, page: { limit?: number; starting_after?: string }) {
    const limit = page.limit ?? 25;
    const payments = await this.prisma.payment.findMany({
      // Checkout payments and bank transfers into reserved accounts (`source` tells them apart).
      where: { resellerId, mode, customerId: null, purpose: { in: ['wallet_top_up', 'reserved_account_deposit'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(page.starting_after ? { cursor: { id: page.starting_after }, skip: 1 } : {}),
    });
    return { object: 'list' as const, data: payments.slice(0, limit).map(presentTopUp), has_more: payments.length > limit };
  }

  /**
   * Any top-up the list shows: a checkout payment or a bank transfer into a reserved account. A pending live checkout
   * is checked with the provider before it is returned (transfers are only recorded once they settle).
   */
  async getTopUp(resellerId: string, mode: LedgerMode, id: string) {
    const payment = await this.prisma.payment.findFirst({ where: { id, resellerId, mode, customerId: null, purpose: { in: ['wallet_top_up', 'reserved_account_deposit'] } } });
    if (!payment) throw notFound('top-up');
    if (payment.status !== 'pending' || payment.mode === 'test' || payment.purpose !== 'wallet_top_up') return presentTopUp(payment);
    return presentTopUp(await this.requery(payment).catch(() => payment));
  }

  /** Asks the provider what happened to a pending top-up or checkout payment. Unclear answers leave it pending. */
  async requery(payment: Payment) {
    if (payment.status !== 'pending' || payment.provider === 'sandbox') return payment;
    const provider = await this.providerFor(payment);
    if (!provider) {
      // The gateway is no longer usable (a reseller's own connection suspended, rejected or switched off): it can never be
      // checked, so after its lifetime it is closed instead of holding the checkout and BitoCard's fee open for ever.
      if (!this.expired(payment)) return payment;
      this.logger.error({ paymentId: payment.id, provider: payment.provider, own: Boolean(payment.connectionId) }, 'Pending payment closed: its gateway can no longer be checked');
      return this.fail(payment, 'The payment could not be confirmed.');
    }
    const result = await provider.verify(paymentRef(payment));
    if (result && result.status !== 'pending') return this.settle(payment, result);
    if (this.expired(payment)) return this.fail(payment, notCompleted);
    return payment;
  }

  /**
   * The payer gave up on a payment page: closed as cancelled, so its waiting notice goes away. The gateway is asked
   * first, so money already paid is credited instead; Stripe's page is expired so it cannot be paid afterwards (money
   * paid later on another gateway's page is refunded, never credited). If the gateway cannot answer, nothing changes.
   */
  async cancel(payment: Payment) {
    if (payment.status !== 'pending') return payment;
    if (payment.mode === 'live' && payment.provider !== 'sandbox') {
      const provider = await this.providerFor(payment);
      if (provider) {
        const result = await provider.verify(paymentRef(payment)).catch(() => {
          throw cannotCheckPayment();
        });
        if (result && result.status !== 'pending') return this.settle(payment, result);
        if (provider.closePage) {
          try {
            await provider.closePage(paymentRef(payment));
          } catch (error) {
            // Stripe refuses to expire a page that was just paid, or whose payment is still settling (a bank debit):
            // read it again, and never close one that may still be paid.
            const again = await provider.verify(paymentRef(payment)).catch(() => null);
            if (again && again.status !== 'pending') return this.settle(payment, again);
            if (error instanceof ProviderError && error.definite) throw paymentInProgress();
            throw cannotCheckPayment();
          }
        }
      }
    }
    return this.fail(payment, cancelled);
  }

  /** Requeries live top-ups and checkout payments still pending after a couple of minutes. Run on a schedule. */
  async requeryPending(olderThanMs = 2 * 60_000) {
    // Sandbox payments wait for a simulated result: past the timeout they are closed like live ones.
    const staleTests = await this.prisma.payment.findMany({
      where: { status: 'pending', mode: 'test', purpose: { in: ['wallet_top_up', 'checkout', 'customer_top_up'] }, createdAt: { lt: new Date(Date.now() - this.timeoutMs) } },
      take: 100,
    });
    for (const payment of staleTests) await this.fail(payment, notCompleted);
    const pending = await this.prisma.payment.findMany({
      where: { status: 'pending', purpose: { in: ['wallet_top_up', 'checkout', 'customer_top_up'] }, mode: 'live', createdAt: { lt: new Date(Date.now() - olderThanMs) } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    let settled = 0;
    for (const payment of pending) {
      try {
        if ((await this.requery(payment)).status !== 'pending') settled += 1;
      } catch (error) {
        this.logger.warn({ err: error, paymentId: payment.id }, 'Requery failed; will retry');
      }
    }
    // Money that could not be credited, still to refund (or whose refund is still to confirm).
    const unmatched = await this.prisma.payment.findMany({
      where: { unmatchedAt: { not: null }, unmatchedRefundedAt: null, unmatchedRefundAttempts: { lt: maxUnmatchedRefundAttempts } },
      select: { id: true },
      take: 50,
    });
    for (const payment of unmatched) await this.refundUnmatched(payment.id);
    return { checked: pending.length, settled };
  }

  /** Applies a confirmed result from the provider. Safe to call repeatedly and concurrently. */
  async settle(payment: Payment, result: ChargeResult) {
    if (result.status === 'pending') return payment;
    if (result.status === 'failed') return this.fail(payment, result.failureReason ?? 'The payment failed.');
    // Checked against what the gateway was asked to charge (in its charge currency, if it used another one).
    const asked = paymentRef(payment);
    if (result.reference !== payment.reference || result.currency !== asked.currency || result.amount !== asked.amount) {
      this.logger.error({ paymentId: payment.id, result: { ...result, amount: String(result.amount), fee: String(result.fee) } }, 'Payment does not match the top-up; refunding');
      await this.fail(payment, 'The amount paid did not match, so it is being refunded.');
      // Only money paid against this payment's own reference is ours to refund.
      if (result.reference === payment.reference) await this.unmatched(payment, result, 'mismatch');
      return this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    }
    await this.credit(payment, result);
    return this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
  }

  private async fail(payment: Payment, reason: string) {
    const failed = await this.prisma.$transaction(async tx => {
      const claimed = await tx.payment.updateMany({ where: { id: payment.id, status: 'pending' }, data: { status: 'failed', failureReason: reason, completedAt: new Date() } });
      // Checkout payments and customers' wallet top-ups are the customer's, not the reseller's: no top-up event.
      if (claimed.count === 1 && payment.purpose === 'wallet_top_up') await this.recordEvent(tx, 'top_up.failed', payment.id);
      return claimed.count === 1;
    });
    if (failed) {
      this.events.committed();
      if (payment.purpose === 'checkout') await this.tellCheckout('failed', payment.id);
    }
    return this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
  }

  private async tellCheckout(what: 'paid' | 'failed', paymentId: string) {
    try {
      await this.checkoutListener?.[what](paymentId);
    } catch (error) {
      // The checkout job finds paid checkouts without an order and closes unpaid ones, so nothing is lost.
      this.logger.error({ err: error, paymentId }, `Checkout could not handle a ${what} payment; the checkout job retries`);
    }
  }

  private async recordEvent(tx: Tx, type: 'top_up.succeeded' | 'top_up.failed', paymentId: string) {
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    await this.events.record(tx, { resellerId: payment.resellerId, mode: payment.mode, type, object: presentTopUp(payment) });
  }

  /**
   * The payer's money in: the reseller's topped-up funds, or for a checkout what the customer paid (held for their
   * order). The full amount is credited; the provider's fee is BitoCard's cost.
   */
  private creditLines(
    payment: Pick<Payment, 'resellerId' | 'currency' | 'provider' | 'amountMinor'> & { customerId?: string | null },
    fee: bigint,
    to: 'reseller_funding' | 'customer_payments' = 'reseller_funding',
    held = false,
  ): Line[] {
    const safeFee = fee > 0n && fee < payment.amountMinor ? fee : 0n;
    // A customer's top-up goes to their own wallet; the gateway's fee is still BitoCard's cost. Held (US dollars, the
    // funding hold), it goes to the held account and is released to the wallet when the hold ends.
    const credited: Line = payment.customerId
      ? { account: { kind: held ? 'customer_wallet_held' : 'customer_wallet', currency: payment.currency, customerId: payment.customerId }, credit: payment.amountMinor }
      : { account: { kind: held ? 'reseller_funding_held' : to, currency: payment.currency, resellerId: payment.resellerId }, credit: payment.amountMinor };
    return [
      { account: { kind: 'provider_balance', currency: payment.currency, provider: payment.provider }, debit: payment.amountMinor - safeFee },
      ...(safeFee > 0n ? [{ account: { kind: 'processing_fees' as const, currency: payment.currency, provider: payment.provider }, debit: safeFee }] : []),
      credited,
    ];
  }

  /** Tells the customer their wallet was topped up (in their store's app). */
  /**
   * A store customer's live mobile money top-up: pawaPay's deposit fee, which BitoCard pays, is a usage line for the
   * store's reseller at cost plus BitoCard's usage margin (owed past the credit limit if need be: the money is in).
   * BitoCard's own store bears it itself.
   */
  private async billDepositFee(payment: Payment, fee: bigint) {
    if (payment.provider !== 'pawapay' || payment.mode !== 'live' || fee <= 0n || !payment.customerId) return;
    const seller = await this.prisma.reseller.findUnique({ where: { id: payment.resellerId }, select: { house: true } });
    if (!seller || seller.house) return;
    const customer = await this.prisma.customer.findUnique({ where: { id: payment.customerId }, select: { storeId: true } });
    try {
      const amount = this.invoices.withMargin(fee);
      await this.invoices.charge({
        resellerId: payment.resellerId,
        storeId: customer?.storeId ?? null,
        currency: payment.currency,
        kind: 'usage',
        description: `Mobile money deposit fee: a customer top-up of ${formatMoney(payment.amountMinor, payment.currency)}`,
        amount,
        reference: `usage:deposit_fee:${payment.id}`,
        revenue: 'platform_revenue',
        force: true,
      });
    } catch (error) {
      this.logger.error({ err: error, paymentId: payment.id }, 'Could not bill a mobile money deposit fee');
    }
  }

  private async customerToppedUp(payment: { id: string; customerId: string | null; mode: LedgerMode; amountMinor: bigint; currency: string }, how: string) {
    if (!payment.customerId) return;
    const customer = await this.prisma.customer.findUnique({ where: { id: payment.customerId }, select: { id: true, storeId: true } });
    if (!customer) return;
    await this.inbox.customer({ customerId: customer.id, storeId: customer.storeId }, 'customer.wallet.credited', {
      subject: payment.id,
      title: `${formatMoney(payment.amountMinor, payment.currency)} added to your wallet`,
      body: `Your ${how} has been confirmed and added to your wallet.`,
      link: '/account/wallet',
      mode: payment.mode,
    });
  }

  /**
   * US dollar funding is held before it can be spent (the owner's rule, 2 December 2026): a live top-up in US dollars
   * through a gateway (card or PayPal, disputable for weeks), a reseller's or a customer's, is credited to a held
   * account until this time, then released to the wallet by the `payments` job. Null: credited at once (any other
   * currency, the sandbox, a checkout, or the hold set to 0 in Settings > Integrations > Customer checkout).
   */
  private holdUntil(payment: Pick<Payment, 'currency' | 'mode' | 'purpose'>) {
    const hours = this.config.USD_FUNDING_HOLD_HOURS;
    if (payment.currency !== 'USD' || payment.mode !== 'live' || hours <= 0) return null;
    if (payment.purpose !== 'wallet_top_up' && payment.purpose !== 'customer_top_up') return null;
    return new Date(Date.now() + hours * 3_600_000);
  }

  /** Tells the payer their US dollar top-up arrived and when it can be spent. */
  private async heldNotice(payment: Payment, until: Date) {
    const when = until.toUTCString().replace(/:\d\d GMT$/, ' UTC');
    const content = {
      subject: payment.id,
      title: `${formatMoney(payment.amountMinor, payment.currency)} received, on hold`,
      body: `Your top-up has been confirmed. US dollar top-ups are held before they can be spent: it joins your wallet on ${when}.`,
      mode: payment.mode,
    };
    if (payment.customerId) {
      const customer = await this.prisma.customer.findUnique({ where: { id: payment.customerId }, select: { id: true, storeId: true } });
      if (customer) await this.inbox.customer({ customerId: customer.id, storeId: customer.storeId }, 'customer.wallet.credited', { ...content, subject: `${payment.id}:held`, link: '/account/wallet' });
    } else {
      await this.inbox.reseller(payment.resellerId, 'top_up.credited', { ...content, subject: `${payment.id}:held`, link: '/wallet' });
    }
  }

  /**
   * Releases held US dollar top-ups whose hold has ended: one entry each from the held account to the wallet
   * (`payment:<id>:release`, so twice is once), claimed on the payment's `released_at`. Run by the `payments` job.
   */
  async releaseHeldFunding(limit = 200) {
    const due = await this.prisma.payment.findMany({
      where: { heldUntil: { lte: new Date() }, releasedAt: null, status: 'succeeded' },
      orderBy: { heldUntil: 'asc' },
      take: limit,
    });
    let released = 0;
    for (const payment of due) {
      const customer = Boolean(payment.customerId);
      // A customer's top-up disputed with their card stays held until the chargeback is won (a lost one is finance's).
      if (customer && (await this.prisma.chargeback.count({ where: { paymentId: payment.id, status: { in: ['open', 'lost'] } } })) > 0) continue;
      try {
        const done = await releaseHeldPayment(this.prisma, this.ledger, payment);
        if (!done) continue;
        released += 1;
        if (customer) {
          await this.customerToppedUp(payment, 'US dollar top-up');
          await this.walletFunded?.({ sourceId: payment.id, customerId: payment.customerId!, mode: payment.mode, currency: payment.currency, amountMinor: payment.amountMinor });
        } else {
          await this.toppedUp(payment, 'US dollar top-up');
        }
      } catch (error) {
        // A chargeback or refund may have taken the held money: left for finance, retried next run.
        this.logger.error({ err: error, paymentId: payment.id }, 'Could not release a held top-up');
      }
    }
    return { released };
  }

  private async credit(payment: Payment, charged: ChargeResult) {
    const checkout = payment.purpose === 'checkout';
    // The gateway's fee comes in what it charged; booked in the payment's own currency (proportionally).
    const result = { ...charged, fee: inPaymentCurrency(payment, charged.fee) };
    if (payment.connectionId) {
      // Paid into the reseller's own gateway account: the money is theirs, so nothing is posted to BitoCard's ledger.
      const claimed = await this.prisma.payment.updateMany({
        where: { id: payment.id, status: 'pending' },
        data: { status: 'succeeded', providerTransactionId: result.providerTransactionId, feeMinor: result.fee, completedAt: new Date() },
      });
      if (claimed.count === 1 && checkout) await this.tellCheckout('paid', payment.id);
      if (claimed.count === 0) await this.paidAfterClosing(payment.id, result);
      return;
    }
    const customerTopUp = payment.purpose === 'customer_top_up';
    const heldUntil = this.holdUntil(payment);
    const entry = await this.ledger.prepare({
      mode: payment.mode,
      type: checkout ? 'checkout_payment' : customerTopUp ? 'customer_top_up' : 'top_up',
      reference: `payment:${payment.id}`,
      // A customer's wallet is not the reseller's money: kept out of the reseller's wallet transactions.
      resellerId: customerTopUp ? null : payment.resellerId,
      description: checkout ? 'Customer payment at checkout' : customerTopUp ? 'Customer wallet top-up' : 'Wallet top-up',
      metadata: { payment_id: payment.id, provider: payment.provider, provider_transaction_id: result.providerTransactionId },
      lines: this.creditLines(payment, result.fee, checkout ? 'customer_payments' : 'reseller_funding', Boolean(heldUntil)),
    });
    try {
      const credited = await this.prisma.$transaction(async tx => {
        const claimed = await tx.payment.updateMany({
          where: { id: payment.id, status: 'pending' },
          data: { status: 'succeeded', providerTransactionId: result.providerTransactionId, feeMinor: result.fee, completedAt: new Date(), heldUntil },
        });
        if (claimed.count === 1) {
          await this.ledger.write(tx, entry);
          if (payment.purpose === 'wallet_top_up') await this.recordEvent(tx, 'top_up.succeeded', payment.id);
        }
        return claimed.count === 1;
      });
      if (credited && checkout) await this.tellCheckout('paid', payment.id);
      if (credited && customerTopUp) {
        if (heldUntil) await this.heldNotice(payment, heldUntil);
        else {
          await this.customerToppedUp(payment, 'top-up');
          await this.walletFunded?.({ sourceId: payment.id, customerId: payment.customerId!, mode: payment.mode, currency: payment.currency, amountMinor: payment.amountMinor });
        }
        await this.billDepositFee(payment, result.fee);
      }
      if (credited && payment.purpose === 'wallet_top_up') {
        this.events.committed();
        if (heldUntil) await this.heldNotice(payment, heldUntil);
        else await this.toppedUp(payment, 'top-up');
      }
      if (!credited) await this.paidAfterClosing(payment.id, result);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.logger.error({ paymentId: payment.id, providerTransactionId: result.providerTransactionId }, 'Provider transaction already credited elsewhere; needs review');
        return;
      }
      throw error;
    }
  }

  /**
   * A success for a payment that could not be claimed: already credited (nothing to do), or already closed as failed,
   * for example a declined card retried on the same gateway page. That money can never be credited, so it is refunded.
   */
  private async paidAfterClosing(paymentId: string, result: ChargeResult) {
    const current = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (current.status !== 'failed' || current.mode !== 'live' || result.reference !== current.reference) return;
    this.logger.error({ paymentId, providerTransactionId: result.providerTransactionId }, 'Payment succeeded after it was closed; refunding');
    await this.unmatched(current, result, 'late');
  }

  async cancelTopUp(resellerId: string, mode: LedgerMode, id: string) {
    const payment = await this.prisma.payment.findFirst({ where: { id, resellerId, mode, customerId: null, purpose: 'wallet_top_up' } });
    if (!payment) throw notFound('top-up');
    return presentTopUp(await this.cancel(payment));
  }

  async simulateTopUp(resellerId: string, mode: LedgerMode, id: string, outcome: 'succeeded' | 'failed') {
    if (mode !== 'test') throw testModeOnly();
    const payment = await this.prisma.payment.findFirst({ where: { id, resellerId, mode: 'test', purpose: 'wallet_top_up' } });
    if (!payment) throw notFound('top-up');
    return presentTopUp(await this.simulate(payment, outcome));
  }

  /** Finishes a sandbox payment as paid or failed (top-ups, and customer checkouts in the sandbox). */
  async simulate(payment: Payment, outcome: 'succeeded' | 'failed') {
    if (payment.mode !== 'test') throw testModeOnly();
    return this.settle(payment, {
      status: outcome,
      providerTransactionId: `sandbox_${payment.id}`,
      reference: payment.reference,
      amount: payment.amountMinor,
      currency: payment.currency,
      fee: 0n,
      failureReason: outcome === 'failed' ? 'Simulated failure.' : undefined,
    });
  }

  // -- Reserved bank accounts ------------------------------------------------------------------------------------

  async listReservedAccounts(resellerId: string, mode: LedgerMode) {
    const accounts = await this.prisma.reservedAccount.findMany({ where: { resellerId, mode, customerId: null }, orderBy: { createdAt: 'asc' } });
    return {
      object: 'list' as const,
      data: accounts.map(presentReservedAccount),
      /** Paystack's validation of the owner's BVN and bank account, while it is checked or after it was refused. */
      validation: accounts.length ? null : await this.accountValidation(`bc_ra_${mode}_${resellerId.replaceAll('-', '')}`),
    };
  }

  /**
   * Creates the wallet's reserved bank account(s) using the market's priority, or its legacy routing.
   * Asking again returns the existing accounts. Live accounts need the country to offer them, BitoCard's
   * `reserved_accounts` switch on for the reseller, and an active reseller. In Nigeria, where Flutterwave comes first
   * (`routeNeedsBvn`), the owner's BVN check must have passed, and its BVN (held encrypted only for this) goes to the bank
   * and is erased once the accounts exist; where Paystack comes first the owner enters the BVN and date of birth with the
   * request, as customers do, and the BVN is passed on and never kept.
   */
  async createReservedAccounts(resellerId: string, mode: LedgerMode, owner: { email: string; phone?: string | null }, input: { phone?: string; date_of_birth?: string; bvn?: string } & LinkedBank = {}) {
    const { reseller, country, currency } = await this.wallets.currencyOf(resellerId);
    // Where the wallet is funded only through its account number, every reseller may open one (no switch per reseller),
    // and the owner's date of birth is asked.
    const staticOnly = await this.staticFunding(country, currency);
    if (!country.reservedAccounts && !staticOnly) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'reserved_accounts_unavailable', 'Reserved bank accounts are not available in your country yet. Top up through checkout instead.');
    }
    const existing = await this.listReservedAccounts(resellerId, mode);
    if (existing.data.length) return existing;
    // Nigeria with Paystack first: the owner's BVN and date of birth come with the request, as customers' do.
    const enteredBvn = mode === 'live' && country.code === 'NG' && !routeNeedsBvn(country.dvaGatewayPriority);
    const birthDate = birthDateOf(input.date_of_birth ?? (reseller.ownerBirthDate ? reseller.ownerBirthDate.toISOString().slice(0, 10) : undefined), mode === 'live' && (staticOnly || enteredBvn));
    let bvn: { recordId: string; value: string } | undefined;
    if (mode === 'live') {
      if (reseller.status !== 'active') throw resellerNotVerified();
      if (!staticOnly && !(await this.settings.isOn('reserved_accounts', resellerId))) {
        throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'reserved_accounts_not_enabled', 'Bank transfer accounts are not switched on for your account yet. Contact BitoCard support, or top up through checkout.');
      }
      if (enteredBvn) {
        if (!input.bvn) {
          throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', "Enter the business owner's BVN: the bank needs it to open your account number. We do not keep it.", 'bvn');
        }
      } else if (country.code === 'NG') bvn = await this.verifiedBvn(resellerId);
    }
    const bank = linkedBank(input, mode === 'live' && (await this.paystackValidates(country)));
    // Ghana: no BVN, but the bank needs the holder's names (the owner's, as their identity check verified) and phone.
    let holder: { firstName: string; lastName: string; phone: string } | undefined;
    if (mode === 'live' && country.code === 'GH') {
      if (!reseller.verifiedAt || !reseller.verifiedName) {
        throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'verification_required', 'Pass the identity check first: the bank opens the account in the verified owner’s name.');
      }
      holder = { ...splitName(reseller.verifiedName), phone: ghanaPhone(input.phone ?? owner.phone) };
    }

    const outcome = await this.openReservedAccounts(this.providers.reservedAccounts(mode, country.code, currency, country.dvaGatewayPriority), {
      reference: `bc_ra_${mode}_${resellerId.replaceAll('-', '')}`,
      mode,
      resellerId,
      currency,
      orderedFailover: country.dvaGatewayPriority.length > 0,
      ask: { email: owner.email, name: reseller.name, bvn: bvn?.value ?? (enteredBvn ? input.bvn : undefined), ...splitName(reseller.verifiedName ?? reseller.name), phone: input.phone ?? owner.phone ?? undefined, ...holder, ...bank },
    });
    if (outcome === 'validating') {
      if (birthDate) await this.prisma.reseller.update({ where: { id: resellerId }, data: { ownerBirthDate: birthDate } });
      throw validatingError();
    }
    if (outcome === 'opened') {
      // The bank has it now: BitoCard keeps no BVN.
      if (bvn) await this.prisma.identityVerification.update({ where: { id: bvn.recordId }, data: { secretEncrypted: null } });
      if (birthDate) await this.prisma.reseller.update({ where: { id: resellerId }, data: { ownerBirthDate: birthDate } });
      return this.listReservedAccounts(resellerId, mode);
    }
    if (outcome === 'busy') throw reservedAccountBusy();
    if (outcome === 'refused') {
      throw bvn || enteredBvn
        ? new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'reserved_account_refused', enteredBvn ? 'The bank could not create your account. Check the BVN, date of birth and phone number, then try again.' : 'The bank could not create your account. Check your BVN and business details, then try again.', 'bvn')
        : new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'reserved_account_refused', 'The bank could not create your account. Check the phone number and business details, then try again.', 'phone');
    }
    throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'provider_error', 'Reserved accounts are unavailable right now. Try again shortly.');
  }

  /**
   * A store customer's reserved bank accounts use the market's priority (Flutterwave in unconfigured markets).
   * Transfers fund the customer's wallet. Nigeria still requires the BVN; it is only sent to Flutterwave if selected.
   */
  async createCustomerReservedAccounts(input: {
    customer: { id: string; email: string; name: string; phone?: string | null; storeId?: string };
    sellerId: string;
    /** Where the wallet is funded only through its account number: the date of birth is required (live). */
    birthDate?: Date | null;
    mode: LedgerMode;
    country: { code: string; currency: string; reservedAccounts: boolean; dvaGatewayPriority: string[] };
    bvn?: string;
    /** Ghana: the holder's names (as verified, else as given) and phone number. */
    holder?: { name: string; phone?: string };
    /** Nigeria through Paystack: the bank account linked to the BVN. */
    bank?: LinkedBank;
  }) {
    const { customer, mode, country } = input;
    const staticOnly = await this.staticFunding(country, country.currency);
    if (!country.reservedAccounts && !staticOnly) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'reserved_accounts_unavailable', 'Bank account numbers are not available in your country yet. Top up with a card or mobile money instead.');
    }
    const existing = await this.customerReservedAccounts(customer.id, mode, country.currency);
    if (existing.length) return existing;
    if (mode === 'live' && country.code === 'NG' && !input.bvn) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Enter your BVN: the bank needs it to open your account number. We do not keep it.', 'bvn');
    }
    // One BVN opens one account number per store: a fingerprint of it is kept, never the BVN.
    const fingerprint = input.bvn ? this.bvnFingerprint(input.bvn) : null;
    if (fingerprint && mode === 'live' && customer.storeId) {
      const other = await this.prisma.customer.findFirst({ where: { storeId: customer.storeId, bvnFingerprint: fingerprint, id: { not: customer.id } }, select: { id: true } });
      if (other) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bvn_in_use', 'This BVN already opened an account number for another account here. Sign in to that account instead.', 'bvn');
    }
    const phone = input.holder?.phone ?? customer.phone ?? undefined;
    const holder = { ...splitName(input.holder?.name ?? customer.name), phone: mode === 'live' && country.code === 'GH' ? ghanaPhone(phone) : phone };
    const bank = linkedBank(input.bank ?? {}, mode === 'live' && (await this.paystackValidates(country)));
    const providers = this.providers.reservedAccounts(mode, country.code, country.currency, country.dvaGatewayPriority, true);
    const outcome = await this.openReservedAccounts(providers, {
      reference: `bc_rc_${mode}_${customer.id.replaceAll('-', '')}`,
      mode,
      resellerId: input.sellerId,
      customerId: customer.id,
      currency: country.currency,
      orderedFailover: country.dvaGatewayPriority.length > 0,
      ask: { email: customer.email, name: country.code === 'GH' ? `${holder.firstName} ${holder.lastName}` : customer.name, bvn: input.bvn, ...holder, ...bank },
    });
    if (outcome === 'validating') {
      if (mode === 'live' && (input.birthDate || fingerprint)) {
        await this.prisma.customer.update({ where: { id: customer.id }, data: { ...(input.birthDate ? { birthDate: input.birthDate } : {}), ...(fingerprint ? { bvnFingerprint: fingerprint } : {}) } });
      }
      throw validatingError();
    }
    if (outcome === 'opened') {
      if (mode === 'live' && (input.birthDate || fingerprint)) {
        await this.prisma.customer.update({ where: { id: customer.id }, data: { ...(input.birthDate ? { birthDate: input.birthDate } : {}), ...(fingerprint ? { bvnFingerprint: fingerprint } : {}) } });
      }
      return this.customerReservedAccounts(customer.id, mode, country.currency);
    }
    if (outcome === 'busy') throw reservedAccountBusy();
    if (outcome === 'refused') {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'reserved_account_refused', 'The bank could not open your account number. Check your BVN and name, then try again.', 'bvn');
    }
    throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'provider_error', 'Bank account numbers are unavailable right now. Try again shortly.');
  }

  /**
   * Nigeria: whether Paystack validates people with a bank account linked to their BVN before opening their account
   * number (Paystack in the market's gateway order and the `paystack_bank_validation` switch on; off by default, when
   * only the BVN is sent).
   */
  async paystackValidates(country: { code: string; dvaGatewayPriority: readonly string[] }) {
    return country.code === 'NG' && routeHasPaystack(country.dvaGatewayPriority) && (await this.settings.isOnForCountry('paystack_bank_validation', country.code));
  }

  /**
   * Asks each provider in order to open the wallet's accounts under `reference`, the same every time
   * for one wallet. Each request is written and claimed before the provider is asked, so two clicks never ask at once
   * and a reply lost after the bank opened the account still leaves its owner on record: transfers carrying the
   * reference are credited to that wallet (`recordDeposit`) whether or not the account number reached us. A clear
   * refusal can move on to the next provider. An unclear failure in a configured route is reconciled first.
   */
  private async openReservedAccounts(
    providers: Array<ReservedAccountProvider | PaystackProvider>,
    input: { reference: string; mode: LedgerMode; resellerId: string; customerId?: string; currency: string; orderedFailover: boolean; ask: AccountAsk },
  ): Promise<'opened' | 'refused' | 'unavailable' | 'busy' | 'validating'> {
    let refused = false;
    const pending = input.mode === 'live' ? await this.prisma.reservedAccountRequest.findFirst({
      where: { provider: { in: input.orderedFailover ? ['paystack', 'flutterwave'] : ['paystack'] }, reference: input.reference, status: 'pending', attempts: { gt: 0 } },
      select: { provider: true },
      orderBy: { createdAt: 'asc' },
    }) : null;
    // A changed preference must not send an unresolved assignment to a second bank.
    const resume = providers.find(provider => provider.name === pending?.provider);
    if (pending && !resume) return 'busy';
    const ordered = resume ? [resume, ...providers.filter(provider => provider !== resume)] : providers;
    for (const provider of ordered) {
      const request = await this.claimReservedRequest({ provider: provider.name, reference: input.reference, mode: input.mode, resellerId: input.resellerId, customerId: input.customerId ?? null, currency: input.currency }, input.orderedFailover);
      if (!request) return 'busy';
      // Paystack validating the person: no account can exist yet, and the validation is not asked again while it runs.
      const validating = request.status === 'pending' && request.lastError === paystackValidationPending;
      let assignmentMayExist = request.status === 'pending' && !!request.providerCustomerId && !validating;
      try {
        const ask = { reference: input.reference, currency: input.currency, ...input.ask };
        const accounts = provider instanceof PaystackProvider
          ? await provider.openDedicatedAccount(ask, request.providerCustomerId, assignmentMayExist, async code => {
            await this.bindPaystackCustomer(request.id, code);
            assignmentMayExist = true;
          }, validating)
          : await provider.createReservedAccount(ask);
        await this.saveReservedAccounts(request, provider.name, accounts);
        return 'opened';
      } catch (error) {
        if (error instanceof PaystackValidationPending) {
          await this.prisma.reservedAccountRequest.update({ where: { id: request.id }, data: { status: 'pending', lastError: paystackValidationPending, claimedAt: null } });
          return 'validating';
        }
        const definite = error instanceof ProviderError && error.definite;
        // A failure before a Paystack customer was bound could not have issued a bank number.
        const beforeAssignment = error instanceof ProviderError && provider instanceof PaystackProvider && !assignmentMayExist;
        refused ||= definite;
        // Unclear stays pending: the bank may have opened it, and its transfers are still credited by the reference.
        await this.prisma.reservedAccountRequest.update({
          where: { id: request.id },
          data: { status: definite || beforeAssignment ? 'refused' : 'pending', lastError: (error instanceof Error ? error.message : String(error)).slice(0, 300), claimedAt: null },
        });
        this.logger.warn({ provider: provider.name, resellerId: input.resellerId, customerId: input.customerId, definite }, 'Reserved account provider could not complete the request');
        if ((input.orderedFailover || provider instanceof PaystackProvider) && !definite && !beforeAssignment) return 'busy';
      }
    }
    return refused ? 'refused' : 'unavailable';
  }

  /** Saves the accounts a provider opened for a request, and marks the request active, in one transaction. */
  private async saveReservedAccounts(
    request: { id: string; resellerId: string; customerId: string | null; mode: LedgerMode; currency: string; reference: string },
    provider: string,
    accounts: Array<{ bankName: string; accountNumber: string; accountName: string; providerAccountId?: string | null }>,
  ) {
    await this.prisma.$transaction(async tx => {
      const saved = await tx.reservedAccount.createMany({
        data: accounts.map(account => ({
          resellerId: request.resellerId,
          customerId: request.customerId,
          mode: request.mode,
          provider,
          currency: request.currency,
          providerReference: request.reference,
          bankName: account.bankName,
          accountNumber: account.accountNumber,
          accountName: account.accountName,
          providerAccountId: account.providerAccountId ?? null,
        })),
        skipDuplicates: true,
      });
      if (provider === 'paystack' && saved.count !== accounts.length) {
        throw new ProviderError('paystack', 'A reserved account number already belongs to a different request', false);
      }
      await tx.reservedAccountRequest.update({ where: { id: request.id }, data: { status: 'active', lastError: null, claimedAt: null } });
    });
  }

  /** Paystack's validation of a wallet's owner: being checked, refused (with its reason), or neither. */
  async accountValidation(reference: string): Promise<AccountValidation> {
    const request = await this.prisma.reservedAccountRequest.findFirst({ where: { reference, provider: 'paystack' }, select: { status: true, lastError: true } });
    if (request?.status === 'pending' && request.lastError === paystackValidationPending) return { status: 'checking' };
    if (request?.status === 'refused' && request.lastError?.startsWith(paystackValidationFailed)) {
      return { status: 'failed', reason: request.lastError.slice(paystackValidationFailed.length) || 'Paystack could not validate the BVN and bank account.' };
    }
    return null;
  }

  /**
   * Paystack's answer to a validation (`customeridentification.success` or `.failed`, or found by `checkPaystackValidations`):
   * on success the waiting requests of that Paystack customer open their account numbers; on failure they are refused with
   * Paystack's reason and the owner is told, so they can try again with other details.
   */
  async paystackValidation(code: string, outcome: 'success' | 'failed', reason?: string) {
    const paystack = this.providers.paystack;
    if (!paystack || !/^CUS_[A-Za-z0-9]+$/.test(code)) return { handled: 0 };
    const requests = await this.prisma.reservedAccountRequest.findMany({
      where: { provider: 'paystack', providerCustomerId: code, status: 'pending', lastError: paystackValidationPending, mode: 'live' },
    });
    let handled = 0;
    for (const request of requests) {
      // Claimed so a notification and the job never open it twice at once.
      const claimed = await this.prisma.reservedAccountRequest.updateMany({
        where: { id: request.id, status: 'pending', lastError: paystackValidationPending, OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(Date.now() - reservedClaimMs) } }] },
        data: { claimedAt: new Date() },
      });
      if (!claimed.count) continue;
      if (outcome === 'failed') {
        const why = (reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Paystack could not validate the BVN and bank account.';
        await this.prisma.reservedAccountRequest.update({ where: { id: request.id }, data: { status: 'refused', lastError: `${paystackValidationFailed}${why}`, claimedAt: null } });
        await this.tellAccountOwner(request, 'failed', why);
        handled++;
        continue;
      }
      try {
        await this.saveReservedAccounts(request, 'paystack', await paystack.assignValidated(code, request.currency));
        await this.tellAccountOwner(request, 'opened');
        handled++;
      } catch (error) {
        // Still validating: the next notification or job run tries again.
        await this.prisma.reservedAccountRequest.update({
          where: { id: request.id },
          data: { claimedAt: null, ...(error instanceof ProviderError && error.definite ? { status: 'refused', lastError: (error.message || 'refused').slice(0, 300) } : {}) },
        });
        this.logger.warn({ requestId: request.id, err: error }, 'Paystack validated the customer but the account number could not be opened yet');
      }
    }
    return { handled };
  }

  /** Backstop for missed notifications: asks Paystack whether waiting customers are validated now (the payments job). */
  async checkPaystackValidations(limit = 50) {
    const paystack = this.providers.paystack;
    if (!paystack) return { checked: 0, opened: 0 };
    const waiting = await this.prisma.reservedAccountRequest.findMany({
      where: { provider: 'paystack', status: 'pending', lastError: paystackValidationPending, mode: 'live', providerCustomerId: { not: null }, updatedAt: { lt: new Date(Date.now() - 2 * 60_000) } },
      select: { providerCustomerId: true },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
    let opened = 0;
    for (const { providerCustomerId } of waiting) {
      const identified = await paystack.customerIdentified(providerCustomerId!).catch(() => false);
      if (identified) opened += (await this.paystackValidation(providerCustomerId!, 'success')).handled;
      else await this.prisma.reservedAccountRequest.updateMany({ where: { providerCustomerId, status: 'pending', lastError: paystackValidationPending }, data: { updatedAt: new Date() } });
    }
    return { checked: waiting.length, opened };
  }

  private async tellAccountOwner(request: { resellerId: string; customerId: string | null; mode: LedgerMode }, outcome: 'opened' | 'failed', reason?: string) {
    const content = outcome === 'opened'
      ? { title: 'Your account number is ready', body: 'Paystack validated your details. Transfers to your account number now top up your wallet.' }
      : { title: 'Your account number could not be opened', body: `Paystack could not validate the BVN and bank account: ${reason}. Check them and try again.` };
    if (request.customerId) {
      const customer = await this.prisma.customer.findUnique({ where: { id: request.customerId }, select: { id: true, storeId: true } });
      if (customer) {
        await this.inbox.customer({ customerId: customer.id, storeId: customer.storeId }, outcome === 'opened' ? 'customer.wallet.account_opened' : 'customer.wallet.validation_failed', {
          subject: `${request.customerId}:${outcome}:${Date.now()}`, ...content, link: '/account/wallet', mode: request.mode,
        });
      }
      return;
    }
    await this.inbox.reseller(request.resellerId, outcome === 'opened' ? 'reserved_account.opened' : 'reserved_account.validation_failed', {
      subject: `${request.resellerId}:${outcome}:${Date.now()}`, ...content, link: '/wallet/reserved-accounts', mode: request.mode,
    });
  }

  /** Nigerian banks for the bank account linked to a BVN (Paystack's codes); a short list in test mode. */
  async validationBanks(mode: LedgerMode) {
    if (mode === 'test') return { object: 'list' as const, data: sandboxBanks };
    const paystack = this.providers.paystack;
    if (!paystack) throw providerUnavailable('Bank account validation');
    if (!bankCache || bankCache.at < Date.now() - 6 * 3_600_000) bankCache = { at: Date.now(), banks: await paystack.banks() };
    return { object: 'list' as const, data: bankCache.banks };
  }

  private async bindPaystackCustomer(id: string, code: string) {
    try {
      await this.prisma.reservedAccountRequest.update({ where: { id }, data: { providerCustomerId: code } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ProviderError('paystack', 'The Paystack customer belongs to a different wallet', true);
      }
      throw error;
    }
  }

  /** The request for this provider and reference, claimed for this call; null while another call holds it. */
  private async claimReservedRequest(data: { provider: string; reference: string; mode: LedgerMode; resellerId: string; customerId: string | null; currency: string }, orderedFailover: boolean) {
    return this.prisma.$transaction(async tx => {
      // Serialize the claim for this wallet even if two callers read different market priorities.
      if (data.customerId) await tx.$queryRaw`SELECT id FROM customers WHERE id = ${data.customerId}::uuid FOR UPDATE`;
      else await tx.$queryRaw`SELECT id FROM resellers WHERE id = ${data.resellerId}::uuid FOR UPDATE`;
      const now = new Date();
      const where = { provider_reference: { provider: data.provider, reference: data.reference } };
      const other = await tx.reservedAccountRequest.findFirst({
        where: { reference: data.reference, provider: { not: data.provider }, OR: [
          { status: 'active' },
          { claimedAt: { gte: new Date(now.getTime() - reservedClaimMs) } },
          { status: 'pending', attempts: { gt: 0 }, provider: { in: orderedFailover ? ['paystack', 'flutterwave'] : ['paystack'] } },
        ] },
        select: { id: true },
      });
      if (other) return null;
      const request = await tx.reservedAccountRequest.findUnique({ where });
      if (!request) return tx.reservedAccountRequest.create({ data: { ...data, claimedAt: now, attempts: 1 } });
      const lease = reservedClaimMs * (data.provider === 'paystack' ? 2 : 1);
      if (request.status === 'active' || (request.claimedAt && now.getTime() - request.claimedAt.getTime() < lease)) return null;
      return tx.reservedAccountRequest.update({ where, data: { claimedAt: now, attempts: { increment: 1 } } });
    });
  }

  /** A customer's reserved bank accounts in one mode and currency. */
  customerReservedAccounts(customerId: string, mode: LedgerMode, currency: string) {
    return this.prisma.reservedAccount.findMany({ where: { customerId, mode, currency }, orderBy: { createdAt: 'asc' } });
  }

  /** The owner's verified BVN, held encrypted on their passed BVN check until the accounts are opened. */
  private async verifiedBvn(resellerId: string) {
    const reseller = await this.prisma.reseller.findUniqueOrThrow({ where: { id: resellerId } });
    const check = await this.prisma.identityVerification.findFirst({
      where: { resellerId, subject: 'reseller', method: 'bvn', status: 'approved', secretEncrypted: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    if (!reseller.bvnVerifiedAt || !check?.secretEncrypted) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bvn_check_required', "The business owner's BVN must be checked first (POST /v1/account/bvn).");
    }
    const key = this.integrations.env.ENCRYPTION_KEY;
    if (!key) throw new Error('ENCRYPTION_KEY is not configured');
    return { recordId: check.id, value: new Encryption(key).decrypt(check.secretEncrypted) };
  }

  /**
   * Credits a confirmed transfer into a reserved account. The provider transaction ID makes it happen once,
   * however many times the provider notifies us.
   */
  async recordDeposit(provider: string, result: ChargeResult) {
    if (result.status !== 'succeeded') return { credited: false, reason: 'not_successful' };
    const found = await this.prisma.reservedAccount.findFirst({ where: { provider, providerReference: result.reference } });
    // An account whose number never reached us (the reply was lost) is still on record through its request.
    const request = found ? null : await this.prisma.reservedAccountRequest.findUnique({ where: { provider_reference: { provider, reference: result.reference } } });
    const account = found ?? (request ? { id: null, bankName: null, accountNumber: null, resellerId: request.resellerId, customerId: request.customerId, currency: request.currency, mode: request.mode } : null);
    if (!account) {
      this.logger.warn({ provider, reference: result.reference, providerTransactionId: result.providerTransactionId }, 'Deposit for an unknown reserved account; needs review');
      await this.unmatchedDeposit(provider, result, 'it names no BitoCard account');
      return { credited: false, reason: 'unknown_account' };
    }
    if (result.currency !== account.currency) {
      this.logger.error({ provider, accountId: account.id, currency: result.currency }, 'Deposit in the wrong currency; needs review');
      await this.unmatchedDeposit(provider, result, `it came in ${result.currency}, the account is ${account.currency}`);
      return { credited: false, reason: 'currency_mismatch' };
    }
    const reference = `bc_dep_${provider}_${result.providerTransactionId}`;
    if (await this.prisma.payment.findUnique({ where: { reference } })) return { credited: false, reason: 'duplicate' };

    const id = randomUUID();
    const base = { resellerId: account.resellerId, customerId: account.customerId, currency: account.currency, provider, amountMinor: result.amount };
    const entry = await this.ledger.prepare({
      mode: account.mode,
      type: account.customerId ? 'customer_deposit' : 'deposit',
      reference: `payment:${id}`,
      resellerId: account.customerId ? null : account.resellerId,
      description: account.accountNumber ? `Bank transfer to ${account.bankName} ${account.accountNumber}` : 'Bank transfer to your account number',
      metadata: { payment_id: id, provider, provider_transaction_id: result.providerTransactionId },
      lines: this.creditLines(base, result.fee),
    });
    try {
      await this.prisma.$transaction(async tx => {
        await tx.payment.create({
          data: {
            id,
            ...base,
            mode: account.mode,
            purpose: 'reserved_account_deposit',
            reference,
            providerTransactionId: result.providerTransactionId,
            feeMinor: result.fee,
            status: 'succeeded',
            reservedAccountId: account.id,
            completedAt: new Date(),
          },
        });
        await this.ledger.write(tx, entry);
        if (!account.customerId) await this.recordEvent(tx, 'top_up.succeeded', id);
      });
      if (account.customerId) {
        await this.customerToppedUp({ id, ...base, mode: account.mode }, 'bank transfer');
        await this.walletFunded?.({ sourceId: id, customerId: account.customerId, mode: account.mode, currency: account.currency, amountMinor: result.amount });
      } else {
        this.events.committed();
        await this.toppedUp({ id, ...base, mode: account.mode }, 'bank transfer');
      }
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { credited: false, reason: 'duplicate' };
      throw error;
    }
    return { credited: true, payment_id: id };
  }

  /** Money in BitoCard's provider account that no wallet can take: finance is told once per transaction. */
  private async unmatchedDeposit(provider: string, result: ChargeResult, why: string) {
    await this.inbox.admins('admin.reserved_account.unmatched_deposit', {
      subject: `${provider}:${result.providerTransactionId}`,
      title: `Bank transfer not credited: ${formatMoney(result.amount, result.currency)}`,
      body: `${provider} transaction ${result.providerTransactionId} (reference ${result.reference || 'none'}) was not credited: ${why}. Find its owner, then top the wallet up by hand.`,
      link: '/orders/reserved-accounts',
    });
  }

  /**
   * Transfers into reserved accounts whose notification never came: Flutterwave's successful transactions of the last
   * few days carrying our references, each re-read by its ID and credited once (`recordDeposit` is idempotent by the
   * transaction ID). Run by the `payments` job, and by admins on demand.
   */
  async sweepReservedDeposits(now = new Date(), days = depositSweepDays) {
    const flutterwave = this.providers.flutterwave;
    if (!flutterwave) return { skipped: 'flutterwave_not_configured' as const };
    const from = dayKey(new Date(now.getTime() - days * 24 * 3600_000));
    const to = dayKey(now);
    let pages = 0;
    let checked = 0;
    let credited = 0;
    let failed = 0;
    for (let page = 1; page <= depositSweepPages; page++) {
      let listed: { ids: string[]; lastPage: boolean };
      try {
        listed = await flutterwave.reservedDeposits({ from, to, page });
      } catch (error) {
        this.logger.warn({ err: error, page }, 'Could not list Flutterwave transactions for the deposit sweep');
        return { pages, checked, credited, failed, error: 'list_failed' as const };
      }
      pages += 1;
      for (const id of listed.ids) {
        if (await this.prisma.payment.findUnique({ where: { reference: `bc_dep_flutterwave_${id}` }, select: { id: true } })) continue;
        checked += 1;
        try {
          const outcome = await this.flutterwaveCharge(id);
          if ('credited' in outcome && outcome.credited) credited += 1;
        } catch (error) {
          failed += 1;
          this.logger.warn({ err: error, transactionId: id }, 'Could not re-read a Flutterwave deposit');
        }
      }
      if (listed.lastPage) break;
    }
    if (credited) this.logger.log({ credited }, 'Deposit sweep credited transfers whose notification never came');
    return { pages, checked, credited, failed };
  }

  async simulateDeposit(resellerId: string, mode: LedgerMode, accountId: string, amount: number) {
    if (mode !== 'test') throw testModeOnly();
    const account = await this.prisma.reservedAccount.findFirst({ where: { id: accountId, resellerId, mode: 'test', customerId: null } });
    if (!account) throw notFound('reserved account');
    const outcome = await this.recordDeposit('sandbox', {
      status: 'succeeded',
      providerTransactionId: randomUUID(),
      reference: account.providerReference,
      amount: BigInt(amount),
      currency: account.currency,
      fee: 0n,
    });
    return { object: 'simulated_deposit' as const, credited: outcome.credited, amount, currency: account.currency };
  }

  // -- Provider notifications ------------------------------------------------------------------------------------

  /**
   * A Flutterwave charge notification. The notification only says something happened: the result is always
   * re-read from Flutterwave before any money moves.
   */
  async flutterwaveCharge(transactionId: string) {
    const flutterwave = this.providers.flutterwave;
    if (!flutterwave) return { handled: false };
    const result = await flutterwave.verifyById(transactionId);
    const payment = await this.prisma.payment.findUnique({ where: { reference: result.reference } });
    if (payment && payment.provider === 'flutterwave') {
      const settled = await this.settle(payment, result);
      return { handled: true, status: settled.status };
    }
    return { handled: true, ...(await this.recordDeposit('flutterwave', result)) };
  }

  /**
   * A notification naming a payment by the provider's own ID (Stripe's session, pawaPay's deposit) or our reference
   * (Monnify's paymentReference, Paystack's reference). It only says something happened: the payment is re-read from the provider.
   */
  async paymentNotice(provider: string, by: { providerTransactionId?: string; reference?: string }) {
    const payment = by.providerTransactionId
      ? await this.prisma.payment.findUnique({ where: { provider_providerTransactionId: { provider, providerTransactionId: by.providerTransactionId } } })
      : by.reference
        ? await this.prisma.payment.findUnique({ where: { reference: by.reference } })
        : null;
    if (!payment || payment.provider !== provider) return { handled: false, reason: 'unknown_payment' };
    if (payment.status === 'failed') {
      await this.recheckClosed(payment);
      return { handled: true, status: payment.status };
    }
    const settled = await this.requery(payment);
    return { handled: true, status: settled.status };
  }

  // -- Money that cannot be credited -------------------------------------------------------------------------------

  /**
   * A notification for a payment already closed as failed: some gateways' pages still take money after BitoCard has
   * given up on them. Re-read it; money taken now cannot be credited (the checkout or top-up is closed), so it is refunded.
   */
  private async recheckClosed(payment: Payment) {
    if (payment.unmatchedAt || payment.provider === 'sandbox') return;
    const provider = await this.providerFor(payment);
    if (!provider) return;
    const result = await provider.verify(paymentRef(payment), { closed: true });
    if (result?.status === 'succeeded' && result.reference === payment.reference) await this.unmatched(payment, result, 'late');
  }

  /** Records money that cannot be credited, tells finance once, and refunds it in full through the same gateway. */
  private async unmatched(payment: Payment, result: ChargeResult, reason: 'late' | 'mismatch') {
    const flagged = await this.prisma.payment.updateMany({
      where: { id: payment.id, unmatchedAt: null },
      data: {
        unmatchedReason: reason,
        unmatchedAmountMinor: result.amount,
        unmatchedCurrency: result.currency,
        unmatchedTransactionId: result.providerTransactionId,
        unmatchedAt: new Date(),
      },
    });
    if (flagged.count === 1) {
      const where = payment.connectionId ? `the reseller's own ${payment.provider} account` : payment.provider;
      const paid = formatMoney(result.amount, result.currency);
      await this.inbox.admins('admin.payment.unmatched', {
        subject: payment.id,
        title: 'A payment could not be credited',
        body:
          reason === 'late'
            ? `${paid} was paid through ${where} after the payment had closed. It is being refunded to the payer.`
            : `${paid} was paid through ${where} for a payment of ${formatMoney(payment.amountMinor, payment.currency)}. It is being refunded to the payer.`,
        link: '/orders',
        mode: payment.mode,
      });
    }
    await this.refundUnmatched(payment.id);
  }

  /**
   * Refunds unmatched money: the same reference on every retry (a new one only after the gateway refused), so a retry
   * after a timeout finds the refund already made. Never throws; the payments job retries.
   */
  async refundUnmatched(paymentId: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment?.unmatchedAt || payment.unmatchedRefundedAt || payment.unmatchedAmountMinor === null || !payment.unmatchedCurrency) return;
    if (payment.unmatchedRefundAttempts >= maxUnmatchedRefundAttempts) return;
    let refused = false;
    const provider = await this.providerFor(payment).catch(() => null);
    if (!provider) {
      refused = true;
      this.logger.error({ paymentId, provider: payment.provider }, 'Unmatched payment needs a gateway that is no longer set up');
    } else {
      const base = `bc_rf_pay_${payment.id.replaceAll('-', '')}`;
      const ref = {
        reference: payment.reference,
        providerTransactionId: payment.unmatchedTransactionId,
        amount: payment.unmatchedAmountMinor,
        currency: payment.unmatchedCurrency,
        refundReference: payment.unmatchedRefundAttempts > 0 ? `${base}_${payment.unmatchedRefundAttempts}` : base,
      };
      try {
        const result = payment.unmatchedRefundId ? await provider.refundStatus({ ...ref, providerRefundId: payment.unmatchedRefundId }) : await provider.refund(ref);
        refused = result.status === 'failed';
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: refused ? { unmatchedRefundId: null } : { unmatchedRefundId: result.providerRefundId, ...(result.status === 'refunded' ? { unmatchedRefundedAt: new Date() } : {}) },
        });
      } catch (error) {
        refused = error instanceof ProviderError && error.definite;
        this.logger.warn({ err: error instanceof Error ? error.message : 'unknown', paymentId }, 'Unmatched payment not refunded yet; the payments job retries');
      }
    }
    if (!refused) return;
    const after = await this.prisma.payment.update({ where: { id: payment.id }, data: { unmatchedRefundAttempts: { increment: 1 } } });
    if (after.unmatchedRefundAttempts === maxUnmatchedRefundAttempts) {
      await this.inbox.admins('admin.payment.unmatched_refund_stuck', {
        subject: payment.id,
        title: 'A refund of an uncredited payment needs attention',
        body: `Refunding ${formatMoney(payment.unmatchedAmountMinor, payment.unmatchedCurrency)} through ${payment.provider} failed ${maxUnmatchedRefundAttempts} times. Refund the payer by hand.`,
        link: '/orders',
        mode: payment.mode,
      });
    }
  }

  async monnifyDeposit(transactionReference: string) {
    const monnify = this.providers.monnify;
    if (!monnify) return { handled: false };
    return { handled: true, ...(await this.recordDeposit('monnify', await monnify.verifyTransaction(transactionReference))) };
  }

  async paystackDeposit(reference: string) {
    const paystack = this.providers.paystack;
    if (!paystack) return { handled: false };
    const transfer = await paystack.verifyDedicatedDeposit(reference);
    if (!transfer) return { handled: false };
    const { result, customerCode, accountNumber } = transfer;
    const request = await this.prisma.reservedAccountRequest.findUnique({
      where: { provider_providerCustomerId: { provider: 'paystack', providerCustomerId: customerCode } },
    });
    if (request?.mode === 'live' && request.status === 'pending') {
      // The account may be opening right now. A retry must use the saved account number before crediting it.
      throw providerUnavailable('Paystack dedicated account reconciliation');
    }
    const account = request?.mode === 'live' && request.status === 'active'
      ? await this.prisma.reservedAccount.findFirst({
        where: { provider: 'paystack', mode: 'live', providerReference: request.reference, accountNumber },
        select: { providerReference: true },
      }) : null;
    if (!account) {
      if (result.status === 'succeeded') await this.unmatchedDeposit('paystack', result, 'its dedicated account could not be matched');
      return { handled: true, credited: false, reason: 'unknown_account' };
    }
    return { handled: true, ...(await this.recordDeposit('paystack', { ...result, reference: account.providerReference })) };
  }
}

/** A payment under the gateway's least charge: the payer's to fix, with the least amount when it is known. */
function tooSmall(least: bigint | null, currency: string) {
  return new ApiError(
    HttpStatus.BAD_REQUEST,
    'invalid_request_error',
    'amount_too_small',
    least === null
      ? 'This amount is below the least this payment method takes. Pay a little more, or choose another payment method.'
      : `This payment method takes at least ${formatMoney(least, currency.toUpperCase())}. Pay at least that, or choose another payment method.`,
    'amount',
  );
}
