import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma, type GiftCardCategory, type GiftCardRedemptionChannel, type Product, type ProductCategory, type Supplier, type SupplierMarket, type SupplierStatus, type SupplierSyncRun } from '../generated/prisma/client.js';
import { PricingService, worldwideCategories } from '../catalogue/pricing.service.js';
import { giftCardFacets, inferGiftCardClassification } from '../catalogue/gift-card-taxonomy.js';
import type { CatalogueItem, CatalogueScope, SupplierAdapter } from './adapter.js';
import { stockSupplier } from './stock.adapter.js';
import { StorefrontService } from '../storefront/storefront.service.js';
import { giftCardProductCountries } from '../catalogue/product-countries.js';
import { SupplierAdapters } from './supplier-adapters.js';

const notFound = (what: string) => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', `No such ${what}.`);

/** Rows per batch when saving a catalogue: well under Postgres's parameter limit, few round trips. */
/** How long the admin's Sync waits for the result before letting it carry on in the background. */
const syncAnswerWithinMs = 25_000;
/** A worker holds a chunked sync this long while it fetches and saves one chunk; past it, another may take over. */
const chunkLeaseMs = 5 * 60 * 1000;
/** Chunks failing in a row before a chunked sync gives up (each is tried again by the next job run). */
const maxChunkFailures = 5;
/** How long one `supplier-sync` job run keeps taking chunks before returning (the next run carries on). */
const jobBudgetMs = 4 * 60 * 1000;
const batchSize = 500;
/** A product an enabled supplier offers now. */
const liveSupplied: Prisma.ProductWhereInput = { supplierProducts: { some: { available: true, supplier: { enabled: true } } } };
/** The latest chunked sync, shown with the supplier. */
const latestRun = { orderBy: { startedAt: 'desc' as const }, take: 1 };

export function chunks<T>(list: T[], size: number) {
  const out: T[][] = [];
  for (let at = 0; at < list.length; at += size) out.push(list.slice(at, at + size));
  return out;
}

/**
 * Runs writes a few at a time, outside a transaction. Each is a whole-row update that a later sync repeats, so a
 * partial run is harmless; one transaction over hundreds of round trips outran Prisma's 5-second limit on Neon.
 */
export async function inGroups(tasks: Array<() => Promise<unknown>>, size = 20) {
  for (const group of chunks(tasks, size)) await Promise.all(group.map(task => task()));
}

/** JSON with sorted keys, so a stored value (Postgres reorders jsonb keys) compares equal to the same value. */
const stableJson = (value: unknown): string =>
  value === null || typeof value !== 'object'
    ? JSON.stringify(value ?? null)
    : Array.isArray(value)
      ? `[${value.map(stableJson).join(',')}]`
      : `{${Object.keys(value)
          .sort()
          .map(key => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
          .join(',')}}`;

/** A product's details from a catalogue item. */
export function productData(item: CatalogueItem) {
  return {
    category: item.category,
    country: item.country,
    brand: item.brand,
    name: item.name,
    faceCurrency: item.faceCurrency,
    denominationType: item.denominationType,
    fixedValues: item.fixedValues,
    minValueMinor: item.minValue ?? null,
    maxValueMinor: item.maxValue ?? null,
    recipientType: item.recipientType,
    description: item.description ?? null,
    redeemInstructions: item.redeemInstructions ?? null,
    logoUrl: item.logoUrl ?? null,
  };
}

function productChanged(product: Product, data: ReturnType<typeof productData>) {
  return (
    product.category !== data.category ||
    product.country !== data.country ||
    product.brand !== data.brand ||
    product.name !== data.name ||
    product.faceCurrency !== data.faceCurrency ||
    product.denominationType !== data.denominationType ||
    product.fixedValues.join(',') !== data.fixedValues.join(',') ||
    product.minValueMinor !== data.minValueMinor ||
    product.maxValueMinor !== data.maxValueMinor ||
    product.recipientType !== data.recipientType ||
    product.description !== data.description ||
    product.redeemInstructions !== data.redeemInstructions ||
    product.logoUrl !== data.logoUrl
  );
}

/** An offer's cost and details from a catalogue item (BitoCard's supplier offers and resellers' own offers alike). */
export function offerData(item: CatalogueItem, productId: string) {
  return {
    productId,
    costCurrency: item.costCurrency,
    costRatio: new Prisma.Decimal(item.costRatio),
    costFeeMinor: item.costFee,
    meta: (item.meta ?? undefined) as Prisma.InputJsonValue | undefined,
  };
}

/** Whether a stored offer differs from a freshly fetched one. */
export function offerChanged(
  old: { productId: string; costCurrency: string; costRatio: Prisma.Decimal; costFeeMinor: bigint; meta: Prisma.JsonValue | null },
  offer: ReturnType<typeof offerData>,
) {
  return (
    old.productId !== offer.productId ||
    old.costCurrency !== offer.costCurrency ||
    !old.costRatio.equals(offer.costRatio) ||
    old.costFeeMinor !== offer.costFeeMinor ||
    (offer.meta !== undefined && stableJson(old.meta) !== stableJson(offer.meta))
  );
}

/** The admin's product filters (Catalog > Products). */
export type ProductFilter = { category?: ProductCategory; country?: string; gift_category?: GiftCardCategory; redeemable?: GiftCardRedemptionChannel; rating_min?: number; q?: string; supplier?: string; listed?: boolean; supplied?: boolean };

