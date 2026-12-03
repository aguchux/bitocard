import { createHmac, timingSafeEqual } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { ProviderError, providerRequest } from './provider-error.js';
import type { ChargeResult, CheckoutInput, CheckoutProvider, PaymentRef, RefundResult, ReservedAccountDetails, ReservedAccountInput } from './providers.js';

type PaystackResponse<T> = { status: boolean; message?: string; data: T };
type PaystackTransaction = {
  id: number; reference: string; status: string; amount: number; requested_amount?: number | null; currency: string; fees?: number | null; gateway_response?: string | null;
  domain?: string; channel?: string; customer?: { customer_code?: string }; authorization?: { channel?: string; receiver_bank_account_number?: string };
};
type PaystackRefund = { id: number; status: string; transaction?: number | { id?: number } };
type PaystackCustomer = { id: number; customer_code: string; email: string; identified?: boolean };
type PaystackBank = { name: string; code: string; active?: boolean; is_deleted?: boolean; currency?: string };

/** What a reserved account request's `last_error` holds while Paystack validates the person (asynchronous). */
export const paystackValidationPending = 'validation_pending';
/** The start of `last_error` when Paystack refused the validation; Paystack's reason follows. */
export const paystackValidationFailed = 'validation_failed: ';

/**
 * Paystack is validating the person's BVN and bank account (Nigerian rules: before an account number is opened for
 * them). Not a refusal: its `customeridentification.success` notification, or a later check, opens the account.
 */
export class PaystackValidationPending extends ProviderError {
  constructor() {
    super('paystack', paystackValidationPending, false);
  }
}
type PaystackDva = {
  id: number; bank: { name: string }; account_number: string; account_name: string; currency: string;
  active: boolean; assigned: boolean; customer?: { id?: number };
};

/**
 * The country each Paystack market takes payments in, in its own currency. A Paystack account belongs to one country
 * and takes that country's currency (US dollars only where Paystack enables them for the account), so admins switch
 * Paystack on only in the market BitoCard's account (or the reseller's) is in.
 */
const checkoutCurrencies: Record<string, string> = { NG: 'NGN', GH: 'GHS', KE: 'KES', ZA: 'ZAR' };

/**
 * Paystack's references take only letters, digits, `-`, `.` and `=`. Ours are `bc_<kind>_<hex>` and never contain a dot,
 * so underscores are sent as dots and turned back on the way in: the same payment always has the same Paystack reference.
 */
export const toPaystackReference = (reference: string) => reference.replaceAll('_', '.');
export const fromPaystackReference = (reference: string) => reference.replaceAll('.', '_');

/**
 * Paystack's transaction statuses that will not turn into a payment. `abandoned` is not one of them: it is how Paystack
 * shows a payment page opened but not paid yet, which the payer can still pay; the payment's own lifetime closes it.
 */
const notPaid = new Set(['failed', 'reversed']);

/**
 * Paystack (Nigeria, Ghana, Kenya, South Africa): payment pages (card, bank transfer, USSD, mobile money where local)
 * and refunds. Amounts are in the currency's subunit (kobo, pesewas, cents), which are BitoCard's minor units. Test keys
 * (sk_test_…) use the same address as live ones.
 */
export class PaystackProvider implements CheckoutProvider {
  readonly name = 'paystack';

  constructor(
    private readonly secretKey: string,
    private readonly baseUrl: string,
  ) {}

  private async call<T>(path: string, init: { method?: string; body?: unknown } = {}) {
    const res = await providerRequest<PaystackResponse<T>>(this.name, `${this.baseUrl}${path}`, { ...init, headers: { authorization: `Bearer ${this.secretKey}` } });
    if (!res?.status) throw new ProviderError(this.name, res?.message ?? 'request refused', true);
    return res.data;
  }

  /** Webhooks are signed: HMAC-SHA512 of the raw body with the secret key, in the x-paystack-signature header. */
  webhookTrusted(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!rawBody || !signature) return false;
    const expected = Buffer.from(createHmac('sha512', this.secretKey).update(rawBody).digest('hex'));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  supportsCheckout(country: string, currency: string) {
    return checkoutCurrencies[country] === currency;
  }

  supportsReservedAccounts(country: string, currency: string) {
    return (country === 'NG' || country === 'GH') && checkoutCurrencies[country] === currency;
  }

