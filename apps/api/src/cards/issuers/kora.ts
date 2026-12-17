import { createHmac, timingSafeEqual } from 'node:crypto';
import { IssuerError, type IssuerNotice } from './issuer.js';

/**
 * Kora's (Korapay's) merchant API, for card issuing (https://developers.korapay.com/docs/issue-virtual-cards). Every
 * request carries `Authorization: Bearer <secret key>`; the test and live keys (`sk_test_…`, `sk_live_…`) share one
 * address, the key deciding the environment, as with Kora's payments API.
 *
 * Amounts are US dollars in major units (Kora's samples: a 100 load, a 0.005 fee), sent as numbers with at most two
 * decimals and converted to and from cents here.
 */
export const koraDollars = (cents: bigint) => Number(cents) / 100;

/** Kora's amount (a number or a numeric string, in dollars) as US cents, rounded to the nearest cent; null when absent. */
export function koraCents(value: unknown): bigint | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) return null;
  return BigInt(Math.round(Math.abs(number) * 100));
}

/** Kora's test secret keys, which must never be used for live cards. */
export const koraTestKey = (key: string) => /^sk_test_/.test(key.trim());

const timeoutMs = 20_000;

export class KoraClient {
  constructor(
    private readonly secretKey: string,
    private readonly baseUrl: string,
  ) {}

  /** A harmless read for Test connection: the first page of BitoCard's active cards (how many there are). */
  async activeCards(): Promise<number | null> {
    const answer = (await this.request('GET', '/api/v1/cards?status=active')) as Record<string, unknown>;
    const data = (answer.data && typeof answer.data === 'object' ? answer.data : {}) as Record<string, unknown>;
    const paging = (data.paging && typeof data.paging === 'object' ? data.paging : {}) as Record<string, unknown>;
    return typeof paging.total_items === 'number' ? paging.total_items : Array.isArray(data.data) ? data.data.length : null;
  }

  async request(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<unknown> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}${path}`, {
        method,
        headers: { accept: 'application/json', authorization: `Bearer ${this.secretKey}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      throw new IssuerError(`kora: ${error instanceof Error ? error.message : 'request failed'}`, false);
    }
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // Reported below with the status.
    }
    const record = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
    if (!response.ok) {
      const message = String(record.message ?? (text.slice(0, 200) || response.statusText));
      const code = typeof record.error === 'string' ? record.error : typeof record.code === 'string' ? record.code : undefined;
      // A 4xx other than a timeout, conflict or rate limit is a clear refusal; anything else may have happened.
      const definite = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 409 && response.status !== 429;
      throw new IssuerError(`kora: ${response.status} ${message}`, definite, response.status, code);
    }
    // Kora answers `{ status: false, message }` for some refusals with a 200.
    if (record.status === false) throw new IssuerError(`kora: ${String(record.message ?? 'refused')}`, true, response.status);
    return json ?? {};
  }
}

/**
 * Kora signs notifications with `x-korapay-signature`: hex HMAC-SHA256, keyed with the account's secret key, of the
 * JSON of the body's `data` object only (Kora's own samples hash `JSON.stringify(req.body.data)`), so `data` is
 * serialised again here as Kora's Node.js sample does.
 */
export function koraWebhookValid(secretKey: string | undefined, rawBody: Buffer | undefined, signature: string | undefined) {
  if (!secretKey?.trim() || !rawBody || !signature) return false;
  let data: unknown;
  try {
    data = (JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>).data;
  } catch {
    return false;
  }
  if (data === undefined) return false;
  const expected = Buffer.from(createHmac('sha256', secretKey.trim()).update(JSON.stringify(data)).digest('hex'), 'utf8');
  const given = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * What a Kora notification names (`{ event, data }`). Kora gives no event ID, so the movement's or card's own reference
 * stands in with the event's name (one notification per outcome). A card's own events (`issuing.card_creation.*`,
 * activation, suspension, termination, expiry) carry its reference as `reference`; money events as `card_reference`.
 */
export function koraNotice(payload: unknown): IssuerNotice {
  const body = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const data = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
  const text = (...values: unknown[]) => {
    for (const value of values) if ((typeof value === 'string' && value.trim()) || typeof value === 'number') return String(value).trim().slice(0, 200);
    return null;
  };
  const event = text(body.event);
  const cardReference = text(data.card_reference) ?? text(data.reference);
  const movementReference = text(data.card_reference) ? text(data.reference, data.transaction_reference) : null;
  const key = text(data.transaction_reference, data.reference);
  return {
    eventType: event,
    eventId: event && key ? `${event}:${key}`.slice(0, 200) : null,
    issuerCardId: cardReference,
    reference: movementReference,
  };
}