export type SupplierUpdate = Partial<{
  enabled: boolean;
  status: SupplierStatus;
  billing_model: string | null;
  funding_currency: string | null;
  min_first_deposit_minor: number | null;
  min_top_up_minor: number | null;
  fees: string | null;
  refunds: string | null;
  resale_approved: boolean;
  requires_ip_allowlist: boolean | null;
  notes: string | null;
  logo_url: string | null;
  customer_verification: boolean;
}>;

/** Admin view of a supplier. Never returned by reseller endpoints. */
export function presentSupplier(supplier: Supplier & { markets?: SupplierMarket[]; syncRuns?: SupplierSyncRun[] }, adapter: Pick<SupplierAdapter, 'configured' | 'describeSync'>, sandbox = false) {
  const run = supplier.syncRuns?.[0];
  const configured = adapter.configured();
  return {
    object: 'supplier' as const,
    code: supplier.code,
    name: supplier.name,
    logo_url: supplier.logoUrl,
    categories: supplier.categories,
    coverage: supplier.coverage,
    status: supplier.status,
    enabled: supplier.enabled,
    configured,
    /** BitoCard's account is switched to the supplier's sandbox: tested only, never synced or used live. */
    sandbox,
    funding: {
      billing_model: supplier.billingModel,
      currency: supplier.fundingCurrency,
      min_first_deposit_minor: supplier.minFirstDepositMinor === null ? null : Number(supplier.minFirstDepositMinor),
      min_top_up_minor: supplier.minTopUpMinor === null ? null : Number(supplier.minTopUpMinor),
      fees: supplier.fees,
      refunds: supplier.refunds,
      resale_approved: supplier.resaleApproved,
    },
    requires_ip_allowlist: supplier.requiresIpAllowlist,
    notes: supplier.notes,
    /** bitocard.com customers buying its products are asked for the identity check where the market requires it. */
    customer_verification: supplier.customerVerification,
    markets: supplier.markets?.map(m => ({ country: m.countryCode, category: m.category, enabled: m.enabled })),
    last_synced_at: supplier.lastSyncedAt?.toISOString() ?? null,
    last_sync_error: supplier.lastSyncError,
    /** The latest chunked sync (Prestmit's): how far it got. Null for suppliers synced in one go. */
    sync_run: run ? presentSyncRun(run, adapter) : null,
  };
}

function presentSyncRun(run: SupplierSyncRun, adapter?: Pick<SupplierAdapter, 'describeSync'>) {
  const stats = run.stats as Record<string, number>;
  return {
    /** What the chunks found so far, in words (cards listed, priced, left out and why). */
    summary: adapter?.describeSync && Object.keys(stats).length ? adapter.describeSync(stats) : null,
    status: run.status as 'running' | 'done' | 'failed',
    pages_done: run.pagesDone,
    pages_total: run.pagesTotal,
    offers_saved: run.offersSaved,
    products_created: run.productsCreated,
    offers_withdrawn: run.offersWithdrawn,
    error: run.lastError,
    started_at: run.startedAt.toISOString(),
    updated_at: run.updatedAt.toISOString(),
    finished_at: run.finishedAt?.toISOString() ?? null,
  };
}

