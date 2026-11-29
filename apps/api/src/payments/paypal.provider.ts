import { createHash } from 'node:crypto';
import { ProviderError, providerRequest } from './provider-error.js';
import { toMajor, type ChargeResult, type CheckoutInput, type CheckoutProvider, type PaymentRef, type RefundResult } from './providers.js';

type Money = { currency_code?: string; value?: string };
type Link = { href?: string; rel?: string };
type Capture = {
  id?: string;
  status?: string;
  amount?: Money;
  custom_id?: string;
  invoice_id?: string;
  status_details?: { reason?: string };
  seller_receivable_breakdown?: { paypal_fee?: Money };
};
type Order = {
  id?: string;
  status?: string;
  links?: Link[];
  purchase_units?: Array<{ custom_id?: string; invoice_id?: string; amount?: Money; payments?: { captures?: Capture[] } }>;
};
type PaypalRefund = { id?: string; status?: string; status_details?: { reason?: string } };
type Token = { access_token?: string; expires_in?: number };

/**
 * The currencies PayPal takes for payments (developer.paypal.com/api/rest/reference/currency-codes). It takes none of
 * BitoCard's African markets' own currencies, so those are charged in US dollars (`fallbackCurrency`).
 */
const paypalCurrencies = new Set(['AUD', 'BRL', 'CAD', 'CNY', 'CZK', 'DKK', 'EUR', 'HKD', 'HUF', 'ILS', 'JPY', 'MYR', 'MXN', 'TWD', 'NZD', 'NOK', 'PHP', 'PLN', 'GBP', 'SGD', 'SEK', 'CHF', 'THB', 'USD']);
/** PayPal takes these in whole units only. */
const wholeUnits = new Set(['HUF', 'JPY', 'TWD']);

/** BitoCard's minor units (always hundredths) as PayPal's decimal string. */
export function paypalValue(amount: bigint, currency: string) {
  if (!wholeUnits.has(currency.toUpperCase())) return toMajor(amount);
  if (amount % 100n !== 0n) throw new ProviderError('paypal', `${currency} takes whole amounts only`, true);
  return (amount / 100n).toString();
}

