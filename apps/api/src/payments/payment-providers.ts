import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { inSandbox, isTestKey, urlsFor } from '../integrations/endpoints.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { FlutterwaveProvider } from './flutterwave.provider.js';
import { MonnifyProvider } from './monnify.provider.js';
import { PawapayPaymentsProvider } from './pawapay.provider.js';
import { PaypalProvider } from './paypal.provider.js';
import { PaystackProvider } from './paystack.provider.js';
import type { CheckoutProvider, ReservedAccountProvider, TransferProvider } from './providers.js';
import { SandboxProvider } from './sandbox.provider.js';
import { type MobileMoneyPayouts, PawapayPayouts, SandboxMobileMoney } from '../payouts/mobile-money.js';
import { SandboxTremendous, TremendousClient, type TremendousPayouts, tremendousProducts } from '../payouts/tremendous.js';
import { StripeProvider } from './stripe.provider.js';

/** The payment gateways an admin can offer per market, for wallet top-ups and customer checkout, as payers see them. */
export const paymentGateways = {
  stripe: { name: 'Stripe', label: 'Card', description: 'Visa, Mastercard, American Express and other cards' },
  flutterwave: { name: 'Flutterwave', label: 'Card, bank or mobile money', description: 'Cards, bank transfer, USSD and mobile money where available' },
  monnify: { name: 'Monnify', label: 'Bank transfer or card', description: 'Nigerian bank transfer, USSD or card' },
  pawapay: { name: 'pawaPay', label: 'Mobile money', description: 'Approve the payment on your phone with your mobile money provider' },
  paystack: { name: 'Paystack', label: 'Card, bank or USSD', description: 'Cards, bank transfer, USSD and mobile money where available' },
  paypal: { name: 'PayPal', label: 'PayPal', description: 'Pay with your PayPal balance, or a card through PayPal' },
} as const;
export type PaymentGateway = keyof typeof paymentGateways;
export const isPaymentGateway = (value: string): value is PaymentGateway => Object.hasOwn(paymentGateways, value);

export const providerUnavailable = (what: string) =>
  new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', `${what} is not available in your country yet.`);

/**
 * Whether a Nigerian reseller's account numbers wait for the owner's BVN check with Flutterwave (consent, then the name
 * matched): where Flutterwave comes first in the market's order, or no order is saved (Flutterwave, then Monnify). Where
 * Paystack comes first the owner enters the BVN and date of birth with the request instead, as customers do.
 */
export const routeNeedsBvn = (priority: readonly string[]) => priority.length === 0 || priority[0] === 'flutterwave';

/**
 * Whether Paystack may open a market's account numbers: then, in Nigeria, the person also gives a bank account linked
 * to their BVN, which Paystack validates them with before opening one (Nigerian rules).
 */
export const routeHasPaystack = (priority: readonly string[]) => priority.includes('paystack');

/**
 * The configured payment providers, chosen by mode, country and currency. Test mode always uses the sandbox;
 * live mode uses only providers with keys configured, in order of preference.
 */
@Injectable()
export class PaymentProviders {
  private readonly logger = new Logger('PaymentProviders');
  private readonly clients: () => {
    sandbox: SandboxProvider;
    flutterwave: FlutterwaveProvider | null;
    monnify: MonnifyProvider | null;
    stripe: StripeProvider | null;
    pawapay: PawapayPaymentsProvider | null;
    paystack: PaystackProvider | null;
    paypal: PaypalProvider | null;
  };