  /**
   * Multi-step assignment. The caller binds the Paystack customer to one wallet before we can create an account. In
   * Nigeria, where admins switched validation on (a bank account given), a customer Paystack has not validated is first validated (`POST /customer/:code/identification`, the BVN and
   * a bank account linked to it), which Paystack answers later: `PaystackValidationPending` until then. With
   * `validationSent`, a validation already asked for is waited on, never asked again.
   */
  async openDedicatedAccount(
    input: ReservedAccountInput,
    linkedCustomer: string | null,
    recoverOnly: boolean,
    bind: (code: string) => Promise<void>,
    validationSent = false,
  ): Promise<ReservedAccountDetails[]> {
    const country = input.currency === 'NGN' ? 'NG' : 'GH';
    const phone = input.phone ? parsePhoneNumberFromString(input.phone, country) : undefined;
    if (!recoverOnly && (!phone?.isValid() || phone.country !== country || !input.firstName || !input.lastName)) {
      throw new ProviderError(this.name, 'A first name, last name and local phone number are required for Paystack dedicated accounts', true);
    }
    const details = { email: input.email, first_name: input.firstName, last_name: input.lastName, phone: phone?.number };
    let customer: PaystackCustomer;
    try {
      customer = await this.call<PaystackCustomer>(`/customer/${encodeURIComponent(linkedCustomer ?? input.email)}`);
    } catch (error) {
      if (linkedCustomer || !(error instanceof ProviderError) || error.status !== 404) throw error;
      customer = await this.call<PaystackCustomer>('/customer', { method: 'POST', body: details });
    }
    if (!Number.isSafeInteger(customer?.id) || customer.id < 1 || !/^CUS_[A-Za-z0-9]+$/.test(customer.customer_code)) {
      throw new ProviderError(this.name, 'Paystack returned an invalid customer', false);
    }
    if (linkedCustomer ? customer.customer_code !== linkedCustomer : customer.email?.toLowerCase() !== input.email.toLowerCase()) {
      throw new ProviderError(this.name, 'Paystack returned a different customer', true);
    }
    const query = new URLSearchParams({ customer: String(customer.id), currency: input.currency, active: 'true' });
    const accounts = await this.call<PaystackDva[]>(`/dedicated_account?${query}`);
    if (!Array.isArray(accounts) || accounts.some(account => account.customer?.id !== customer.id)) {
      throw new ProviderError(this.name, 'Paystack returned an unexpected dedicated account list', false);
    }
    const existing = accounts.filter(account => account.active === true && account.assigned === true && account.currency === input.currency);
    if (existing.length) {
      if (!linkedCustomer) throw new ProviderError(this.name, 'The Paystack customer already has an account outside this wallet', true);
      if (existing.length !== 1) throw new ProviderError(this.name, 'Multiple Paystack accounts need reconciliation', false);
      return [this.dedicatedDetails(existing[0], input.currency)];
    }
    if (recoverOnly) throw new ProviderError(this.name, 'Paystack has not confirmed the dedicated account assignment', false);
    await bind(customer.customer_code);
    // Validation (a bank account linked to the BVN) only where admins switched it on, which is when a bank account is
    // given; otherwise Paystack takes the BVN with the account request.
    if (input.currency === 'NGN' && customer.identified !== true && input.bankCode) await this.validate(customer.customer_code, input, validationSent);
    const account = await this.call<PaystackDva>('/dedicated_account', {
      method: 'POST',
      body: { customer: customer.customer_code, first_name: details.first_name, last_name: details.last_name, phone: details.phone,
        ...(input.currency === 'NGN' && input.bvn ? { bvn: input.bvn } : {}),
        ...(this.secretKey.startsWith('sk_test_')
          ? { preferred_bank: 'test-bank' }
          : input.currency === 'NGN' ? { preferred_bank: 'wema-bank' } : {}) },
    }).catch((error: unknown) => {
      if (error instanceof ProviderError && error.status === 409) throw new ProviderError(this.name, 'Paystack has not confirmed the dedicated account assignment', false, 409);
      throw error;
    });
    if (account?.customer?.id !== undefined && account.customer.id !== customer.id) throw new ProviderError(this.name, 'Paystack returned an account for another customer', false);
    return [this.dedicatedDetails(account, input.currency)];
  }

  /** Asks Paystack to validate the person (unless already asked), then waits for its answer. */
  private async validate(code: string, input: ReservedAccountInput, validationSent: boolean): Promise<never> {
    if (!validationSent) {
      if (!input.bvn || !input.bankCode || !input.bankAccountNumber || !input.firstName || !input.lastName) {
        throw new ProviderError(this.name, 'Paystack needs the BVN and a bank account linked to it to validate the customer', true);
      }
      await this.call(`/customer/${encodeURIComponent(code)}/identification`, {
        method: 'POST',
        body: {
          country: 'NG',
          type: 'bank_account',
          account_number: input.bankAccountNumber,
          bvn: input.bvn,
          bank_code: input.bankCode,
          first_name: input.firstName,
          last_name: input.lastName,
        },
      });
    }
    throw new PaystackValidationPending();
  }

