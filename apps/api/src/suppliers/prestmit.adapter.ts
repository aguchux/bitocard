import { Prisma, type ProductCategory } from '../generated/prisma/client.js';
import { matchBrand, Prestmit, type PrestmitBuyableCard, type PrestmitBuyTrade } from '../gift-card-sales/prestmit.js';
import { ProviderError } from '../payments/provider-error.js';
import type { CatalogueChunk, CatalogueItem, CatalogueScope, Delivery, FulfilmentRequest, FulfilmentResult, SupplierAdapter } from './adapter.js';
import { slug } from './adapter.js';

const Decimal = Prisma.Decimal;

/**
 * Pricing a card is one call each. Past this many cards, every call is spaced `defaultPaceMs` apart (about 60 a
 * minute with the page fetches), well inside Prestmit's 100 a minute, which it shares with anything else BitoCard asks.
 */
const paceAbove = 20;
const defaultPaceMs = 1000;
/** Pages (25 cards each) in one chunk of a sync: about two minutes of paced pricing, saved before the next. */
const defaultPagesPerChunk = 4;
/** Pages between catalogue pages, inside Prestmit's 100 requests a minute. */
const defaultPageGapMs = 600;
/** Quotes refused in a row, with none priced, before a chunk stops and says why. */
const minRefusalsToStop = 5;

export type PrestmitAdapterOptions = { apiKey?: string; apiSecret?: string; accountPin?: string; baseUrl: string; paceMs?: number; rateLimitWaitMs?: number; pagesPerChunk?: number; pageGapMs?: number };

/**
 * Prestmit as a gift card supplier (the buy side of its partner API; https://documentation.prestmit.io/, read
 * 17 November 2026). Its cards are sold from BitoCard's prefunded Prestmit Naira wallet:
 *
 * - **Catalogue** (`fetch-buyable-giftcards`): each card in its region and currency; a card whose least and most price
 *   agree is one fixed value (the brand's fixed cards gathered on one product, each offer `meta.face_value`), else any
 *   whole amount in between (`meta.min_value`, `meta.max_value`). Its own product keys (`gift_cards:US:amazon:usd-card`,
 *   `…:usd-amount`), so it never rewrites another supplier's face values. The cost is what `calculate-payment` charges
 *   in naira for its least price, as a ratio of face value; what an order is actually charged (`totalPaymentAmount`)
 *   is its reported cost, so a drift shows as `cost_mismatch`.
 * - **Orders** (`buy/create`, paying `NAIRA`, our reference as `uniqueIdentifier`): COMPLETED delivers its codes (from
 *   the reply, else `fetch-codes`), PENDING waits, FAILED is a clear failure (Prestmit refunds its wallet). Anything
 *   unclear waits and is checked in the buy history by Prestmit's reference or ours, never bought twice.
 *
 * The account's PIN (`currentAccountPIN`) is sent when set. An account with withdrawal 2FA cannot buy through the
 * API: Prestmit refuses and the order fails clearly. Confirm the address, the hash of multipart requests and the
 * webhook payload against Prestmit's sandbox before switching it on live.
 */
export class PrestmitAdapter implements SupplierAdapter {
  readonly code = 'prestmit';
  readonly syncs: ProductCategory[] = ['gift_cards'];
  private readonly client: Prestmit;
  private report: string | null = null;

  constructor(private readonly options: PrestmitAdapterOptions) {
    this.client = new Prestmit({ apiKey: options.apiKey, apiSecret: options.apiSecret, baseUrl: options.baseUrl, accountPin: options.accountPin, rateLimitWaitMs: options.rateLimitWaitMs });
  }

  configured() {
    return this.client.configured();
  }

  syncReport() {
    return this.report;
  }

  /** Prestmit's whole catalogue (gift cards are worldwide), chunk by chunk. Syncs use `catalogueChunk` instead. */
  async catalogue(scope: CatalogueScope): Promise<CatalogueItem[]> {
    if (scope.category !== 'gift_cards') return [];
    const items: CatalogueItem[] = [];
    const stats: Record<string, number> = {};
    for (let page: number | null = 1; page !== null; ) {
      const chunk: CatalogueChunk = await this.catalogueChunk(scope, page);
      items.push(...chunk.items);
      for (const [key, count] of Object.entries(chunk.stats)) stats[key] = (stats[key] ?? 0) + count;
      page = chunk.next;
    }
    this.report = this.describeSync(stats);
    return gather(items);
  }