  constructor(private readonly integrations: IntegrationsService) {
    // A gateway switched to its sandbox (Settings > Integrations) is never used for live money: its credentials are
    // only tested from the integration, so sandbox payments can never credit a wallet.
    this.clients = integrations.derive(settings => {
      const config = urlsFor(settings, 'live');
      return {
        sandbox: new SandboxProvider(config.DASHBOARD_URL),
        flutterwave:
          config.FLUTTERWAVE_SECRET_KEY && !inSandbox(settings, 'flutterwave') && this.liveKey('flutterwave', config.FLUTTERWAVE_SECRET_KEY) ? new FlutterwaveProvider(config.FLUTTERWAVE_SECRET_KEY, config.FLUTTERWAVE_API_URL, config.FLUTTERWAVE_WEBHOOK_HASH) : null,
        monnify:
          config.MONNIFY_API_KEY && config.MONNIFY_SECRET_KEY && config.MONNIFY_CONTRACT_CODE && !inSandbox(settings, 'monnify')
            ? new MonnifyProvider(config.MONNIFY_API_KEY, config.MONNIFY_SECRET_KEY, config.MONNIFY_CONTRACT_CODE, config.MONNIFY_API_URL)
            : null,
        stripe: config.STRIPE_SECRET_KEY && !inSandbox(settings, 'stripe') && this.liveKey('stripe', config.STRIPE_SECRET_KEY) ? new StripeProvider(config.STRIPE_SECRET_KEY, config.STRIPE_API_URL, config.STRIPE_WEBHOOK_SECRET, config.STRIPE_TAX_CODE) : null,
        pawapay: config.PAWAPAY_API_TOKEN && !inSandbox(settings, 'pawapay') ? new PawapayPaymentsProvider(config.PAWAPAY_API_TOKEN, config.PAWAPAY_API_URL, config.PAWAPAY_CALLBACK_TOKEN) : null,
        paystack: config.PAYSTACK_SECRET_KEY && !inSandbox(settings, 'paystack') && this.liveKey('paystack', config.PAYSTACK_SECRET_KEY) ? new PaystackProvider(config.PAYSTACK_SECRET_KEY, config.PAYSTACK_API_URL) : null,
        // PayPal's sandbox is its own app at its own address: with the switch on, its credentials are only tested.
        paypal:
          config.PAYPAL_CLIENT_ID && config.PAYPAL_CLIENT_SECRET && !inSandbox(settings, 'paypal')
            ? new PaypalProvider(config.PAYPAL_CLIENT_ID, config.PAYPAL_CLIENT_SECRET, config.PAYPAL_API_URL, config.PAYPAL_WEBHOOK_ID)
            : null,
      };
    });
  }

  /** A test key with the Sandbox switch off is refused: test cards must never credit real wallets or pay for real orders. */
  private liveKey(id: string, key: string) {
    if (!isTestKey(id, key)) return true;
    this.logger.error({ provider: id }, 'A test key is saved for live payments; the gateway is off until a live key is saved or Sandbox is switched on');
    return false;
  }

  get sandbox() {
    return this.clients().sandbox;
  }

  /** Null until its secret key is set (admin Settings > Integrations, or the environment). */
  get flutterwave() {
    return this.clients().flutterwave;
  }

  get monnify() {
    return this.clients().monnify;
  }

  get stripe() {
    return this.clients().stripe;
  }

  get pawapay() {
    return this.clients().pawapay;
  }

  get paystack() {
    return this.clients().paystack;
  }

  get paypal() {
    return this.clients().paypal;
  }

  /** A gateway set up for live payments (credentials set, not switched to its sandbox), or null. */
  live(gateway: string): CheckoutProvider | null {
    if (!isPaymentGateway(gateway)) return null;
    return this.clients()[gateway];
  }

  /** The provider that handled an existing payment (`payments.provider`), or null if it is no longer set up. */
  checkoutByName(name: string): CheckoutProvider | null {
    return name === 'sandbox' ? this.sandbox : this.live(name);
  }

  /**
   * A reseller's own account with a gateway (their connection's credentials), at the gateway's live address: payments
   * go into their account, never BitoCard's. Null for a gateway resellers cannot connect, or credentials missing a key.
   */
  forAccount(gateway: string, credentials: Record<string, string>): CheckoutProvider | null {
    const config = urlsFor(this.integrations.config, 'live');
    if (gateway === 'stripe' && credentials.secret_key) return new StripeProvider(credentials.secret_key, config.STRIPE_API_URL, credentials.webhook_secret || undefined);
    if (gateway === 'flutterwave' && credentials.secret_key) return new FlutterwaveProvider(credentials.secret_key, config.FLUTTERWAVE_API_URL, credentials.webhook_hash || undefined);
    if (gateway === 'paystack' && credentials.secret_key) return new PaystackProvider(credentials.secret_key, config.PAYSTACK_API_URL);
    if (gateway === 'paypal' && credentials.client_id && credentials.client_secret) {
      return new PaypalProvider(credentials.client_id, credentials.client_secret, config.PAYPAL_API_URL, credentials.webhook_id || undefined);
    }
    if (gateway === 'monnify' && credentials.api_key && credentials.secret_key && credentials.contract_code) {
      return new MonnifyProvider(credentials.api_key, credentials.secret_key, credentials.contract_code, config.MONNIFY_API_URL);
    }
    return null;
  }

  /** The payment page for a gateway the market offers. Test mode always uses the sandbox. */
  async checkout(mode: LedgerMode, gateway: string, country: string, currency: string): Promise<CheckoutProvider> {
    if (mode === 'test') return this.sandbox;
    const provider = this.live(gateway);
    if (!provider || !(await provider.supportsCheckout(country, currency))) throw providerUnavailable(`${isPaymentGateway(gateway) ? paymentGateways[gateway].label : 'This payment method'}`);
    return provider;
  }