  /** Whether Paystack has validated the customer (`identified` on the customer). */
  async customerIdentified(code: string) {
    const customer = await this.call<PaystackCustomer>(`/customer/${encodeURIComponent(code)}`);
    if (customer?.customer_code !== code) throw new ProviderError(this.name, 'Paystack returned a different customer', false);
    return customer.identified === true;
  }

  /**
   * Opens the account for a customer Paystack has just validated (their names and phone are on the customer already),
   * or returns the one already assigned.
   */
  async assignValidated(code: string, currency: string): Promise<ReservedAccountDetails[]> {
    const customer = await this.call<PaystackCustomer>(`/customer/${encodeURIComponent(code)}`);
    if (customer?.customer_code !== code || !Number.isSafeInteger(customer.id)) throw new ProviderError(this.name, 'Paystack returned a different customer', false);
    const query = new URLSearchParams({ customer: String(customer.id), currency, active: 'true' });
    const accounts = await this.call<PaystackDva[]>(`/dedicated_account?${query}`);
    const existing = (Array.isArray(accounts) ? accounts : []).filter(account => account.active === true && account.assigned === true && account.currency === currency);
    if (existing.length === 1) return [this.dedicatedDetails(existing[0], currency)];
    if (existing.length > 1) throw new ProviderError(this.name, 'Multiple Paystack accounts need reconciliation', false);
    const account = await this.call<PaystackDva>('/dedicated_account', {
      method: 'POST',
      body: { customer: code, preferred_bank: this.secretKey.startsWith('sk_test_') ? 'test-bank' : 'wema-bank' },
    });
    if (account?.customer?.id !== undefined && account.customer.id !== customer.id) throw new ProviderError(this.name, 'Paystack returned an account for another customer', false);
    return [this.dedicatedDetails(account, currency)];
  }

  /** Nigerian banks (and their Paystack codes) for the bank account linked to a BVN. */
  async banks() {
    const banks: Array<{ code: string; name: string }> = [];
    for (let page = 1; page <= 5; page++) {
      const rows = await this.call<PaystackBank[]>(`/bank?country=nigeria&currency=NGN&perPage=100&page=${page}`);
      const list = Array.isArray(rows) ? rows : [];
      for (const bank of list) {
        if (bank.active !== false && bank.is_deleted !== true && /^[\w-]{2,20}$/.test(String(bank.code)) && bank.name) banks.push({ code: String(bank.code), name: bank.name });
      }
      if (list.length < 100) break;
    }
    return banks.filter((bank, index) => banks.findIndex(other => other.code === bank.code) === index).sort((a, b) => a.name.localeCompare(b.name));
  }

  private dedicatedDetails(account: PaystackDva, currency: string): ReservedAccountDetails {
    if (!account || account.currency !== currency || account.assigned !== true || account.active !== true ||
        !/^\d{8,18}$/.test(account.account_number) || !account.bank?.name || !account.account_name || !Number.isSafeInteger(account.id) || account.id < 1) {
      throw new ProviderError(this.name, 'Paystack has not returned an active dedicated account', false);
    }
    return { bankName: account.bank.name, accountNumber: account.account_number, accountName: account.account_name, providerAccountId: String(account.id) };
  }