  /**
   * `pagesPerChunk` pages from `page`, each card priced (calls paced past `paceAbove` cards). Cards without a region we
   * can read and cards Prestmit cannot price are left out and counted; pre-order cards are sold (the owner's decision,
   * 1 December 2026: an order waits until Prestmit releases the code).
   */
  async catalogueChunk(scope: CatalogueScope, page: number): Promise<CatalogueChunk> {
    if (scope.category !== 'gift_cards') return { items: [], next: null, pages: 0, pagesTotal: 0, stats: {} };
    const cards: PrestmitBuyableCard[] = [];
    let next: number | null = page;
    let pagesTotal: number | null = null;
    let pages = 0;
    while (next !== null && pages < (this.options.pagesPerChunk ?? defaultPagesPerChunk)) {
      if (pages > 0) await new Promise(resolve => setTimeout(resolve, this.options.pageGapMs ?? defaultPageGapMs));
      const result = await this.client.buyablePage(next);
      cards.push(...result.cards);
      pagesTotal = result.lastPage;
      pages += 1;
      next = result.more ? next + 1 : null;
    }
    const usable = cards.filter(card => card.country);
    const pace = usable.length > paceAbove ? (this.options.paceMs ?? defaultPaceMs) : 0;
    const items: CatalogueItem[] = [];
    let unpriced = 0;
    const refusals = new Map<string, number>();
    let firstRefusal: ProviderError | null = null;
    for (const card of usable) {
      if (pace && items.length + unpriced > 0) await new Promise(resolve => setTimeout(resolve, pace));
      const item = await this.price(card).catch(error => {
        // One card Prestmit cannot price is left out, never the whole chunk; why is counted, so the summary says.
        if (error instanceof ProviderError && !error.definite) throw error;
        const reason = (error as Error).message.replace(/^prestmit:\s*/, '').slice(0, 120);
        refusals.set(reason, (refusals.get(reason) ?? 0) + 1);
        if (!firstRefusal && error instanceof ProviderError) firstRefusal = error;
        return null;
      });
      if (item) items.push(item);
      else unpriced += 1;
      // Every quote so far refused (wrong signature, a closed account…): stop with Prestmit's own words, not 186 silent pages.
      if (!items.length && firstRefusal && [...refusals.values()].reduce((sum, count) => sum + count, 0) >= minRefusalsToStop) {
        throw new ProviderError(this.code, `every price quote was refused: ${(firstRefusal as ProviderError).message}`, true);
      }
    }
    const stats: Record<string, number> = { listed: cards.length, priced: items.length, pre_order: cards.filter(card => card.preOrder).length, unpriced };
    for (const [reason, count] of refusals) stats[`refused:${reason}`] = count;
    for (const card of cards) if (!card.country) stats[`region:${card.regionLabel || '(none)'}`] = (stats[`region:${card.regionLabel || '(none)'}`] ?? 0) + 1;
    for (const card of cards) if (card.countryFrom && card.countryFrom !== 'region') stats[`country_from:${card.countryFrom}`] = (stats[`country_from:${card.countryFrom}`] ?? 0) + 1;
    // What Prestmit sends on a card without a region (once), in case its region is under another name.
    const bare = cards.find(card => card.countryFrom !== 'region');
    if (bare) stats[`fields:${bare.fields.join(',').slice(0, 200)}`] = 1;
    return { items: gather(items), next, pages, pagesTotal, stats };
  }

  describeSync(stats: Record<string, number>) {
    const regions = Object.keys(stats).filter(key => key.startsWith('region:'));
    const unread = regions.reduce((sum, key) => sum + stats[key], 0);
    const labels = regions.map(key => key.slice('region:'.length)).slice(0, 8);
    const refused = Object.keys(stats).filter(key => key.startsWith('refused:')).sort((a, b) => stats[b] - stats[a]).slice(0, 3);
    const fromTitle = stats['country_from:title'] ?? 0;
    const fromCurrency = stats['country_from:currency'] ?? 0;
    const fields = Object.keys(stats).find(key => key.startsWith('fields:'))?.slice('fields:'.length);
    const guessed = fromTitle + fromCurrency ? ` No region given for ${fromTitle + fromCurrency}: country read from the title (${fromTitle}) or the currency (${fromCurrency})${fields ? `; fields sent: ${fields}` : ''}.` : '';
    const why = refused.map(key => `${key.slice('refused:'.length)} (${stats[key]})`).join('; ');
    return (
      `Prestmit lists ${stats.listed ?? 0} gift cards: ${stats.priced ?? 0} priced (${stats.pre_order ?? 0} on pre-order), ` +
      `${unread} without a region we can read${unread ? ` (regions given: ${labels.join(', ')})` : ''}, ${stats.unpriced ?? 0} it could not price${why ? ` (Prestmit said: ${why})` : ''}.${guessed}`
    );
  }

