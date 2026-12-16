import { createHmac, timingSafeEqual } from 'node:crypto';
import { ProviderError, providerRequest } from '../payments/provider-error.js';
import type { TransferResult } from '../payments/providers.js';

/**
 * The reward currencies Tremendous takes (`reward.value.currency_code`), so a payout in any other currency is never
 * sent. The recipient's chosen product converts from it (a Visa card in US dollars, a gift card in its own currency).
 */
export const tremendousCurrencies = new Set(
  (
    'USD CAD EUR AED AFN ALL AMD ARS AUD AZN BAM BDT BHD BIF BND BOB BRL BWP BYN BZD CDF CHF CLP CNY COP CRC CVE CZK DJF DKK DOP DZD ' +
    'EGP ERN ETB GBP GEL GHS GNF GTQ HKD HNL HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KHR KRW KWD KZT LBP LKR MAD MDL MGA MKD MMK ' +
    'MOP MUR MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SDG SEK SGD SOS SYP THB TND TOP ' +
    'TRY TTD TWD TZS UAH UGX UYU UZS VEF VND XAF XOF YER ZAR'
  ).split(' '),
);

/** Where a payout is sent: the person's own confirmed email, and the name the reward is addressed to. */
export type TremendousRecipient = { email: string; name: string };

/** Withdrawals as a Tremendous reward: live through BitoCard's Tremendous account, simulated in the sandbox. */
export interface TremendousPayouts {
  readonly name: string;
  send(input: { reference: string; recipient: TremendousRecipient; amount: bigint; currency: string }): Promise<TransferResult>;
  status(reference: string, currency?: string): Promise<TransferResult>;
  /** A reward's delivery as Tremendous has it now. */
  reward(id: string): Promise<TremendousReward>;
  /** Sends the reward's email again: Tremendous allows it only after its delivery failed. */
  resend(id: string): Promise<void>;
  /** Cancels a reward whose delivery failed, before it is redeemed; the money goes back to BitoCard's balance. */
  cancel(id: string): Promise<void>;
  /** BitoCard's Tremendous balance (null in the sandbox). */
  balance(): Promise<TremendousBalance | null>;
}

/** Delivery states Tremendous reports for a reward, and ours once BitoCard cancelled it. */
export const tremendousDeliveryStatuses = ['SCHEDULED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELED'] as const;

export type TremendousReward = { id: string; deliveryStatus: string | null; expiresAt: string | null };
export type TremendousBalance = { available: number; pending: number | null; currency: string };

type RewardRow = { id?: string; expires_at?: string | null; delivery?: { status?: string } };

type Order = {
  id?: string;
  external_id?: string | null;
  status?: string;
  payment?: { fees?: number; currency_code?: string };
  rewards?: RewardRow[];
};

/** An order's status as a payout's: executed is paid (the reward is the recipient's), failed and cancelled returned. */
export function tremendousOutcome(status: string | undefined): TransferResult['status'] {
  if (status === 'EXECUTED') return 'paid';
  if (status === 'FAILED' || status === 'CANCELED') return 'failed';
  // OPEN, PENDING APPROVAL, PENDING INTERNAL PAYMENT APPROVAL, PENDING SETTLEMENT: not settled yet.
  return 'pending';
}

/** Tremendous's fee on the order in the payout's minor units, only when it is in the payout's own currency. */
const feeOf = (order: Order, currency: string) =>
  order.payment?.currency_code === currency && typeof order.payment.fees === 'number' && order.payment.fees > 0 ? BigInt(Math.round(order.payment.fees * 100)) : 0n;

/** The recipient's choice: a campaign (its products and look), else a list of product IDs. */
export type TremendousChoice = { campaignId?: string; products?: string[] };

/** Product IDs from the setting: separated by commas, spaces or new lines. */
export function tremendousProducts(value: string | undefined) {
  return (value ?? '')
    .split(/[\s,;]+/)
    .map(item => item.trim().toUpperCase())
    .filter(item => /^[A-Z0-9]{4,20}$/.test(item));
}

