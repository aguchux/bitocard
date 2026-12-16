import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { IssuerError, type IssuerNotice } from './issuer.js';

/**
 * Bitnob's Business API (https://www.bitnob.dev/api-reference/authentication/authentication). Phase 1 has the parts
 * Request signing, `whoami` and the company balance for Test connection, and webhook signatures; the card issuer
 * adapter is `BitnobCardIssuer` (bitnob.issuer.ts).
 *
 * Every request carries `X-Auth-Client` (the client ID), `X-Auth-Timestamp` (Unix seconds), `X-Auth-Nonce` (16 random
 * bytes, hex) and `X-Auth-Signature`: hex HMAC-SHA256 of `CLIENT_ID:TIMESTAMP:NONCE:BODY` keyed with the client secret,
 * BODY being the exact bytes sent (empty without one). Bitnob allows about 5 minutes of clock difference.
 */
export function bitnobSignature(clientId: string, clientSecret: string, timestamp: string, nonce: string, body: string) {
  return createHmac('sha256', clientSecret).update(`${clientId}:${timestamp}:${nonce}:${body}`).digest('hex');
}

/** Bitnob's amounts are micro-dollars (1 US dollar = 1,000,000), sent as integers and returned as integer strings. */
export const microToCents = (micro: string | number | bigint) => BigInt(micro) / 10_000n;
export const centsToMicro = (cents: bigint) => cents * 10_000n;

const timeoutMs = 20_000;

export class BitnobClient {
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly baseUrl: string,
  ) {}

  /** Which environment the credentials are for (`sandbox` or `production`), and the company. Sends nothing else. */
  async whoami(): Promise<{ environment: string | null; company: string | null }> {
    const data = (await this.request('GET', '/api/whoami')) as Record<string, unknown>;
    const inner = (data.data && typeof data.data === 'object' ? data.data : data) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
    return { environment: text(inner.environment), company: text(inner.company_name) ?? text(inner.name) ?? text((inner.company as Record<string, unknown> | undefined)?.name) };
  }

  /** The company's US dollar balance in cents, when Bitnob lists one. */
  async usdBalance(): Promise<bigint | null> {
    const data = (await this.request('GET', '/api/balances')) as Record<string, unknown>;
    const list = Array.isArray(data.data) ? data.data : Array.isArray((data.data as Record<string, unknown> | undefined)?.balances) ? ((data.data as Record<string, unknown>).balances as unknown[]) : [];
    for (const item of list as Array<Record<string, unknown>>) {
      const currency = String(item.currency ?? item.currency_code ?? '').toUpperCase();
      if (currency !== 'USD' && currency !== 'USDT_FIAT' && currency !== 'USD_FIAT') continue;
      const raw = item.available_balance ?? item.available ?? item.balance;
      if (typeof raw === 'string' || typeof raw === 'number') {
        try {
          return microToCents(raw);
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  async request(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomBytes(16).toString('hex');
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}${path}`, {
        method,
        headers: {
          accept: 'application/json',
          ...(payload ? { 'content-type': 'application/json' } : {}),
          'x-auth-client': this.clientId,
          'x-auth-timestamp': timestamp,
          'x-auth-nonce': nonce,
          'x-auth-signature': bitnobSignature(this.clientId, this.clientSecret, timestamp, nonce, payload),
        },
        body: payload || undefined,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      throw new IssuerError(`bitnob: ${error instanceof Error ? error.message : 'request failed'}`, false);
    }
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // Reported below with the status.
    }
    if (!response.ok) {
      const record = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
      const message = String(record.message ?? record.detail ?? record.title ?? (text.slice(0, 200) || response.statusText));
      const code = typeof record.code === 'string' ? record.code : undefined;
      // A 4xx other than a timeout or rate limit is a clear refusal; anything else may have happened.
      const definite = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 409 && response.status !== 429;
      throw new IssuerError(`bitnob: ${response.status} ${message}`, definite, response.status, code);
    }
    return json ?? {};
  }
}

/** Bitnob signs webhooks with `x-bitnob-signature`: hex HMAC-SHA512 of the raw body with the webhook secret. */
export function bitnobWebhookValid(secret: string | undefined, rawBody: Buffer | undefined, signature: string | undefined) {
  if (!secret || !rawBody || !signature) return false;
  const expected = Buffer.from(createHmac('sha512', secret).update(rawBody).digest('hex'), 'utf8');
  const given = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** What a Bitnob notification names (`{ event, event_id, data }`); camelCase and snake_case both appear. */
export function bitnobNotice(payload: unknown): IssuerNotice {
  const body = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const data = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
  const card = (data.card && typeof data.card === 'object' ? data.card : {}) as Record<string, unknown>;
  const text = (...values: unknown[]) => {
    for (const value of values) if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200);
    return null;
  };
  return {
    eventType: text(body.event),
    eventId: text(body.event_id, body.eventId),
    // Card KYC outcomes (`virtualcard.user.kyc.*`) name a cardholder, not a card: its customer ID is carried here.
    issuerCardId: String(body.event ?? '').startsWith('virtualcard.user.kyc')
      ? text(data.customerId, data.customer_id, data.id)
      : text(data.card_id, data.cardId, card.id, String(body.event ?? '').startsWith('virtualcard.created') ? data.id : null),
    reference: text(data.reference, card.reference),
  };
}