  private async price(card: PrestmitBuyableCard): Promise<CatalogueItem | null> {
    const least = Math.ceil(card.minPrice);
    const most = Math.floor(card.maxPrice);
    if (least > most) return null;
    const cost = await this.client.buyCost(card.sku, least, 1);
    if (!cost.available || cost.naira === null) return null;
    const fixed = least === most;
    const brand = matchBrand(card.category, card.title) ?? slug(card.category || card.title);
    const currency = card.currency.toLowerCase();
    const face = BigInt(least) * 100n;
    return {
      sku: card.sku,
      productKey: `gift_cards:${card.country}:${brand}:${currency}-${fixed ? 'card' : 'amount'}`,
      category: 'gift_cards',
      country: card.country!,
      brand,
      name: card.title,
      faceCurrency: card.currency,
      denominationType: fixed ? 'fixed' : 'range',
      fixedValues: fixed ? [face] : [],
      minValue: fixed ? undefined : face,
      maxValue: fixed ? undefined : BigInt(most) * 100n,
      recipientType: 'none',
      description: card.description ?? undefined,
      logoUrl: card.imageUrl ?? undefined,
      costCurrency: 'NGN',
      costRatio: new Decimal(cost.naira).div(least).toDecimalPlaces(10, Decimal.ROUND_UP).toString(),
      costFee: 0n,
      meta: { sku: card.sku, whole_units: true, ...(card.preOrder ? { pre_order: true } : {}), ...(fixed ? { face_value: face.toString() } : { min_value: face.toString(), max_value: (BigInt(most) * 100n).toString() }) },
    };
  }

  async placeOrder(request: FulfilmentRequest): Promise<FulfilmentResult> {
    if (request.faceValue % 100n !== 0n) throw new ProviderError(this.code, 'Prestmit sells whole amounts only', true);
    const sku = String(request.meta.sku ?? request.sku);
    const trade = await this.client.buy({ sku, price: Number(request.faceValue / 100n), quantity: request.quantity, uniqueIdentifier: request.reference });
    return this.outcome(trade, request.quantity);
  }

  async orderStatus(request: FulfilmentRequest, supplierTransactionId?: string): Promise<FulfilmentResult> {
    const trade = await this.client.findBuy({ reference: supplierTransactionId, uniqueIdentifier: request.reference });
    // Not in the history (yet): it waits. Never bought again while it might still be there.
    if (!trade) return { status: 'pending', supplierTransactionId, detail: 'not found in Prestmit’s buy history yet' };
    return this.outcome(trade, request.quantity);
  }

  private async outcome(trade: PrestmitBuyTrade, quantity: number): Promise<FulfilmentResult> {
    const base = {
      supplierTransactionId: trade.reference || undefined,
      ...(trade.paidNaira !== null ? { reportedCost: { amountMinor: BigInt(Math.round(trade.paidNaira * 100)), currency: 'NGN' } } : {}),
    };
    if (trade.status === 'FAILED' || trade.status === 'REJECTED') return { status: 'failed', ...base, detail: `Prestmit: ${trade.status}` };
    if (trade.status !== 'COMPLETED' && trade.status !== 'APPROVED') return { status: 'pending', ...base, detail: `Prestmit: ${trade.status}` };
    let cards = trade.cards;
    if (cards.length < quantity && trade.reference) {
      cards = await this.client.buyCodes(trade.reference).catch(() => cards);
    }
    // Paid for but its codes not out yet: it waits for them.
    if (cards.length < quantity) return { status: 'pending', ...base, detail: `Prestmit: completed, ${cards.length} of ${quantity} codes so far` };
    const deliveries: Delivery[] = cards.slice(0, quantity).map(card => ({
      kind: 'gift_card',
      code: card.cardNumber || card.claimUrl || '',
      ...(card.pinCode ? { pin: card.pinCode } : {}),
      details: { ...(card.claimUrl ? { claim_url: card.claimUrl } : {}), ...(card.expireDate ? { expires: card.expireDate } : {}) },
    }));
    return { status: 'completed', ...base, deliveries };
  }
}

/** A brand's fixed cards (one value each) gathered on one product, as Zendit's are. */
function gather(items: CatalogueItem[]) {
  const values = new Map<string, Set<bigint>>();
  for (const item of items) if (item.denominationType === 'fixed') for (const value of item.fixedValues) values.set(item.productKey, (values.get(item.productKey) ?? new Set()).add(value));
  return items.map(item => (item.denominationType === 'fixed' ? { ...item, fixedValues: [...(values.get(item.productKey) ?? [])].sort((a, b) => (a < b ? -1 : 1)) } : item));
}