  /** The webhook reference is only a locator. Paystack's transaction lookup supplies the amount and the recipient. */
  async verifyDedicatedDeposit(reference: string) {
    const tx = await this.call<PaystackTransaction>(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (tx?.authorization?.channel !== 'dedicated_nuban' && tx?.channel !== 'dedicated_nuban') return null;
    const customerCode = tx.customer?.customer_code;
    if (tx.reference !== reference || tx.domain !== 'live' || !customerCode || !/^CUS_[A-Za-z0-9]+$/.test(customerCode) ||
        !Number.isSafeInteger(tx.id) || tx.id <= 0 || !Number.isSafeInteger(tx.amount) || tx.amount <= 0 ||
        (tx.fees != null && (!Number.isSafeInteger(tx.fees) || tx.fees < 0 || tx.fees > tx.amount))) {
      throw new ProviderError(this.name, 'Paystack returned incomplete dedicated deposit details', false);
    }
    return { result: this.charge(tx), customerCode, accountNumber: tx.authorization?.receiver_bank_account_number };
  }

  async createCheckout(input: CheckoutInput) {
    const data = await this.call<{ authorization_url?: string; reference?: string }>('/transaction/initialize', {
      method: 'POST',
      body: {
        reference: toPaystackReference(input.reference),
        amount: input.amount.toString(),
        currency: input.currency,
        email: input.email,
        callback_url: input.returnUrl,
        metadata: { custom_fields: [{ display_name: 'For', variable_name: 'description', value: input.description }], cancel_action: input.returnUrl },
      },
    });
    if (!data?.authorization_url) throw new ProviderError(this.name, 'no payment link returned', false);
    return { checkoutUrl: data.authorization_url };
  }

  async verify(payment: PaymentRef): Promise<ChargeResult | null> {
    let tx: PaystackTransaction;
    try {
      tx = await this.call<PaystackTransaction>(`/transaction/verify/${encodeURIComponent(toPaystackReference(payment.reference))}`);
    } catch (error) {
      // Paystack answers 400 or 404 while it has no transaction for the reference (the page was never opened). A
      // refused key (401, 403) is not "no transaction": it is reported.
      if (error instanceof ProviderError && error.definite && (error.status === 400 || error.status === 404)) return null;
      throw error;
    }
    return this.charge(tx);
  }

  private charge(tx: PaystackTransaction): ChargeResult {
    const status = String(tx.status ?? '').toLowerCase();
    const failed = notPaid.has(status);
    const gross = BigInt(Math.round(Number(tx.amount ?? 0)));
    const reportedFee = BigInt(Math.round(Number(tx.fees ?? 0)));
    // When "Pass fees to customers" is enabled, Paystack returns the checkout total in `amount` and the amount we
    // initialized in `requested_amount`. Only the latter belongs in the wallet/order. The part of Paystack's fee added
    // above it was paid by the customer, so only any remaining fee is BitoCard's processing expense.
    const requested = Number.isSafeInteger(tx.requested_amount) && Number(tx.requested_amount) > 0 && Number(tx.requested_amount) <= Number(tx.amount)
      ? BigInt(tx.requested_amount!)
      : gross;
    const customerPaidFee = gross > requested ? gross - requested : 0n;
    const merchantFee = reportedFee > customerPaidFee ? reportedFee - customerPaidFee : 0n;
    return {
      status: status === 'success' ? 'succeeded' : failed ? 'failed' : 'pending',
      providerTransactionId: String(tx.id),
      reference: fromPaystackReference(tx.reference),
      amount: requested,
      currency: tx.currency,
      fee: merchantFee,
      failureReason: failed ? (tx.gateway_response ?? `Payment ${status}`) : undefined,
    };
  }

  /** Refunds go against Paystack's transaction ID, which the payment holds once it has settled. */
  async refund(payment: PaymentRef & { refundReference: string }): Promise<RefundResult> {
    if (!payment.providerTransactionId) throw new ProviderError(this.name, 'no transaction to refund', true);
    // Paystack's refunds take no reference of ours, so a retry after a timeout could refund twice: look for a refund of
    // this transaction first (a failed one does not count). If the lookup fails, the error is not definite and the
    // refund is retried later rather than risk sending a second one.
    const existing = await this.existingRefund(payment.providerTransactionId);
    if (existing) return this.refundResult(existing);
    const data = await this.call<PaystackRefund>('/refund', {
      method: 'POST',
      body: {
        transaction: payment.providerTransactionId,
        amount: payment.amount.toString(),
        currency: payment.currency,
        customer_note: 'Refund for an order that could not be fulfilled',
        merchant_note: payment.refundReference,
      },
    });
    return this.refundResult(data);
  }

  /** The transaction's refund that has not failed, if any (`GET /refund?transaction=<id>`). */
  private async existingRefund(transactionId: string) {
    const refunds = await this.call<PaystackRefund[]>(`/refund?transaction=${encodeURIComponent(transactionId)}&perPage=100`);
    const ofTransaction = (refund: PaystackRefund) => String(typeof refund.transaction === 'object' ? refund.transaction?.id : refund.transaction) === transactionId;
    return (Array.isArray(refunds) ? refunds : []).find(refund => ofTransaction(refund) && String(refund.status ?? '').toLowerCase() !== 'failed') ?? null;
  }

  async refundStatus(payment: { providerRefundId: string }): Promise<RefundResult> {
    return this.refundResult(await this.call<PaystackRefund>(`/refund/${encodeURIComponent(payment.providerRefundId)}`));
  }

  /** `processed` has reached the payer; `pending`, `processing` and `needs-attention` (Paystack asks for the payer's bank details) wait. */
  private refundResult(data: PaystackRefund): RefundResult {
    const status = String(data.status ?? '').toLowerCase();
    return {
      status: status === 'processed' ? 'refunded' : status === 'failed' ? 'failed' : 'pending',
      providerRefundId: String(data.id),
      failureReason: status === 'failed' ? 'Refund failed' : undefined,
    };
  }
}