/** PayPal's decimal string as BitoCard's minor units; null when it is not a plain amount. */
export function fromPaypal(value: string | undefined) {
  if (!value || !/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

/** Access tokens by client and address, kept until a minute before they expire (PayPal's last about nine hours). */
const tokens = new Map<string, { token: string; until: number }>();

/** Forgets cached access tokens (tests). */
export function forgetPaypalTokens() {
  tokens.clear();
}

/** The `issue` codes PayPal gives in an error's details, which say more than its message. */
function issuesOf(error: unknown): string[] {
  return error instanceof ProviderError ? (error.message.match(/\b[A-Z][A-Z_]{4,}\b/g) ?? []) : [];
}

/**
 * PayPal (Orders v2): the payer approves the payment on PayPal's page, with their PayPal balance or a card, then
 * BitoCard captures it. The order's ID is the payment's provider ID (kept when the page is opened) so checks and
 * notifications find it; our reference is the order's `custom_id` and `invoice_id`. Capturing happens when the payment
 * is checked (the payer's return, a notification or the payments job), once, under a request ID made from our
 * reference, so a check repeated or run twice never captures twice. The sandbox is its own address with its own
 * client: PAYPAL_SANDBOX keeps those credentials away from live payments.
 */
export class PaypalProvider implements CheckoutProvider {
  readonly name = 'paypal';
  /** African markets' currencies are charged in US dollars. */
  readonly fallbackCurrency = 'USD';

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly baseUrl: string,
    private readonly webhookId?: string,
  ) {}

  private get base() {
    return this.baseUrl.replace(/\/+$/, '');
  }

  /** An OAuth access token for the client (client credentials), cached until shortly before it expires. */
  async accessToken() {
    const key = createHash('sha256').update(`${this.base}\n${this.clientId}\n${this.clientSecret}`).digest('hex');
    const cached = tokens.get(key);
    if (cached && cached.until > Date.now()) return cached.token;
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const reply = await providerRequest<Token>(this.name, `${this.base}/v1/oauth2/token`, {
      method: 'POST',
      headers: { authorization: `Basic ${basic}` },
      form: { grant_type: 'client_credentials' },
    });
    if (!reply?.access_token) throw new ProviderError(this.name, 'no access token returned', false);
    const lifetime = Math.max(60, Number(reply.expires_in) || 3600);
    tokens.set(key, { token: reply.access_token, until: Date.now() + (lifetime - 60) * 1000 });
    return reply.access_token;
  }

  private async call<T>(path: string, init: { method?: string; body?: unknown; requestId?: string } = {}) {
    const token = await this.accessToken();
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    // PayPal-Request-Id makes a create, capture or refund idempotent: a repeat answers the first.
    if (init.requestId) headers['paypal-request-id'] = init.requestId;
    if (init.method === 'POST') headers.prefer = 'return=representation';
    try {
      return await providerRequest<T>(this.name, `${this.base}${path}`, { method: init.method, body: init.body, headers });
    } catch (error) {
      // The token was revoked or rotated before it expired: forget it so the next call gets a new one.
      if (error instanceof ProviderError && error.status === 401) tokens.clear();
      throw error;
    }
  }

  /** PayPal takes payers from almost everywhere; which markets offer it is an admin's choice. */
  supportsCheckout(_country: string, currency: string) {
    return /^[A-Z]{3}$/.test(currency);
  }

  takesCurrency(currency: string) {
    return paypalCurrencies.has(currency.toUpperCase());
  }

  async createCheckout(input: CheckoutInput) {
    const currency = input.currency.toUpperCase();
    if (!this.takesCurrency(currency)) throw new ProviderError(this.name, `PayPal cannot take ${currency}`, true, 400, 'currency_unsupported');
    let order: Order;
    try {
      order = await this.call<Order>('/v2/checkout/orders', {
        method: 'POST',
        requestId: input.reference,
        body: {
          intent: 'CAPTURE',
          purchase_units: [
            {
              custom_id: input.reference,
              invoice_id: input.reference,
              description: input.description.slice(0, 127),
              amount: { currency_code: currency, value: paypalValue(input.amount, currency) },
            },
          ],
          payment_source: {
            paypal: {
              ...(input.email ? { email_address: input.email } : {}),
              experience_context: {
                shipping_preference: 'NO_SHIPPING',
                user_action: 'PAY_NOW',
                landing_page: 'NO_PREFERENCE',
                return_url: input.returnUrl,
                cancel_url: input.returnUrl,
              },
            },
          },
        },
      });
    } catch (error) {
      if (issuesOf(error).some(issue => issue === 'CURRENCY_NOT_SUPPORTED' || issue === 'CURRENCY_NOT_SUPPORTED_FOR_COUNTRY' || issue === 'UNSUPPORTED_CURRENCY')) {
        throw new ProviderError(this.name, `the PayPal account cannot take ${currency}`, true, 400, 'currency_unsupported');
      }
      throw error;
    }
    const link = order.links?.find(item => item.rel === 'payer-action' || item.rel === 'approve')?.href;
    if (!order.id || !link?.startsWith('https://')) throw new ProviderError(this.name, 'no payment page returned', false);
    return { checkoutUrl: link, providerTransactionId: order.id };
  }

  private async order(id: string) {
    return this.call<Order>(`/v2/checkout/orders/${encodeURIComponent(id)}`);
  }

  /**
   * Reads the order and, once the payer has approved it, captures it. `closed` (the payment was already given up on):
   * an approval is left to lapse instead of captured, so no money is taken only to be refunded.
   */
  async verify(payment: PaymentRef, options: { closed?: boolean } = {}): Promise<ChargeResult | null> {
    if (!payment.providerTransactionId) return null;
    let order: Order;
    try {
      order = await this.order(payment.providerTransactionId);
    } catch (error) {
      // No such order (never created, or long gone): nothing was paid. A refused client (401, 403) is reported.
      if (error instanceof ProviderError && error.definite && error.status === 404) return null;
      throw error;
    }
    if (order.status === 'APPROVED' && !options.closed) order = await this.capture(payment, order);
    return this.result(payment, order);
  }

  private async capture(payment: PaymentRef, order: Order) {
    try {
      return await this.call<Order>(`/v2/checkout/orders/${encodeURIComponent(order.id!)}/capture`, { method: 'POST', requestId: `capture-${payment.reference}`, body: {} });
    } catch (error) {
      const issues = issuesOf(error);
      // Captured already (another check got there first): read it again.
      if (issues.includes('ORDER_ALREADY_CAPTURED')) return this.order(order.id!);
      // The card or balance was refused: the payer can choose another way to pay on PayPal's page, so it is still open.
      if (issues.includes('INSTRUMENT_DECLINED') || issues.includes('PAYER_ACTION_REQUIRED')) return { ...order, status: 'PAYER_ACTION_REQUIRED' };
      throw error;
    }
  }

  private result(payment: PaymentRef, order: Order): ChargeResult | null {
    const unit = order.purchase_units?.[0];
    const capture = unit?.payments?.captures?.[0];
    const reference = capture?.custom_id ?? unit?.custom_id ?? capture?.invoice_id ?? unit?.invoice_id ?? '';
    const money = capture?.amount ?? unit?.amount;
    const currency = (money?.currency_code ?? payment.currency).toUpperCase();
    const amount = fromPaypal(money?.value) ?? 0n;
    const base = { providerTransactionId: order.id ?? payment.providerTransactionId ?? '', reference, amount, currency };
    if (order.status === 'VOIDED') return { status: 'failed', ...base, fee: 0n, failureReason: 'The PayPal payment was cancelled.' };
    if (order.status !== 'COMPLETED' || !capture) return null;
    const status = String(capture.status ?? '').toUpperCase();
    if (status === 'DECLINED' || status === 'FAILED') return { status: 'failed', ...base, fee: 0n, failureReason: 'PayPal declined the payment.' };
    // PENDING: PayPal is holding it (an eCheck, a review): it is credited once PayPal completes it.
    if (status !== 'COMPLETED' && status !== 'REFUNDED' && status !== 'PARTIALLY_REFUNDED') return { status: 'pending', ...base, fee: 0n };
    const fee = capture.seller_receivable_breakdown?.paypal_fee;
    return { status: 'succeeded', ...base, fee: fee && fee.currency_code?.toUpperCase() === currency ? (fromPaypal(fee.value) ?? 0n) : 0n };
  }

  /** Refunds go against the order's capture, found from the order; the refund reference makes a repeat answer the first. */
  async refund(payment: PaymentRef & { refundReference: string }): Promise<RefundResult> {
    if (!payment.providerTransactionId) throw new ProviderError(this.name, 'no payment to refund', true);
    const order = await this.order(payment.providerTransactionId);
    const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
    if (!capture?.id) throw new ProviderError(this.name, 'the payment has no capture to refund', true);
    const refund = await this.call<PaypalRefund>(`/v2/payments/captures/${encodeURIComponent(capture.id)}/refund`, {
      method: 'POST',
      requestId: payment.refundReference,
      body: {
        amount: { currency_code: payment.currency.toUpperCase(), value: paypalValue(payment.amount, payment.currency) },
        note_to_payer: 'Refund for a payment that could not be used',
      },
    });
    return this.refundResult(refund);
  }

  async refundStatus(payment: { providerRefundId: string }): Promise<RefundResult> {
    return this.refundResult(await this.call<PaypalRefund>(`/v2/payments/refunds/${encodeURIComponent(payment.providerRefundId)}`));
  }

  private refundResult(refund: PaypalRefund): RefundResult {
    const status = String(refund.status ?? '').toUpperCase();
    if (!refund.id) throw new ProviderError(this.name, 'no refund returned', false);
    return {
      status: status === 'COMPLETED' ? 'refunded' : status === 'FAILED' || status === 'CANCELLED' ? 'failed' : 'pending',
      providerRefundId: refund.id,
      failureReason: status === 'FAILED' || status === 'CANCELLED' ? (refund.status_details?.reason ?? 'Refund failed') : undefined,
    };
  }

  /**
   * Notifications are checked with PayPal itself (`verify-webhook-signature`, with the webhook's ID from PayPal's
   * dashboard), since PayPal signs them with certificates it rotates. Without the webhook's ID nothing is trusted.
   * The body is never trusted anyway: it only names an order, which is read back.
   */
  async webhookTrusted(headers: Record<string, string | undefined>, rawBody: Buffer | undefined) {
    if (!this.webhookId || !rawBody) return false;
    const needed = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
    if (needed.some(name => !headers[name])) return false;
    let event: unknown;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return false;
    }
    const reply = await this.call<{ verification_status?: string }>('/v1/notifications/verify-webhook-signature', {
      method: 'POST',
      body: {
        auth_algo: headers['paypal-auth-algo'],
        cert_url: headers['paypal-cert-url'],
        transmission_id: headers['paypal-transmission-id'],
        transmission_sig: headers['paypal-transmission-sig'],
        transmission_time: headers['paypal-transmission-time'],
        webhook_id: this.webhookId,
        webhook_event: event,
      },
    });
    return reply?.verification_status === 'SUCCESS';
  }
}

/** The order a PayPal notification is about: an order event names it, a capture event names it as its related order. */
export function paypalOrderOf(event: { event_type?: string; resource?: { id?: string; supplementary_data?: { related_ids?: { order_id?: string } } } }) {
  const type = event.event_type ?? '';
  if (type.startsWith('CHECKOUT.ORDER.')) return event.resource?.id ?? null;
  if (type.startsWith('PAYMENT.CAPTURE.')) return event.resource?.supplementary_data?.related_ids?.order_id ?? null;
  return null;
}