/** The supplier registry, where each supplier is used, and catalogue syncing. Admin only. */
@Injectable()
export class SuppliersService {
  private readonly logger = new Logger('Suppliers');
  /** Syncs running now, by supplier, so a second Sync joins the first. */
  private readonly running = new Map<string, Promise<Awaited<ReturnType<SuppliersService["sync"]>>>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapters: SupplierAdapters,
    private readonly audit: AuditService,
    private readonly storefront: StorefrontService,
    private readonly modules: ModuleRef,
  ) {}

  /** Pricing is in the catalogue module, which itself uses suppliers: looked up when needed. */
  private get pricing() {
    return this.modules.get(PricingService, { strict: false });
  }

  /** Discount products leaving resellers no discount in some market, which cannot be listed (see `resellerShareProblems`). */
  private async shareProblems(where: Prisma.ProductWhereInput) {
    const products = await this.prisma.product.findMany({ where, include: { supplierProducts: { where: { available: true }, include: { supplier: true } } } });
    return this.pricing.resellerShareProblems(products);
  }

  async list() {
    // BitoCard's own stock is managed under Catalog > Stock, not as an outside supplier.
    const suppliers = await this.prisma.supplier.findMany({ where: { code: { not: stockSupplier } }, include: { markets: true, syncRuns: latestRun }, orderBy: { code: 'asc' } });
    return { object: 'list' as const, data: suppliers.map(s => presentSupplier(s, this.adapters.get(s.code), this.adapters.sandbox(s.code))) };
  }

  async get(code: string) {
    const supplier = await this.prisma.supplier.findUnique({ where: { code }, include: { markets: true, syncRuns: latestRun } });
    if (!supplier) throw notFound('supplier');
    return presentSupplier(supplier, this.adapters.get(code), this.adapters.sandbox(code));
  }

  async update(actorId: string | null, code: string, input: SupplierUpdate) {
    const before = await this.prisma.supplier.findUnique({ where: { code } });
    if (!before) throw notFound('supplier');
    const big = (value: number | null | undefined) => (value === undefined ? undefined : value === null ? null : BigInt(value));
    const after = await this.prisma.supplier.update({
      where: { code },
      data: {
        enabled: input.enabled,
        status: input.status,
        billingModel: input.billing_model,
        fundingCurrency: input.funding_currency?.toUpperCase() ?? input.funding_currency,
        minFirstDepositMinor: big(input.min_first_deposit_minor),
        minTopUpMinor: big(input.min_top_up_minor),
        fees: input.fees,
        refunds: input.refunds,
        resaleApproved: input.resale_approved,
        requiresIpAllowlist: input.requires_ip_allowlist,
        notes: input.notes,
        logoUrl: input.logo_url,
        customerVerification: input.customer_verification,
      },
    });
    await this.audit.record({ actorId, action: 'supplier.updated', targetType: 'supplier', targetId: code, before, after });
    return this.get(code);
  }

  /** Switches a supplier on or off for a category in a market. */
  async setMarket(actorId: string | null, code: string, countryCode: string, category: ProductCategory, enabled: boolean) {
    const supplier = await this.prisma.supplier.findUnique({ where: { code } });
    if (!supplier) throw notFound('supplier');
    if (!supplier.categories.includes(category)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', `${supplier.name} does not supply ${category}.`, 'category');
    }
    if (!(await this.prisma.country.findUnique({ where: { code: countryCode } }))) throw notFound('country');
    const key = { supplierCode_countryCode_category: { supplierCode: code, countryCode, category } };
    const before = await this.prisma.supplierMarket.findUnique({ where: key });
    const after = await this.prisma.supplierMarket.upsert({ where: key, create: { supplierCode: code, countryCode, category, enabled }, update: { enabled } });
    await this.audit.record({ actorId, action: 'supplier.market_updated', targetType: 'supplier', targetId: code, before, after });
    return this.get(code);
  }

  /** What to sync for a supplier: each enabled market, with worldwide categories (gift cards, software) fetched once. */
  private async scopes(code: string): Promise<CatalogueScope[]> {
    const adapter = this.adapters.get(code);
    const markets = await this.prisma.supplierMarket.findMany({ where: { supplierCode: code, enabled: true } });
    const scopes = new Map<string, CatalogueScope>();
    for (const market of markets) {
      if (!adapter.syncs.includes(market.category)) continue;
      const country = worldwideCategories.has(market.category) ? null : market.countryCode;
      scopes.set(`${market.category}:${country}`, { category: market.category, country });
    }
    return [...scopes.values()];
  }

  /**
   * Fetches the supplier catalogue for its enabled markets and maps it onto BitoCard products. Offers the
   * supplier no longer lists become unavailable. Admin settings (product switches, agreed discounts) are kept.
   */
  /** The supplier, its adapter and what to fetch, or why it cannot be synced. */
  private async syncable(code: string) {
    const supplier = await this.prisma.supplier.findUnique({ where: { code } });
    if (!supplier) throw notFound('supplier');
    if (code === stockSupplier) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'supplier_not_synced', 'BitoCard stock is not synced: add products and codes under Catalog > Stock.');
    }
    if (this.adapters.sandbox(code)) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'conflict_error',
        'supplier_in_sandbox',
        `${supplier.name} is switched to its sandbox, which is only for testing credentials (Settings > Integrations > Test connection). Switch Sandbox off to sync and sell it.`,
      );
    }
    const adapter = this.adapters.get(code);
    if (!adapter.configured()) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'supplier_not_configured', `${supplier.name} has no API credentials configured.`);
    }
    const scopes = await this.scopes(code);
    if (scopes.length === 0) {
      // Nothing to fetch: say so rather than report an empty success.
      throw new ApiError(
        HttpStatus.CONFLICT,
        'conflict_error',
        'supplier_no_markets',
        `Switch on at least one market for ${supplier.name} first (a country and one of its categories). The catalogue is fetched only for switched-on markets; worldwide categories need just one country.`,
      );
    }
    return { supplier, adapter, scopes };
  }

  /**
   * Fetches the supplier catalogue for its enabled markets and maps it onto BitoCard products. Offers the
   * supplier no longer lists become unavailable. Admin settings (product switches, agreed discounts) are kept.
   * A supplier whose catalogue comes in chunks (Prestmit) is synced chunk by chunk to the end, each chunk saved.
   */
  async sync(code: string) {
    const { adapter, scopes } = await this.syncable(code);
    if (adapter.catalogueChunk) {
      const run = await this.startRun(code);
      await this.drive(run.id);
      return this.runResult(run.id);
    }
    const seen = new Set<string>();
    let created = 0;
    let updated = 0;
    try {
      const items: CatalogueItem[] = [];
      for (const scope of scopes) {
        for (const item of await adapter.catalogue(scope)) {
          if (seen.has(item.sku)) continue;
          seen.add(item.sku);
          items.push(item);
        }
      }
      let createdKeys: Set<string>;
      ({ created, updated, createdKeys } = await this.saveOffers(code, items));
      if (adapter.listsNewProducts && createdKeys.size) {
        await this.prisma.product.updateMany({ where: { key: { in: [...createdKeys] }, listed: false }, data: { listed: true, listedAt: new Date() } });
      }
    } catch (error) {
      const message = (error as Error).message.slice(0, 500);
      await this.prisma.supplier.update({ where: { code }, data: { lastSyncError: message } });
      this.logger.error({ err: error, supplier: code }, 'Catalogue sync failed');
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'supplier_sync_failed', 'The supplier catalogue could not be fetched. Details are on the supplier record.');
    }
    const removed = await this.prisma.supplierProduct.updateMany({ where: { supplierCode: code, available: true, sku: { notIn: [...seen] } }, data: { available: false } });
    await this.prisma.supplier.update({ where: { code }, data: { lastSyncedAt: new Date(), lastSyncError: null } });
    // When nothing came back, say why (the adapter's report: what the supplier returned and what was left out).
    const note = created + updated === 0 ? (adapter.syncReport?.() ?? 'The supplier returned no products for the switched-on markets.') : null;
    return { object: 'supplier_sync' as const, supplier: code, products_created: created, offers_updated: updated, offers_withdrawn: removed.count, note };
  }

  /**
   * The admin's Sync: answers with the result when the sync finishes within `syncAnswerWithinMs`, else carries on after
   * the reply (a long catalogue, such as Prestmit's, priced card by card, would outlast the proxy's time limit and look
   * like a lost connection) and says so; the supplier's last sync time or error shows how it ended. A second Sync while
   * one runs joins it rather than starting another.
   */
  async syncFromAdmin(code: string) {
    const { adapter } = await this.syncable(code);
    if (adapter.catalogueChunk) return this.syncChunkedFromAdmin(code);
    let run = this.running.get(code);
    const joined = Boolean(run);
    if (!run) {
      run = this.sync(code).finally(() => this.running.delete(code));
      this.running.set(code, run);
    }
    const done = await Promise.race([run, new Promise<null>(resolve => setTimeout(() => resolve(null), syncAnswerWithinMs).unref?.())]);
    if (done) return done;
    // Failures are recorded on the supplier (lastSyncError) by sync itself.
    run.catch(() => undefined);
    return {
      object: 'supplier_sync' as const,
      supplier: code,
      products_created: 0,
      offers_updated: 0,
      offers_withdrawn: 0,
      running: true,
      note: joined
        ? 'A sync of this supplier is already running. Its result shows under Last synced (or Last sync failed) when it ends.'
        : 'This catalogue takes a few minutes to fetch, so the sync carries on in the background. Refresh in a few minutes: Last synced (or Last sync failed) shows how it ended.',
    };
  }

  /** Syncs every enabled, configured supplier. Run daily; one failing supplier does not stop the others. */
  async syncAll() {
    const suppliers = await this.prisma.supplier.findMany({ where: { enabled: true, code: { not: stockSupplier } } });
    const results: Record<string, unknown> = {};
    for (const supplier of suppliers) {
      const adapter = this.adapters.get(supplier.code);
      if (!adapter.configured()) continue;
      // A chunked catalogue is only started here: the supplier-sync job takes it a chunk at a time.
      if (adapter.catalogueChunk) {
        results[supplier.code] = await this.syncable(supplier.code).then(() => this.startRun(supplier.code)).then(run => ({ sync_run: run.id }), (error: Error) => ({ error: error.message }));
        continue;
      }
      results[supplier.code] = await this.sync(supplier.code).catch((error: Error) => ({ error: error.message }));
    }
    return results;
  }

  /**
   * One supplier's step in a catalogue run: a whole catalogue is synced here and its result returned; a chunked one is
   * only started (the supplier-sync job takes it a chunk at a time) and its run named. Not set up, in its sandbox or
   * without markets is `skipped` with why, never a failure.
   */
  async catalogueStep(code: string): Promise<{ status: 'done'; result: unknown } | { status: 'waiting'; syncRunId: string } | { status: 'skipped'; reason: string }> {
    let adapter: SupplierAdapter;
    try {
      ({ adapter } = await this.syncable(code));
    } catch (error) {
      if (error instanceof ApiError && error.code !== 'resource_missing') return { status: 'skipped', reason: error.message };
      throw error;
    }
    if (adapter.catalogueChunk) {
      const run = await this.startRun(code);
      return { status: 'waiting', syncRunId: run.id };
    }
    return { status: 'done', result: await this.sync(code) };
  }

  /** A chunked sync started by a catalogue run: still going, or how it ended. */
  async chunkedOutcome(id: string): Promise<{ status: 'running' } | { status: 'done'; result: unknown } | { status: 'failed'; error: string }> {
    const run = await this.prisma.supplierSyncRun.findUnique({ where: { id } });
    if (!run) return { status: 'failed', error: 'The sync run is gone.' };
    if (run.status === 'running') return { status: 'running' };
    if (run.status === 'failed') return { status: 'failed', error: run.lastError ?? 'The supplier catalogue could not be fetched.' };
    return { status: 'done', result: await this.runResult(id) };
  }

  // -- Chunked syncs (Prestmit) ---------------------------------------------------------------------------------

  /** The running chunked sync of a supplier, or a new one. Offers saved from `startedAt` on count as seen. */
  private async startRun(code: string) {
    const running = await this.prisma.supplierSyncRun.findFirst({ where: { supplierCode: code, status: 'running' } });
    if (running) return running;
    try {
      const run = await this.prisma.supplierSyncRun.create({ data: { supplierCode: code, startedAt: new Date() } });
      // A new run: an older sync's failure no longer stands (the run sets its own if it fails).
      await this.prisma.supplier.update({ where: { code }, data: { lastSyncError: null } });
      return run;
    } catch (error) {
      // Started by someone else at the same moment (one running per supplier).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.prisma.supplierSyncRun.findFirstOrThrow({ where: { supplierCode: code, status: 'running' } });
      }
      throw error;
    }
  }

  /** The admin's Sync of a chunked catalogue: starts (or joins) the run, carries it on after the reply, says how far it is. */
  private async syncChunkedFromAdmin(code: string) {
    const existing = await this.prisma.supplierSyncRun.findFirst({ where: { supplierCode: code, status: 'running' } });
    const run = existing ?? (await this.startRun(code));
    const driving = this.drive(run.id).catch(error => this.logger.error({ err: error, supplier: code }, 'Chunked sync stopped'));
    const done = await Promise.race([driving.then(() => true), new Promise<false>(resolve => setTimeout(() => resolve(false), syncAnswerWithinMs).unref?.())]);
    const current = await this.prisma.supplierSyncRun.findUniqueOrThrow({ where: { id: run.id } });
    if (done && current.status !== 'running') return this.runResult(run.id);
    const progress = current.pagesTotal ? `${current.pagesDone} of ${current.pagesTotal} pages` : `${current.pagesDone} pages`;
    return {
      object: 'supplier_sync' as const,
      supplier: code,
      products_created: current.productsCreated,
      offers_updated: current.offersSaved,
      offers_withdrawn: 0,
      running: true,
      sync_run: presentSyncRun(current, this.adapters.get(code)),
      note:
        `${existing ? 'A sync of this supplier is already running' : 'The catalogue is being synced'} a chunk at a time (${progress} so far, ${current.offersSaved} cards saved). ` +
        'Each chunk is saved as it comes, and it carries on in the background, even across restarts. Refresh to see how far it is.',
    };
  }

  /** A finished run, in the shape of a sync result. */
  private async runResult(id: string) {
    const run = await this.prisma.supplierSyncRun.findUniqueOrThrow({ where: { id } });
    if (run.status === 'failed') {
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'supplier_sync_failed', 'The supplier catalogue could not be fetched. Details are on the supplier record.');
    }
    const adapter = this.adapters.get(run.supplierCode);
    const note = run.offersSaved === 0 ? (adapter.describeSync?.(run.stats as Record<string, number>) ?? 'The supplier returned no products for the switched-on markets.') : null;
    return {
      object: 'supplier_sync' as const,
      supplier: run.supplierCode,
      products_created: run.productsCreated,
      offers_updated: Math.max(0, run.offersSaved - run.productsCreated),
      offers_withdrawn: run.offersWithdrawn,
      ...(run.status === 'running' ? { running: true } : {}),
      sync_run: presentSyncRun(run, adapter),
      note,
    };
  }

  /** Takes chunks of a run until it ends, another worker holds it, or `until` passes. */
  private async drive(id: string, until = Number.POSITIVE_INFINITY) {
    while (Date.now() < until && (await this.runChunk(id))) {
      // next chunk
    }
  }

  /**
   * One chunk of a run: claimed (a lease, so two workers never take the same chunk), fetched, saved, and the run moved
   * on; the last chunk finishes it. Returns whether there is more to do now. A failed chunk is tried again later;
   * `maxChunkFailures` in a row fail the run.
   */
  async runChunk(id: string): Promise<boolean> {
    const now = new Date();
    const claimed = await this.prisma.supplierSyncRun.updateMany({
      where: { id, status: 'running', OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now.getTime() - chunkLeaseMs) } }] },
      data: { claimedAt: now },
    });
    if (claimed.count === 0) return false;
    const run = await this.prisma.supplierSyncRun.findUniqueOrThrow({ where: { id } });
    const code = run.supplierCode;
    try {
      const { adapter, scopes } = await this.syncable(code);
      if (run.scopeIndex >= scopes.length) {
        await this.finishRun(run);
        return false;
      }
      const chunk = await adapter.catalogueChunk!(scopes[run.scopeIndex], run.page);
      const unique = new Map(chunk.items.map(item => [item.sku, item]));
      const { created, createdKeys } = await this.saveOffers(code, [...unique.values()]);
      if (adapter.listsNewProducts && createdKeys.size) {
        await this.prisma.product.updateMany({ where: { key: { in: [...createdKeys] }, listed: false }, data: { listed: true, listedAt: new Date() } });
      }
      const stats = { ...(run.stats as Record<string, number>) };
      for (const [key, count] of Object.entries(chunk.stats)) stats[key] = (stats[key] ?? 0) + count;
      const nextScope = chunk.next === null ? run.scopeIndex + 1 : run.scopeIndex;
      const updated = await this.prisma.supplierSyncRun.update({
        where: { id },
        data: {
          scopeIndex: nextScope,
          page: chunk.next ?? 1,
          pagesDone: { increment: chunk.pages },
          pagesTotal: chunk.pagesTotal ?? run.pagesTotal,
          offersSaved: { increment: unique.size },
          productsCreated: { increment: created },
          stats,
          failures: 0,
          lastError: null,
          claimedAt: null,
        },
      });
      if (nextScope >= scopes.length) {
        await this.finishRun(updated);
        return false;
      }
      return true;
    } catch (error) {
      const message = (error as Error).message.slice(0, 500);
      const failures = run.failures + 1;
      this.logger.warn({ err: error, supplier: code, run: id, page: run.page, failures }, 'Catalogue sync chunk failed');
      const gaveUp = failures >= maxChunkFailures || (error instanceof ApiError);
      await this.prisma.supplierSyncRun.update({
        where: { id },
        data: { failures, lastError: message, claimedAt: null, ...(gaveUp ? { status: 'failed', finishedAt: new Date() } : {}) },
      });
      if (gaveUp) await this.prisma.supplier.update({ where: { code }, data: { lastSyncError: message } });
      return false;
    }
  }

  /**
   * The end of a chunked sync: offers not saved since it started are withdrawn (never all of them when nothing came
   * back), each fixed product's values are read again from its available offers (chunks saw only some of them), and
   * the supplier is marked synced.
   */
  private async finishRun(run: SupplierSyncRun) {
    const code = run.supplierCode;
    const withdrawn = run.offersSaved
      ? await this.prisma.supplierProduct.updateMany({ where: { supplierCode: code, available: true, syncedAt: { lt: run.startedAt } }, data: { available: false } })
      : { count: 0 };
    await this.regatherFixedValues(code);
    await this.prisma.supplierSyncRun.update({ where: { id: run.id }, data: { status: 'done', offersWithdrawn: withdrawn.count, finishedAt: new Date(), claimedAt: null } });
    const adapter = this.adapters.get(code);
    await this.prisma.supplier.update({
      where: { code },
      data: { lastSyncedAt: new Date(), lastSyncError: run.offersSaved ? null : (adapter.describeSync?.(run.stats as Record<string, number>) ?? 'The supplier returned no products.').slice(0, 500) },
    });
  }

  /** A fixed product whose every available offer names its one value (`meta.face_value`) sells exactly those values. */
  private async regatherFixedValues(code: string) {
    const products = await this.prisma.product.findMany({
      where: { denominationType: 'fixed', supplierProducts: { some: { supplierCode: code } } },
      select: { id: true, fixedValues: true, supplierProducts: { where: { available: true }, select: { meta: true } } },
    });
    const updates: Array<() => Promise<unknown>> = [];
    for (const product of products) {
      const values = product.supplierProducts.map(offer => (offer.meta as Record<string, unknown> | null)?.face_value);
      if (!values.length || values.some(value => typeof value !== 'string')) continue;
      const sorted = [...new Set(values as string[])].map(BigInt).sort((a, b) => (a < b ? -1 : 1));
      if (sorted.join() === product.fixedValues.join()) continue;
      updates.push(() => this.prisma.product.update({ where: { id: product.id }, data: { fixedValues: sorted } }));
    }
    await inGroups(updates);
  }

  /** The `supplier-sync` job: carries on every running chunked sync whose worker stopped, within the run's budget. */
  async continueRuns() {
    const until = Date.now() + jobBudgetMs;
    const runs = await this.prisma.supplierSyncRun.findMany({ where: { status: 'running' }, orderBy: { startedAt: 'asc' } });
    for (const run of runs) await this.drive(run.id, until);
    const after = await this.prisma.supplierSyncRun.findMany({ where: { id: { in: runs.map(run => run.id) } } });
    return { runs: after.map(run => ({ supplier: run.supplierCode, ...presentSyncRun(run, this.adapters.get(run.supplierCode)) })) };
  }

  /**
   * Saves a supplier's catalogue in batches (a few queries per 500 offers, not several per offer, so catalogues of
   * thousands sync well inside the function time limit). Only what changed is written;
   * offers still listed but unchanged are marked seen in one statement. Admin settings (discount, priority) are kept.
   */
  private async saveOffers(supplierCode: string, items: CatalogueItem[]) {
    const now = new Date();
    const { ids, created } = await this.upsertProducts(items);
    for (const chunk of chunks(items, batchSize)) {
      const existing = await this.prisma.supplierProduct.findMany({ where: { supplierCode, sku: { in: chunk.map(item => item.sku) } } });
      const bySku = new Map(existing.map(offer => [offer.sku, offer]));
      const fresh: Prisma.SupplierProductCreateManyInput[] = [];
      const changed: Array<() => Promise<unknown>> = [];
      const unchanged: string[] = [];
      for (const item of chunk) {
        const offer = offerData(item, ids.get(item.productKey)!);
        const old = bySku.get(item.sku);
        if (!old) fresh.push({ supplierCode, sku: item.sku, ...offer, available: true, syncedAt: now });
        // A commission the supplier's settings already take off the cost replaces one recorded on the offer before, so
        // it is never counted twice.
        else if (offerChanged(old, offer) || (item.commissionIncluded && old.discountBps !== 0)) {
          changed.push(() => this.prisma.supplierProduct.update({ where: { id: old.id }, data: { ...offer, ...(item.commissionIncluded ? { discountBps: 0 } : {}), available: true, syncedAt: now } }));
        } else unchanged.push(old.id);
      }
      if (fresh.length) await this.prisma.supplierProduct.createMany({ data: fresh, skipDuplicates: true });
      await inGroups(changed);
      if (unchanged.length) await this.prisma.supplierProduct.updateMany({ where: { id: { in: unchanged } }, data: { available: true, syncedAt: now } });
    }
    return { created: created.size, updated: items.length - created.size, createdKeys: created };
  }

  /**
   * The BitoCard products for catalogue items (by product key), created or updated from them, in batches. Shared by
   * every source, so equivalent offers from BitoCard's suppliers and resellers' own accounts are one product. Returns
   * each key's product ID and the keys that were new.
   */
  async upsertProducts(items: CatalogueItem[]) {
    const ids = new Map<string, string>();
    const created = new Set<string>();
    // The last item with a key decides its product's details, as when items were saved one by one.
    const byKey = new Map(items.map(item => [item.productKey, item]));
    for (const keys of chunks([...byKey.keys()], batchSize)) {
      const existing = await this.prisma.product.findMany({ where: { key: { in: keys } } });
      const found = new Set(existing.map(product => product.key));
      const fresh = keys.filter(key => !found.has(key));
      if (fresh.length) {
        await this.prisma.product.createMany({
          data: fresh.map(key => {
            const item = byKey.get(key)!;
            return { key, ...productData(item), ...(item.category === 'gift_cards' ? inferGiftCardClassification(item) : {}) };
          }),
          skipDuplicates: true,
        });
        for (const key of fresh) created.add(key);
        for (const row of await this.prisma.product.findMany({ where: { key: { in: fresh } }, select: { id: true, key: true } })) ids.set(row.key, row.id);
      }
      const updates = existing.filter(product => productChanged(product, productData(byKey.get(product.key)!)));
      await inGroups(updates.map(product => () => this.prisma.product.update({ where: { id: product.id }, data: productData(byKey.get(product.key)!) })));
      for (const product of existing) ids.set(product.key, product.id);
    }
    return { ids, created };
  }

  // -- Products (admin) ------------------------------------------------------------------------------------------

  /** Products matching the admin's filters: category, country, words, a supplier's offers, and BitoCard store listing. */
  private productWhere(filter: ProductFilter): Prisma.ProductWhereInput {
    return {
      category: filter.category,
      giftCardCategories: filter.gift_category ? { has: filter.gift_category } : undefined,
      giftCardRedemptionChannels: filter.redeemable ? { has: filter.redeemable } : undefined,
      giftCardRatingAverage: filter.rating_min ? { gte: filter.rating_min } : undefined,
      giftCardRatingCount: filter.rating_min ? { gte: 3 } : undefined,
      ...(filter.supplier ? { supplierProducts: { some: { supplierCode: filter.supplier } } } : {}),
      ...(filter.listed === undefined ? {} : { listed: filter.listed }),
      AND: [
        // Read live, not from the nightly record, so a list made after a sync is exact.
        ...(filter.supplied === undefined ? [] : [filter.supplied ? liveSupplied : { NOT: liveSupplied }]),
        ...(filter.country ? [{ OR: filter.category === 'gift_cards' || filter.gift_category || filter.redeemable
          ? [{ giftCardCountries: { has: filter.country.toUpperCase() } }, { country: filter.country.toUpperCase() }]
          : [{ country: filter.country.toUpperCase() }] }] : []),
        ...(filter.q ? [{ OR: [{ name: { contains: filter.q, mode: 'insensitive' as const } }, { brand: { contains: filter.q.toLowerCase() } }, { key: { contains: filter.q.toLowerCase() } }] }] : []),
      ],
    };
  }

  async products(filter: ProductFilter & { limit?: number; starting_after?: string }) {
    const limit = filter.limit ?? 50;
    const where = this.productWhere(filter);
    const [products, total, listed] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: { supplierProducts: true },
        orderBy: { key: 'asc' },
        take: limit + 1,
        ...(filter.starting_after ? { cursor: { id: filter.starting_after }, skip: 1 } : {}),
      }),
      this.prisma.product.count({ where }),
      this.prisma.product.count({ where: { ...where, listed: true } }),
    ]);
    const page = products.slice(0, limit);
    // The brand's card art (upload, registry or bundled), shown when the product has no image of its own.
    const cards = await this.storefront.productImages(page.map(product => ({ id: product.id, brand: product.brand, imageUrl: null })));
    return {
      object: 'list' as const,
      /** Every product matching the filters, and how many of them are listed on BitoCard's store. */
      total,
      listed,
      data: page.map(product => ({
        object: 'admin_product' as const,
        id: product.id,
        key: product.key,
        category: product.category,
        country: product.country,
        name: product.name,
        brand: product.brand,
        logo_url: product.logoUrl,
        image_url: product.imageUrl,
        card_url: cards.get(product.id) ?? null,
        face_currency: product.faceCurrency,
        gift_card_primary_category: product.giftCardPrimaryCategory,
        gift_card_categories: product.giftCardCategories,
        gift_card_redemption_channels: product.giftCardRedemptionChannels,
        gift_card_countries: product.giftCardCountries,
        gift_card_redemption_scope: product.giftCardRedemptionScope,
        gift_card_classification_status: product.giftCardClassificationStatus,
        rating: product.giftCardRatingAverage ? { average: Number(product.giftCardRatingAverage), count: product.giftCardRatingCount } : null,
        active: product.active,
        /** Shown on BitoCard's own store. */
        listed: product.listed,
        listed_at: product.listedAt?.toISOString() ?? null,
        /** At the last nightly sync: an enabled supplier offered it, and since when that holds. */
        supplied: product.supplied,
        supplied_changed_at: product.suppliedChangedAt?.toISOString() ?? null,
        offers: product.supplierProducts.map(offer => ({
          id: offer.id,
          supplier: offer.supplierCode,
          sku: offer.sku,
          cost_currency: offer.costCurrency,
          cost_ratio: offer.costRatio.toString(),
          cost_fee_minor: Number(offer.costFeeMinor),
          discount_bps: offer.discountBps,
          priority: offer.priority,
          available: offer.available,
          synced_at: offer.syncedAt.toISOString(),
        })),
      })),
      has_more: products.length > limit,
    };
  }

  async giftCardCountries() {
    const rows = await this.prisma.product.findMany({ where: { category: 'gift_cards' }, select: { country: true, giftCardCountries: true, giftCardRedemptionScope: true } });
    return { object: 'list' as const, data: giftCardProductCountries(rows) };
  }

  async giftCardFacets() {
    const rows = await this.prisma.product.findMany({ where: { category: 'gift_cards' }, select: { giftCardCategories: true, giftCardRedemptionChannels: true, giftCardRatingAverage: true, giftCardRatingCount: true } });
    return giftCardFacets(rows);
  }

  async updateProduct(actorId: string | null, id: string, input: { active?: boolean; listed?: boolean; name?: string; description?: string | null; image_url?: string | null; gift_card_primary_category?: GiftCardCategory | null; gift_card_categories?: GiftCardCategory[]; gift_card_redemption_channels?: GiftCardRedemptionChannel[]; gift_card_countries?: string[] }) {
    const before = await this.prisma.product.findUnique({ where: { id } });
    if (!before) throw notFound('product');
    const listing = input.listed === undefined || input.listed === before.listed ? {} : { listed: input.listed, listedAt: input.listed ? new Date() : null };
    if (input.listed === true && !before.listed) {
      const [problem] = await this.shareProblems({ id });
      if (problem) throw noResellerShare(problem);
    }
    const classification = input.gift_card_primary_category !== undefined || input.gift_card_categories !== undefined || input.gift_card_redemption_channels !== undefined || input.gift_card_countries !== undefined;
    if (classification && before.category !== 'gift_cards') throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'Gift card classification can only be set on a gift card.');
    const countries = input.gift_card_countries ? [...new Set(input.gift_card_countries.map(country => country.toUpperCase()))] : undefined;
    const categories = input.gift_card_categories
      ? [...new Set([...input.gift_card_categories, ...(input.gift_card_primary_category ? [input.gift_card_primary_category] : [])])]
      : input.gift_card_primary_category
        ? [...new Set([...before.giftCardCategories, input.gift_card_primary_category])]
        : undefined;
    const after = await this.prisma.product.update({
      where: { id },
      data: {
        active: input.active, name: input.name, description: input.description, imageUrl: input.image_url, ...listing,
        giftCardPrimaryCategory: input.gift_card_primary_category,
        giftCardCategories: categories,
        giftCardRedemptionChannels: input.gift_card_redemption_channels,
        giftCardCountries: countries,
        ...(classification ? {
          giftCardClassificationLocked: true,
          giftCardClassificationStatus: 'reviewed',
          giftCardClassifiedAt: new Date(),
          giftCardClassifiedById: actorId,
          ...(countries ? { giftCardRedemptionScope: countries.length > 1 ? 'multiple_countries' : countries.length === 1 ? 'single_country' : 'global' } : {}),
        } : {}),
      },
    });
    await this.audit.record({ actorId, action: 'product.updated', targetType: 'product', targetId: id, before, after });
    return {
      object: 'admin_product' as const,
      id,
      key: after.key,
      name: after.name,
      description: after.description,
      image_url: after.imageUrl,
      active: after.active,
      listed: after.listed,
      listed_at: after.listedAt?.toISOString() ?? null,
      gift_card_primary_category: after.giftCardPrimaryCategory,
      gift_card_categories: after.giftCardCategories,
      gift_card_redemption_channels: after.giftCardRedemptionChannels,
      gift_card_countries: after.giftCardCountries,
      gift_card_classification_status: after.giftCardClassificationStatus,
    };
  }

  /**
   * Lists or unlists products on BitoCard's own store in one go: the given products, or every product matching the
   * filters (for example all of a supplier's gift cards). Resellers' catalogues and stores are not affected.
   */
  async setListing(actorId: string | null, input: { listed: boolean; product_ids?: string[]; filter?: ProductFilter }) {
    if (!input.product_ids?.length && !input.filter) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Give product_ids or a filter.', 'product_ids');
    }
    let where: Prisma.ProductWhereInput = { AND: [input.product_ids?.length ? { id: { in: input.product_ids } } : this.productWhere(input.filter!), { listed: !input.listed }] };
    // Products leaving resellers no discount are left unlisted and named, so admins can set a share for them.
    const blocked = input.listed ? await this.shareProblems(where) : [];
    if (blocked.length) where = { AND: [where, { id: { notIn: blocked.map(problem => problem.product_id) } }] };
    const result = await this.prisma.product.updateMany({ where, data: { listed: input.listed, listedAt: input.listed ? new Date() : null } });
    await this.audit.record({
      actorId,
      action: input.listed ? 'products.listed' : 'products.unlisted',
      targetType: 'product',
      targetId: input.product_ids?.length === 1 ? input.product_ids[0] : 'many',
      after: { count: result.count, product_ids: input.product_ids ?? null, filter: input.filter ?? null },
    });
    return { object: 'product_listing' as const, listed: input.listed, updated: result.count, blocked };
  }

  /** The commission agreed with a supplier for one offer, and its routing priority. */
  async updateOffer(actorId: string | null, id: string, input: { discount_bps?: number; priority?: number; available?: boolean }) {
    const before = await this.prisma.supplierProduct.findUnique({ where: { id } });
    if (!before) throw notFound('offer');
    const after = await this.prisma.supplierProduct.update({ where: { id }, data: { discountBps: input.discount_bps, priority: input.priority, available: input.available } });
    await this.audit.record({ actorId, action: 'supplier_product.updated', targetType: 'supplier_product', targetId: id, before, after });
    return { object: 'supplier_offer' as const, id, discount_bps: after.discountBps, priority: after.priority, available: after.available };
  }
}

/** A discount product whose resellers would get no discount: refused, saying what to set. */
export function noResellerShare(problem: { name: string; country: string; reseller_discount_bps: number; supplier_discount_bps: number }) {
  const percent = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
  const why =
    problem.reseller_discount_bps === 0
      ? "resellers get none of the supplier's discount"
      : `the reseller share (${percent(problem.reseller_discount_bps)}) is not less than the supplier's discount (${percent(problem.supplier_discount_bps)})`;
  return new ApiError(
    HttpStatus.BAD_REQUEST,
    'invalid_request_error',
    'reseller_discount_missing',
    `${problem.name} cannot be listed: in ${problem.country} ${why}, so resellers would make nothing. Give resellers part of the supplier's discount in Catalog > Pricing.`,
    'listed',
  );
}