  /** A saved market order is authoritative. Unconfigured markets keep their existing routing. */
  reservedAccounts(mode: LedgerMode, country: string, currency: string, priority: readonly string[] = [], customer = false): Array<ReservedAccountProvider | PaystackProvider> {
    if (mode === 'test') return [this.sandbox];
    const available = { flutterwave: this.flutterwave, paystack: this.paystack };
    const ordered = priority.length
      ? priority.map(name => name === 'flutterwave' || name === 'paystack' ? available[name] : null)
      : [this.flutterwave, ...(customer ? [] : [this.monnify])];
    const providers = ordered.filter((provider): provider is FlutterwaveProvider | MonnifyProvider | PaystackProvider =>
      provider !== null && provider.supportsReservedAccounts(country, currency));
    if (providers.length === 0) throw providerUnavailable('Reserved bank accounts');
    return providers;
  }

  transfers(mode: LedgerMode, country: string): TransferProvider {
    if (mode === 'test') return this.sandbox;
    if (!this.flutterwave?.supportsTransfers(country)) throw providerUnavailable('Bank payouts');
    return this.flutterwave;
  }

  /** Withdrawals to mobile money: pawaPay live (set up, Sandbox off), the sandbox in test mode. */
  mobileMoney(mode: LedgerMode): MobileMoneyPayouts {
    if (mode === 'test') return this.sandboxMobileMoney;
    const settings = this.integrations.config;
    if (!settings.PAWAPAY_API_TOKEN || inSandbox(settings, 'pawapay')) throw providerUnavailable('Mobile money withdrawals');
    return new PawapayPayouts(settings.PAWAPAY_API_TOKEN, urlsFor(settings, 'live').PAWAPAY_API_URL);
  }

  /** pawaPay's payout fee agreed with BitoCard (a percentage), or null while it is not set. */
  mobileMoneyFeePercent() {
    const fee = this.integrations.config.PAWAPAY_PAYOUT_FEE_PERCENT?.trim();
    return fee && /^\d{1,2}(\.\d{1,4})?$/.test(fee) ? fee : null;
  }

  /** The mobile money provider that handled an existing payout, or null. */
  mobileMoneyByName(name: string): MobileMoneyPayouts | null {
    if (name === 'sandbox') return this.sandboxMobileMoney;
    if (name !== 'pawapay') return null;
    try {
      return this.mobileMoney('live');
    } catch {
      return null;
    }
  }

  private readonly sandboxMobileMoney = new SandboxMobileMoney();
  private readonly sandboxTremendous = new SandboxTremendous();

  /**
   * Withdrawals as Tremendous rewards: live while Tremendous is set up (an API key, a campaign or products, Sandbox
   * off), the sandbox in test mode.
   */
  tremendous(mode: LedgerMode): TremendousPayouts {
    if (mode === 'test') return this.sandboxTremendous;
    const settings = this.integrations.config;
    const choice = { campaignId: settings.TREMENDOUS_CAMPAIGN_ID?.trim() || undefined, products: tremendousProducts(settings.TREMENDOUS_PRODUCTS) };
    if (!settings.TREMENDOUS_API_KEY?.trim() || inSandbox(settings, 'tremendous') || (!choice.campaignId && !choice.products.length)) {
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Payouts through Tremendous are not available right now.');
    }
    return new TremendousClient(settings.TREMENDOUS_API_KEY, urlsFor(settings, 'live').TREMENDOUS_API_URL, choice);
  }

  /** The Tremendous webhook's private key, which its notifications are signed with. */
  tremendousWebhookSecret() {
    return this.integrations.config.TREMENDOUS_WEBHOOK_SECRET?.trim() || undefined;
  }

  /** Whether live payouts through Tremendous can be sent now. */
  tremendousReady() {
    try {
      this.tremendous('live');
      return true;
    } catch {
      return false;
    }
  }

  /** The Tremendous client that handled an existing payout, or null. */
  tremendousByName(name: string): TremendousPayouts | null {
    if (name === 'sandbox') return this.sandboxTremendous;
    if (name !== 'tremendous') return null;
    try {
      return this.tremendous('live');
    } catch {
      return null;
    }
  }

  /** The transfer provider that handled an existing payout. */
  transfersByName(name: string): TransferProvider | null {
    if (name === 'sandbox') return this.sandbox;
    if (name === 'flutterwave') return this.flutterwave;
    return null;
  }
}