/**
 * Payouts as Tremendous rewards from BitoCard's prefunded Tremendous balance, emailed to the person's own address, who
 * then chooses what to take (a Visa card, a gift card, or another product the campaign offers). Our reference is the
 * order's `external_id`, which makes the order idempotent and lets it be read back by it, so a repeat never pays twice
 * and an unclear answer is settled by asking again.
 */
export class TremendousClient implements TremendousPayouts {
  readonly name = 'tremendous';

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly choice: TremendousChoice,
  ) {}

  private call<T>(path: string, init: { method?: string; body?: unknown } = {}) {
    const key = this.apiKey.trim().replace(/^bearer\s+/i, '');
    return providerRequest<T>(this.name, `${this.baseUrl.replace(/\/+$/, '')}${path}`, { ...init, headers: { authorization: `Bearer ${key}` } });
  }

  /** Test connection: the balance funding source, which must be active and allowed for API orders. */
  async check() {
    const res = await this.call<{ funding_sources?: Array<{ method?: string; status?: string; usage_permissions?: string[]; meta?: { available_cents?: number } }> }>('/funding_sources');
    const balance = res.funding_sources?.find(item => item.method === 'balance');
    if (!balance) throw new ProviderError(this.name, 'the account has no balance funding source', true);
    if (balance.status && balance.status !== 'active') throw new ProviderError(this.name, `the balance funding source is ${balance.status}`, true);
    if (balance.usage_permissions && !balance.usage_permissions.includes('api_orders')) throw new ProviderError(this.name, 'the balance funding source cannot pay API orders', true);
    return { availableCents: balance.meta?.available_cents ?? null };
  }

  async send(input: { reference: string; recipient: TremendousRecipient; amount: bigint; currency: string }): Promise<TransferResult> {
    if (!tremendousCurrencies.has(input.currency)) throw new ProviderError(this.name, `${input.currency} is not a Tremendous reward currency`, true);
    if (!this.choice.campaignId && !this.choice.products?.length) throw new ProviderError(this.name, 'no campaign or products are set for payouts', true);
    try {
      const res = await this.call<{ order?: Order }>('/orders', {
        method: 'POST',
        body: {
          external_id: input.reference,
          payment: { funding_source_id: 'BALANCE' },
          reward: {
            value: { denomination: Number(input.amount) / 100, currency_code: input.currency },
            recipient: { name: input.recipient.name, email: input.recipient.email },
            delivery: { method: 'EMAIL' },
            ...(this.choice.products?.length ? { products: this.choice.products } : {}),
            ...(this.choice.campaignId ? { campaign_id: this.choice.campaignId } : {}),
          },
        },
      });
      return this.result(res.order ?? {}, input.reference, input.currency);
    } catch (error) {
      // 409: an order with our reference exists with other details (an earlier attempt); never send another.
      if (error instanceof ProviderError && error.definite && error.status !== 409) throw error;
      return this.status(input.reference, input.currency).catch(() => ({ status: 'pending' as const, providerTransferId: input.reference, fee: 0n, reference: input.reference }));
    }
  }

  async status(reference: string, currency?: string): Promise<TransferResult> {
    try {
      const res = await this.call<{ order?: Order }>(`/orders/${encodeURIComponent(reference)}`);
      return this.result(res.order ?? {}, reference, currency);
    } catch (error) {
      // Not found is not failed: the order may still be made.
      if (error instanceof ProviderError && error.status === 404) return { status: 'pending', providerTransferId: reference, fee: 0n, reference };
      throw error;
    }
  }

  async reward(id: string): Promise<TremendousReward> {
    const res = await this.call<{ reward?: RewardRow }>(`/rewards/${encodeURIComponent(id)}`);
    return { id: res.reward?.id ?? id, deliveryStatus: res.reward?.delivery?.status ?? null, expiresAt: res.reward?.expires_at ?? null };
  }

  async resend(id: string) {
    await this.call(`/rewards/${encodeURIComponent(id)}/resend`, { method: 'POST', body: {} });
  }

  async cancel(id: string) {
    await this.call(`/rewards/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} });
  }

  /** The balance funding source, read fresh (the list's figure is cached by Tremendous). */
  async balance(): Promise<TremendousBalance> {
    type Source = { method?: string; meta?: { available_amount?: number; pending_amount?: number; currency_code?: string; available_cents?: number } };
    const of = (source: Source | undefined): TremendousBalance => {
      if (!source) throw new ProviderError(this.name, 'the account has no balance funding source', true);
      const meta = source.meta ?? {};
      const available = typeof meta.available_amount === 'number' ? meta.available_amount : (meta.available_cents ?? 0) / 100;
      return { available, pending: typeof meta.pending_amount === 'number' ? meta.pending_amount : null, currency: meta.currency_code ?? 'USD' };
    };
    try {
      return of((await this.call<{ funding_source?: Source }>('/funding_sources/BALANCE')).funding_source);
    } catch (error) {
      if (!(error instanceof ProviderError) || error.status !== 404) throw error;
      const res = await this.call<{ funding_sources?: Source[] }>('/funding_sources');
      return of(res.funding_sources?.find(item => item.method === 'balance'));
    }
  }

  private result(order: Order, reference: string, currency?: string): TransferResult {
    const status = tremendousOutcome(order.status);
    const reward = order.rewards?.[0];
    return {
      status,
      providerTransferId: order.id || reference,
      fee: status === 'paid' && currency ? feeOf(order, currency) : 0n,
      reference,
      ...(reward?.id ? { rewardId: reward.id, deliveryStatus: reward.delivery?.status ?? undefined } : {}),
      ...(status === 'failed' ? { failureReason: order.status === 'CANCELED' ? 'Tremendous cancelled the payout.' : 'Tremendous could not process the payout.' } : {}),
    };
  }
}

/** The sandbox: any address; the outcome is set with the payout's simulate endpoint. */
export class SandboxTremendous implements TremendousPayouts {
  readonly name = 'sandbox';
  /** Sandbox rewards' delivery: delivered unless a test or simulate says it failed. */
  readonly deliveries = new Map<string, string>();

  async send(input: { reference: string }): Promise<TransferResult> {
    return { status: 'pending', providerTransferId: `sandbox_${input.reference}`, fee: 0n };
  }

  async status(reference: string): Promise<TransferResult> {
    return { status: 'pending', providerTransferId: `sandbox_${reference}`, fee: 0n, reference };
  }

  async reward(id: string): Promise<TremendousReward> {
    return { id, deliveryStatus: this.deliveries.get(id) ?? 'SUCCEEDED', expiresAt: null };
  }

  async resend(id: string) {
    if (this.deliveries.get(id) !== 'FAILED') throw new ProviderError(this.name, 'Only rewards with a delivery failure can be resent', true, 422);
    this.deliveries.set(id, 'SUCCEEDED');
  }

  async cancel(id: string) {
    if (this.deliveries.get(id) !== 'FAILED') throw new ProviderError(this.name, 'Only rewards with a delivery failure can be canceled', true, 422);
    this.deliveries.set(id, 'CANCELED');
  }

  async balance() {
    return null;
  }
}

/**
 * Whether a webhook came from Tremendous: `Tremendous-Webhook-Signature: sha256=<hex HMAC-SHA256 of the raw body>`
 * keyed with the webhook's private key. The body is never trusted beyond naming what to read back.
 */
export function tremendousSignatureValid(privateKey: string | undefined, header: string | undefined, rawBody: Buffer | undefined) {
  if (!privateKey || !header || !rawBody) return false;
  const [algorithm, signature] = header.trim().split('=', 2);
  if (algorithm !== 'sha256' || !signature || !/^[0-9a-f]+$/i.test(signature)) return false;
  const expected = createHmac('sha256', privateKey).update(rawBody).digest();
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Masks an address for lists and notices: `a•••@gmail.com`. */
export function maskEmail(email: string) {
  const [local, domain] = email.split('@');
  if (!domain) return '•••';
  return `${local.slice(0, 1)}•••@${domain}`;
}
