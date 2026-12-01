import { createHmac } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { NetworkDetectionService } from '../catalogue/network-detection.service.js';
import { QuotesService } from '../catalogue/quotes.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { CustomerWalletsService } from '../checkout/customer-wallets.js';
import { StoreSellers } from '../checkout/store-sellers.js';
import { randomToken, sha256 } from '../common/crypto.js';
import { Encryption } from '../common/encryption.js';
import { ApiError } from '../common/errors/api-error.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Gift, GiftSetting, LedgerMode, Product, Store } from '../generated/prisma/client.js';
import { IdentityService } from '../identity/identity.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { minor } from '../ledger/mode.js';
import { InboxService } from '../notifications/inbox.service.js';
import { formatMoney } from '../notifications/templates.js';
import { maskEmail } from '../orders/order-access.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { templateSells } from '../stores/templates.js';

/** The gift terms the sender accepts (bump when senders must accept again). */
export const giftTermsVersion = '2026-12-01';
/** A gift whose claims failed this many times ends, its money back with the sender. */
export const maxClaimFailures = 3;
/** Locked on top of the price when it is in another currency than the face value (exchange rates move). */
const fxCushionBps = 500n;
const hour = 60 * 60 * 1000;
const day = 24 * hour;
/** Claim attempts on one gift in an hour, whoever makes them. */
const claimsPerGiftHour = 10;
export const giftTokenPattern = /^bcg_[A-Za-z0-9_-]{22}$/;
const openStatuses = ['open', 'claiming'];

/** A market's limits, where admins have set none. */
export const defaultGiftSettings = {
  maxOpenPerSender: 20,
  maxGiftMinor: null as bigint | null,
  maxLockedMinor: null as bigint | null,
  maxPerDay: 20,
  defaultExpiryDays: 30,
  maxExpiryDays: 90,
  claimsPerPhoneDay: 5,
  claimsPerAddressDay: 20,
  /** Gift cards are sold by rate, which moves: this much is locked on top of the price now. */
  priceCushionBps: 500,
};
type Settings = typeof defaultGiftSettings;

export type GiftKind = 'airtime' | 'data' | 'gift_card';
/** The catalogue category each kind of gift is. */
export const giftCategories: Record<GiftKind, 'airtime' | 'data' | 'gift_cards'> = { airtime: 'airtime', data: 'data', gift_card: 'gift_cards' };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CreateGiftInput = {
  kind: GiftKind;
  visibility: 'public' | 'private';
  /** A one-network airtime gift, a data plan or a gift card: the product. */
  product_id?: string;
  /** Any-network airtime: the country the airtime is for. */
  country?: string;
  /** Face value, minor units (the gift card's value in its own currency). A data plan with one value may leave it out. */
  amount?: number;
  message?: string;
  expires_in_days?: number;
  recipient_email?: string;
  preview?: boolean;
  expected_amount?: number;
  terms_version?: string;
};

const invalid = (message: string, param: string, code = 'parameter_invalid') => new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', code, message, param);
const conflict = (code: string, message: string, param?: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message, param);
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such gift.');
const unavailable = () => new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'gifts_unavailable', 'Gifts are not available here yet.');

/** A gift's message: plain words, no links, phone numbers or codes (it is shown to whoever has the link). */
export function giftMessageProblem(message: string) {
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|ng|io|co)\b/i.test(message)) return 'A gift message cannot hold links.';
  if (/\d[\d\s-]{6,}\d/.test(message)) return 'A gift message cannot hold phone numbers or codes.';
  if (/[A-Z0-9]{4,}-[A-Z0-9]{4,}/.test(message)) return 'A gift message cannot hold codes.';
  return null;
}

/** "Chidi Okafor" as "Chidi O." */
export const senderNameOf = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0]!.toUpperCase()}.` : first || 'Someone';
};

export const giftNumber = (number: number) => `G-${String(number).padStart(6, '0')}`;

/**
 * Gifts (docs/BITOCARD_GIFTS_PLAN.md: airtime, public or private): a customer pays now for airtime someone else claims
 * later by its link.
 * - **Making one** moves the most it may cost from the sender's wallet to their locked wallet (`gift:<id>:lock`): the
 *   price now (more than one product for "any network": the dearest), plus a cushion when the price is in another
 *   currency than the face value. Nothing is bought yet.
 * - **Claiming** (a private gift signed in at the same store; a public one by anyone with the link) turns it into an ordinary checkout on the sender's account, paid from
 *   the lock (`CheckoutService.claimGift`), with the claimer's number as the recipient. Delivered: what the lock still
 *   holds goes back to the sender's wallet. Failed: the price is back in the lock and the gift reopens, until it has
 *   failed `maxClaimFailures` times.
 * - **Cancelled or expired** (the hourly `gifts` job): the whole lock goes back (`gift:<id>:unlock`, once per gift).
 */
@Injectable()
export class GiftsService implements OnModuleInit {
  private readonly logger = new Logger('Gifts');

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly checkout: CheckoutService,
    private readonly quotes: QuotesService,
    private readonly stores: StoreSellers,
    private readonly wallets: CustomerWalletsService,
    private readonly settings: SettingsService,
    private readonly detection: NetworkDetectionService,
    private readonly identity: IdentityService,
    private readonly integrations: IntegrationsService,
    private readonly inbox: InboxService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.checkout.onGift({ settled: (giftId, checkoutId, outcome) => this.settled(giftId, checkoutId, outcome) });
  }

  private key() {
    if (!this.config.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY is not configured');
    return this.config.ENCRYPTION_KEY;
  }

  private encryption() {
    return new Encryption(this.key());
  }

  private hash(kind: string, value: string) {
    return createHmac('sha256', this.key()).update(`gift-${kind}:${value}`).digest('base64url');
  }

  async limits(country: string): Promise<Settings> {
    const row = await this.prisma.giftSetting.findUnique({ where: { country } });
    return row ? settingsOf(row) : { ...defaultGiftSettings };
  }

  /** The market whose settings a gift follows: its seller's (a US gift card sent from Nigeria follows Nigeria's). */
  private async marketOf(gift: Pick<Gift, 'resellerId' | 'country'>) {
    const seller = await this.prisma.reseller.findUnique({ where: { id: gift.resellerId }, select: { country: true } });
    return seller?.country ?? gift.country;
  }

  // -- Senders ------------------------------------------------------------------------------------------------------

  /** Whether this customer can send gifts here, and the terms and limits that apply. */
  async options(customer: CustomerWithStore) {
    const home = await this.stores.sellerFor(customer);
    const mode = this.stores.mode(customer.store);
    const open = (await this.settings.isOn('gifts', home.id)) && (await this.wallets.enabled(home, mode, customer.store));
    const limits = await this.limits(home.country!);
    return {
      object: 'gift_options' as const,
      available: open,
      kinds: open ? (['airtime', 'data', 'gift_card'] as GiftKind[]) : [],
      visibilities: open ? ['public', 'private'] : [],
      terms_version: giftTermsVersion,
      default_expiry_days: limits.defaultExpiryDays,
      max_expiry_days: limits.maxExpiryDays,
    };
  }

  async create(customer: CustomerWithStore, input: CreateGiftInput) {
    if (!customer.emailVerifiedAt) throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'email_not_verified', 'Confirm your email before sending a gift.');
    const category = giftCategories[input.kind];
    if (!category) throw invalid('Send airtime, data or a gift card.', 'kind');
    if (input.recipient_email && input.visibility !== 'private') throw invalid('Only a private gift can be for one email address.', 'recipient_email');
    const store = customer.store;
    const mode = this.stores.mode(store);
    const home = await this.stores.sellerFor(customer);

    let product: Product | null = null;
    let country: string;
    if (input.product_id) {
      product = await this.prisma.product.findUnique({ where: { id: input.product_id } });
      if (!product || product.category !== category || !(await this.onSale(store, home.id, product))) throw invalid('No such product.', 'product_id', 'resource_missing');
      country = product.country;
    } else {
      if (input.kind !== 'airtime') throw invalid(input.kind === 'data' ? 'Choose the data plan.' : 'Choose the gift card.', 'product_id', 'parameter_missing');
      if (!input.country) throw invalid('Choose the country the airtime is for, or a network.', 'country', 'parameter_missing');
      country = input.country.toUpperCase();
    }
    // A data plan is one value: it need not be sent.
    const amount = input.amount ?? (product?.denominationType === 'fixed' && product.fixedValues.length === 1 ? Number(product.fixedValues[0]) : undefined);
    if (!amount || amount <= 0) throw invalid('Enter the amount.', 'amount', 'parameter_missing');
    const seller = await this.stores.sellerForProduct(store, { country }, home);
    if (!(await this.settings.isOn('gifts', seller.id)) || !(await this.wallets.enabled(seller, mode, store))) throw unavailable();
    // The sender is the buyer: the market's identity rule for the category applies to them, when they send it.
    if ((await this.checkout.identityCheckNeeded(customer, seller, category, null)) && !(await this.identity.isCustomerVerified(seller.id, mode, customer.id))) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'customer_verification_required', 'Verify your identity before sending this. It takes a few minutes and is needed once.');
    }

    if (input.message && giftMessageProblem(input.message)) throw invalid(giftMessageProblem(input.message)!, 'message');
    const limits = await this.limits(seller.country!);
    const days = input.expires_in_days ?? limits.defaultExpiryDays;
    if (days < 1 || days > limits.maxExpiryDays) throw invalid(`A gift can last from 1 to ${limits.maxExpiryDays} days.`, 'expires_in_days');

    const lock = await this.lockFor(seller.id, mode, store, product, country, amount, input.kind === 'gift_card' ? BigInt(limits.priceCushionBps) : null);
    if (limits.maxGiftMinor !== null && lock.amount > limits.maxGiftMinor) throw invalid(`A gift can be at most ${formatMoney(limits.maxGiftMinor, lock.currency)}.`, 'amount', 'gift_too_large');
    const expiresAt = new Date(Date.now() + days * day);
    if (input.preview) {
      return {
        object: 'gift_preview' as const,
        amount: minor(lock.amount),
        currency: lock.currency,
        face_value: amount,
        face_currency: lock.faceCurrency,
        expires_at: expiresAt.toISOString(),
        terms_version: giftTermsVersion,
      };
    }
    if (input.terms_version !== giftTermsVersion) throw conflict('terms_not_accepted', 'Accept the gift terms to send a gift.', 'terms_version');
    if (input.expected_amount !== undefined && BigInt(input.expected_amount) !== lock.amount) throw conflict('price_changed', 'The price changed. Check it and send again.', 'expected_amount');

    const [open, today, locked] = await Promise.all([
      this.prisma.gift.count({ where: { senderId: customer.id, status: { in: openStatuses } } }),
      this.prisma.gift.count({ where: { senderId: customer.id, createdAt: { gte: new Date(Date.now() - day) } } }),
      this.prisma.gift.aggregate({ where: { senderId: customer.id, status: { in: openStatuses }, currency: lock.currency, mode }, _sum: { lockedMinor: true } }),
    ]);
    if (open >= limits.maxOpenPerSender) throw conflict('too_many_gifts', `You have ${open} gifts waiting to be claimed. Wait for some to be claimed, or cancel one.`);
    if (today >= limits.maxPerDay) throw conflict('gift_daily_limit', 'You have sent as many gifts as you can today. Try again tomorrow.');
    if (limits.maxLockedMinor !== null && (locked._sum.lockedMinor ?? 0n) + lock.amount > limits.maxLockedMinor) {
      throw conflict('gift_limit_reached', `Your gifts waiting to be claimed can hold at most ${formatMoney(limits.maxLockedMinor, lock.currency)}.`);
    }

    const balance = await this.wallets.balance(customer.id, mode, lock.currency);
    const short = () =>
      new ApiError(HttpStatus.PAYMENT_REQUIRED, 'invalid_request_error', 'wallet_balance_low', `Your wallet has ${formatMoney(balance, lock.currency)}. Add ${formatMoney(lock.amount - balance > 0n ? lock.amount - balance : lock.amount, lock.currency)} to send this gift.`);
    if (balance < lock.amount) throw short();

    const id = randomUUID();
    const token = `bcg_${randomToken(16)}`;
    const entry = await this.ledger.prepare({
      mode,
      type: 'gift_lock',
      reference: `gift:${id}:lock`,
      resellerId: seller.id,
      description: `Gift of ${formatMoney(BigInt(amount), lock.faceCurrency)} ${product?.name ?? 'airtime'}`,
      metadata: { gift_id: id },
      lines: [
        { account: { kind: 'customer_wallet', currency: lock.currency, customerId: customer.id }, debit: lock.amount },
        { account: { kind: 'customer_wallet_locked', currency: lock.currency, customerId: customer.id }, credit: lock.amount },
      ],
    });
    try {
      await this.prisma.$transaction(async tx => {
        await tx.gift.create({
          data: {
            id,
            storeId: store.id,
            resellerId: seller.id,
            senderId: customer.id,
            mode,
            kind: input.kind,
            visibility: input.visibility,
            country,
            network: product?.brand ?? null,
            productId: product?.id ?? null,
            faceValueMinor: BigInt(amount),
            faceCurrency: lock.faceCurrency,
            lockedMinor: lock.amount,
            currency: lock.currency,
            message: input.message?.trim() || null,
            senderName: senderNameOf(customer.name),
            recipientEmail: input.recipient_email?.trim().toLowerCase() || null,
            tokenHash: sha256(token),
            tokenSealed: this.encryption().encrypt(token),
            termsVersion: giftTermsVersion,
            expiresAt,
          },
        });
        await this.ledger.write(tx, entry);
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'insufficient_funds') throw short();
      throw error;
    }
    return this.present(await this.prisma.gift.findUniqueOrThrow({ where: { id } }), store, product?.name ?? null);
  }

  /**
   * What a gift locks: one product's price now; for "any network", the dearest of the country's airtime products on
   * sale that take the amount. Plus a cushion: gift cards always (`cushionBps`, sold by a rate that moves), anything else
   * when paid in another currency than the face value.
   */
  private async lockFor(sellerId: string, mode: LedgerMode, store: Store & { reseller: { house: boolean } }, product: Product | null, country: string, amount: number, cushionBps: bigint | null = null) {
    const candidates = product
      ? [product]
      : (await this.prisma.product.findMany({ where: { category: 'airtime', country, active: true }, orderBy: { key: 'asc' } })).filter(
          item => item.denominationType === 'range' && BigInt(amount) >= (item.minValueMinor ?? 1n) && BigInt(amount) <= (item.maxValueMinor ?? BigInt(amount)),
        );
    let best: { amount: bigint; currency: string; faceCurrency: string } | null = null;
    let refusal: unknown = null;
    for (const candidate of candidates) {
      if (!product && !(await this.onSale(store, sellerId, candidate))) continue;
      try {
        const estimate = await this.quotes.estimate(sellerId, mode, candidate.id, amount);
        const bps = cushionBps ?? (estimate.currency === candidate.faceCurrency ? 0n : fxCushionBps);
        const cushioned = estimate.priceMinor + (estimate.priceMinor * bps + 9_999n) / 10_000n;
        if (!best || cushioned > best.amount) best = { amount: cushioned, currency: estimate.currency, faceCurrency: candidate.faceCurrency };
      } catch (error) {
        if (product) throw error;
        refusal = error;
      }
    }
    if (!best) {
      if (refusal instanceof ApiError && refusal.param === 'face_value') throw invalid('This amount cannot be sent as a gift here.', 'amount');
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'gift_unavailable', 'This cannot be sent as a gift here right now.', 'amount');
    }
    return best;
  }

  /** On sale at this store: listed by BitoCard (bitocard.com) or the reseller, and within the store's template. */
  private async onSale(store: Store & { reseller: { house: boolean } }, sellerId: string, product: Product) {
    if (!product.active) return false;
    if (this.stores.isHouse(store)) return product.listed;
    if (!templateSells(store, product)) return false;
    return Boolean(await this.prisma.resellerListing.findUnique({ where: { resellerId_productId: { resellerId: sellerId, productId: product.id } } }));
  }

  async list(customer: CustomerWithStore, page: { limit?: number; starting_after?: string }) {
    const limit = page.limit ?? 20;
    const rows = await this.prisma.gift.findMany({
      where: { senderId: customer.id, storeId: customer.store.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(page.starting_after ? { cursor: { id: page.starting_after }, skip: 1 } : {}),
    });
    const names = await this.productNames(rows);
    return { object: 'list' as const, data: rows.slice(0, limit).map(row => this.present(row, customer.store, names.get(row.productId ?? '') ?? null)), has_more: rows.length > limit };
  }

  async get(customer: CustomerWithStore, id: string) {
    const gift = await this.own(customer, id);
    return this.present(gift, customer.store, (await this.productNames([gift])).get(gift.productId ?? '') ?? null);
  }

  private async productNames(gifts: Pick<Gift, 'productId'>[]) {
    const ids = [...new Set(gifts.map(gift => gift.productId).filter((id): id is string => Boolean(id)))];
    const rows = ids.length ? await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    return new Map(rows.map(row => [row.id, row.name]));
  }

  /** What the gift is, in words: "NGN 2,000 MTN airtime", "MTN 1GB 30 days", "USD 25 Amazon US". */
  private async describe(gift: Gift) {
    if (gift.kind === 'airtime') return `${formatMoney(gift.faceValueMinor, gift.faceCurrency)} ${gift.network ? `${gift.network.toUpperCase()} ` : ''}airtime`;
    const name = (await this.productNames([gift])).get(gift.productId ?? '') ?? (gift.kind === 'data' ? 'data' : 'gift card');
    return gift.kind === 'data' ? name : `${formatMoney(gift.faceValueMinor, gift.faceCurrency)} ${name}`;
  }

  private async own(customer: CustomerWithStore, id: string) {
    const gift = await this.prisma.gift.findUnique({ where: { id } });
    if (!gift || gift.senderId !== customer.id || gift.storeId !== customer.store.id) throw notFound();
    return gift;
  }

  async cancel(customer: CustomerWithStore, id: string) {
    const gift = await this.own(customer, id);
    if (!(await this.end(gift, 'cancelled'))) throw conflict('gift_not_open', gift.status === 'claiming' ? 'This gift is being claimed right now.' : 'This gift has already ended.');
    return this.get(customer, id);
  }

  /**
   * The price moved past what a gift locked (a gift card's rate, say): its sender adds the difference, worked out again
   * now with the cushion, and the gift can be claimed again. `preview` says how much without taking it; `expected_amount`
   * refuses a different one. Locked from the wallet as when sending (`gift:<id>:add:<n>`).
   */
  async addFunds(customer: CustomerWithStore, id: string, input: { preview?: boolean; expected_amount?: number }) {
    const gift = await this.own(customer, id);
    if (gift.status !== 'open' || gift.expiresAt <= new Date()) throw conflict('gift_not_open', 'This gift has already ended.');
    if (gift.needsMinor === null) throw conflict('gift_funded', 'This gift needs nothing more.');
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: gift.storeId }, include: { reseller: true } });
    const product = gift.productId ? await this.prisma.product.findUnique({ where: { id: gift.productId } }) : null;
    const limits = await this.limits(await this.marketOf(gift));
    const lock = await this.lockFor(gift.resellerId, gift.mode, store, product, gift.country, Number(gift.faceValueMinor), gift.kind === 'gift_card' ? BigInt(limits.priceCushionBps) : null);
    if (lock.currency !== gift.currency) throw conflict('gift_unavailable', 'This gift cannot be claimed in its currency any more. Cancel it.');
    const needed = lock.amount - gift.lockedMinor;
    if (needed <= 0n) {
      await this.prisma.gift.updateMany({ where: { id, needsMinor: { not: null } }, data: { needsMinor: null } });
      return this.get(customer, id);
    }
    if (input.preview) return { object: 'gift_funds_preview' as const, amount: minor(needed), currency: gift.currency };
    if (input.expected_amount !== undefined && BigInt(input.expected_amount) !== needed) throw conflict('price_changed', 'The price changed. Check it and try again.', 'expected_amount');
    const balance = await this.wallets.balance(customer.id, gift.mode, gift.currency);
    const short = () => new ApiError(HttpStatus.PAYMENT_REQUIRED, 'invalid_request_error', 'wallet_balance_low', `Your wallet has ${formatMoney(balance, gift.currency)}. Add ${formatMoney(needed - balance > 0n ? needed - balance : needed, gift.currency)} first.`);
    if (balance < needed) throw short();
    const entry = await this.ledger.prepare({
      mode: gift.mode,
      type: 'gift_lock',
      reference: `gift:${id}:add:${randomUUID()}`,
      resellerId: gift.resellerId,
      description: 'More set aside for your gift (its price went up)',
      metadata: { gift_id: id },
      lines: [
        { account: { kind: 'customer_wallet', currency: gift.currency, customerId: customer.id }, debit: needed },
        { account: { kind: 'customer_wallet_locked', currency: gift.currency, customerId: customer.id }, credit: needed },
      ],
    });
    try {
      const added = await this.prisma.$transaction(async tx => {
        // Claimed on what was locked, so two clicks add it once.
        const moved = await tx.gift.updateMany({ where: { id, status: 'open', lockedMinor: gift.lockedMinor, needsMinor: { not: null } }, data: { lockedMinor: gift.lockedMinor + needed, needsMinor: null, failureReason: null } });
        if (moved.count !== 1) return false;
        await this.ledger.write(tx, entry);
        return true;
      });
      if (!added) throw conflict('gift_changed', 'This gift changed. Check it and try again.');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'insufficient_funds') throw short();
      throw error;
    }
    return this.get(customer, id);
  }

  /**
   * Ends an open gift (cancelled, expired, failed): claimed on its status, so only one run ends it, and its whole lock
   * goes back to the sender's wallet in the same transaction.
   */
  private async end(gift: Gift, status: 'cancelled' | 'expired' | 'failed', fromStatus: string = 'open', reason?: string) {
    const entry = await this.unlockEntry(gift, gift.lockedMinor, status === 'cancelled' ? 'Gift cancelled' : status === 'expired' ? 'Gift not claimed in time' : 'Gift could not be delivered');
    return this.prisma.$transaction(async tx => {
      const claimed = await tx.gift.updateMany({ where: { id: gift.id, status: fromStatus }, data: { status, endedAt: new Date(), ...(reason ? { failureReason: reason } : {}) } });
      if (claimed.count !== 1) return false;
      await this.ledger.write(tx, entry);
      return true;
    });
  }

  private unlockEntry(gift: Gift, amount: bigint, description: string) {
    return this.ledger.prepare({
      mode: gift.mode,
      type: 'gift_unlock',
      reference: `gift:${gift.id}:unlock`,
      resellerId: gift.resellerId,
      description,
      metadata: { gift_id: gift.id },
      lines: [
        { account: { kind: 'customer_wallet_locked', currency: gift.currency, customerId: gift.senderId }, debit: amount },
        { account: { kind: 'customer_wallet', currency: gift.currency, customerId: gift.senderId }, credit: amount },
      ],
    });
  }

  // -- Claimers -----------------------------------------------------------------------------------------------------

  private async byToken(token: string) {
    if (!giftTokenPattern.test(token)) throw notFound();
    const gift = await this.prisma.gift.findUnique({ where: { tokenHash: sha256(token) } });
    if (!gift) throw notFound();
    return gift;
  }

  /** What anyone with the link sees: the gift, never the sender's details beyond their short name, nor who claimed it. */
  async view(token: string, customer?: CustomerWithStore | null) {
    const gift = await this.byToken(token);
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: gift.storeId } });
    const mine = Boolean(customer && (customer.id === gift.claimerId || customer.id === gift.senderId));
    const product = gift.productId ? await this.prisma.product.findUnique({ where: { id: gift.productId }, select: { name: true, brand: true } }) : null;
    return {
      object: 'gift_claim_view' as const,
      kind: gift.kind,
      visibility: gift.visibility,
      status: this.status(gift),
      country: gift.country,
      network: gift.network,
      /** The data plan or gift card (null for any-network airtime). */
      product: product ? { name: product.name, brand: product.brand } : null,
      face_value: minor(gift.faceValueMinor),
      face_currency: gift.faceCurrency,
      sender_name: gift.senderName,
      message: gift.message,
      store: { name: store.name, subdomain: store.subdomain },
      expires_at: gift.expiresAt.toISOString(),
      claimed_at: gift.claimedAt?.toISOString() ?? null,
      /** Only to the person who claimed it (or sent it): the number it went to. */
      claimed_by_you: Boolean(customer && customer.id === gift.claimerId),
      phone: mine && gift.claimerPhone ? this.encryption().decrypt(gift.claimerPhone) : null,
      /** Gift cards: where the code was emailed, to the one who claimed it (masked to the sender). */
      email: gift.claimerEmail && customer ? (customer.id === gift.claimerId ? this.encryption().decrypt(gift.claimerEmail) : customer.id === gift.senderId ? maskEmail(this.encryption().decrypt(gift.claimerEmail)) : null) : null,
      /** The price moved past what was locked: waiting for the sender. */
      needs_funds: gift.status === 'open' && gift.needsMinor !== null,
      // A generic sentence (never who or why in detail): an anonymous claimer of a public gift needs it too.
      failure_reason: gift.status === 'open' ? gift.failureReason : null,
    };
  }

  private status(gift: Gift) {
    return gift.status === 'open' && gift.expiresAt <= new Date() ? 'expired' : gift.status;
  }

  /**
   * Claims a gift to a number. Private gifts need a signed-in customer of the store it was sent from; public ones are
   * claimed by anyone with the link, signed in or not (at the same store's address). Claims are limited per gift (an
   * hour), per number and per address (a day), every attempt recorded with only hashes of the number and address.
   */
  async claim(customer: CustomerWithStore | null, token: string, input: { phone?: string; network?: string; email?: string }, from: { address: string | null; storeKey: string | null }) {
    const gift = await this.byToken(token);
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: gift.storeId }, include: { reseller: true } });
    // Customer accounts belong to one store: a gift is claimed at the store it was sent from.
    if (customer ? gift.storeId !== customer.store.id : (from.storeKey ?? 'bitocard') !== store.subdomain) throw notFound();
    if (!customer && gift.visibility === 'private') throw new ApiError(HttpStatus.UNAUTHORIZED, 'authentication_error', 'unauthenticated', 'Sign in to claim this gift.');
    if (customer && gift.visibility === 'private' && !customer.emailVerifiedAt) throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'email_not_verified', 'Confirm your email before claiming a gift.');
    if (customer && gift.recipientEmail && gift.recipientEmail !== customer.email.toLowerCase()) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'gift_not_for_you', 'This gift was sent to someone else. Sign in with the email it was sent to.');
    }
    const addressHash = from.address ? this.hash('address', from.address) : null;
    const refuse = async (error: ApiError, phoneHash: string | null = null) => {
      await this.prisma.giftClaim.create({ data: { giftId: gift.id, customerId: customer?.id ?? null, phoneHash, addressHash, outcome: 'refused', code: error.code } });
      return error;
    };
    const tooMany = (message: string, param?: string) => new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'claim_limit', message, param);
    const since = (ms: number) => new Date(Date.now() - ms);
    if ((await this.prisma.giftClaim.count({ where: { giftId: gift.id, createdAt: { gte: since(hour) } } })) >= claimsPerGiftHour) {
      throw tooMany('Too many tries to claim this gift. Try again in an hour.');
    }
    const limits = await this.limits(await this.marketOf(gift));
    if (addressHash && (await this.prisma.giftClaim.count({ where: { addressHash, createdAt: { gte: since(day) } } })) >= limits.claimsPerAddressDay) {
      throw tooMany('Too many gift claims from here today. Try again tomorrow.');
    }
    if (gift.status === 'claimed' || gift.status === 'claiming') throw await refuse(conflict('gift_already_claimed', 'This gift has already been claimed.'));
    if (gift.status !== 'open' || gift.expiresAt <= new Date()) throw await refuse(conflict('gift_ended', 'This gift has ended.'));
    if (gift.needsMinor !== null) throw await refuse(conflict('gift_needs_funds', 'This gift is being updated by its sender. Try again later.'));

    // Gift cards go to an email address (a private gift's: the account's, unless another is given); airtime and data to a number.
    const byEmail = gift.kind === 'gift_card';
    let phone: string | null = null;
    let email: string | null = null;
    if (byEmail) {
      email = (input.email?.trim() || (customer ? customer.email : '')).toLowerCase();
      if (!emailPattern.test(email)) throw await refuse(invalid('Enter the email address to send the gift card to.', 'email'));
    } else {
      phone = this.detection.normalise(input.phone ?? '', gift.country);
      if (!phone) throw await refuse(invalid(`Enter a mobile number from ${gift.country}.`, 'phone'));
    }
    const field = byEmail ? 'email' : 'phone';
    // Kept in the same column: per number, or per address for gift cards.
    const phoneHash = byEmail ? this.hash('email', email!) : this.hash('phone', phone!);
    const recent = await this.prisma.giftClaim.count({ where: { phoneHash, outcome: 'claimed', createdAt: { gte: new Date(Date.now() - day) } } });
    if (recent >= limits.claimsPerPhoneDay) throw await refuse(tooMany(`This ${byEmail ? 'email address' : 'number'} has claimed as many gifts as it can today. Try again tomorrow.`, field), phoneHash);

    const detected = byEmail ? null : await this.detection.detect(phone!, gift.country);
    let product: Product | null;
    if (byEmail) {
      product = await this.prisma.product.findUnique({ where: { id: gift.productId! } });
    } else if (gift.productId) {
      if (detected && detected.brand !== gift.network) {
        throw await refuse(invalid(`This gift is for ${gift.network!.toUpperCase()} numbers. Enter one on that network.`, 'phone', 'network_mismatch'), phoneHash);
      }
      product = await this.prisma.product.findUnique({ where: { id: gift.productId } });
    } else {
      const brand = detected?.brand ?? input.network;
      if (!brand) throw await refuse(invalid("We could not tell this number's network. Choose it.", 'network', 'network_required'), phoneHash);
      product = await this.productFor(store, gift, brand);
    }
    if (!product || !(await this.onSale(store, gift.resellerId, product))) {
      throw await refuse(new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'gift_unavailable', byEmail ? 'This gift card cannot be claimed right now.' : 'This gift cannot be claimed on this network right now.', byEmail ? undefined : 'network'), phoneHash);
    }

    const sealed = { claimerPhone: phone ? this.encryption().encrypt(phone) : null, claimerEmail: email ? this.encryption().encrypt(email) : null };
    const taken = await this.prisma.gift.updateMany({ where: { id: gift.id, status: 'open', needsMinor: null, expiresAt: { gt: new Date() } }, data: { status: 'claiming', claimerId: customer?.id ?? null, ...sealed } });
    if (taken.count !== 1) throw await refuse(conflict('gift_already_claimed', 'This gift has already been claimed.'), phoneHash);

    let checkoutId: string;
    try {
      const checkout = await this.checkout.claimGift({
        giftId: gift.id,
        store,
        senderId: gift.senderId,
        sellerId: gift.resellerId,
        mode: gift.mode,
        productId: product.id,
        faceValue: gift.faceValueMinor,
        recipient: byEmail ? { email: email! } : { phone: phone! },
        lockedMinor: gift.lockedMinor,
        currency: gift.currency,
        productName: product.name,
      });
      checkoutId = checkout.id;
    } catch (thrown) {
      // A product that cannot be supplied now is the gift's problem, told in the gift's words.
      const error =
        thrown instanceof ApiError && ['product_unavailable', 'category_unavailable', 'conversion_unavailable', 'insufficient_stock'].includes(thrown.code)
          ? new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'gift_unavailable', 'This gift cannot be claimed right now. Try again later.', field)
          : thrown instanceof ApiError && thrown.code === 'gift_price_changed'
            ? conflict('gift_needs_funds', 'This gift is being updated by its sender. Try again later.')
            : thrown;
      // Paid but the order was not placed (an unexpected error): the checkout job places it and the gift settles then.
      const paid = await this.prisma.checkout.findFirst({ where: { giftId: gift.id, status: 'paid' } });
      if (paid) {
        await this.prisma.gift.updateMany({ where: { id: gift.id, status: 'claiming', checkoutId: null }, data: { checkoutId: paid.id } });
        throw error;
      }
      // Nothing was taken: the gift is open again for another try.
      await this.prisma.gift.updateMany({ where: { id: gift.id, status: 'claiming', checkoutId: null }, data: { status: 'open', claimerId: null, claimerPhone: null, claimerEmail: null } });
      if (error instanceof ApiError) {
        await refuse(error, phoneHash);
        if (error.code === 'gift_needs_funds') await this.needsFunds(gift, store, product);
      }
      throw error;
    }
    const settled = await this.prisma.checkout.findUniqueOrThrow({ where: { id: checkoutId } });
    const failed = settled.status === 'refunded' || settled.status === 'refund_pending';
    await this.prisma.giftClaim.create({ data: { giftId: gift.id, customerId: customer?.id ?? null, phoneHash, addressHash, outcome: failed ? 'failed' : 'claimed', checkoutId } });
    await this.prisma.gift.updateMany({ where: { id: gift.id, checkoutId: null, status: 'claiming' }, data: { checkoutId } });
    return { ...(await this.view(token, customer)), phone, email };
  }

  /**
   * The price is now more than the gift locked: how much more (with the cushion) is kept on the gift, which waits for
   * its sender to add it or cancel, and they are told (once a day).
   */
  private async needsFunds(gift: Gift, store: Store & { reseller: { house: boolean } }, product: Product) {
    try {
      const limits = await this.limits(await this.marketOf(gift));
      const lock = await this.lockFor(gift.resellerId, gift.mode, store, product, gift.country, Number(gift.faceValueMinor), gift.kind === 'gift_card' ? BigInt(limits.priceCushionBps) : null);
      const needed = lock.amount - gift.lockedMinor;
      if (lock.currency !== gift.currency || needed <= 0n) return;
      await this.prisma.gift.updateMany({ where: { id: gift.id, status: 'open' }, data: { needsMinor: needed } });
      await this.inbox.customer({ customerId: gift.senderId, storeId: gift.storeId }, 'customer.gift.needs_funds', {
        subject: `${gift.id}:needs:${new Date().toISOString().slice(0, 10)}`,
        title: 'Your gift needs a little more',
        body: `The price of your ${await this.describe(gift)} gift has gone up since you sent it. Add ${formatMoney(needed, gift.currency)} so it can be claimed, or cancel it.`,
        link: `/account/gifts/${gift.id}`,
        mode: gift.mode,
      });
    } catch (error) {
      this.logger.warn({ err: error, giftId: gift.id }, 'Gift price could not be worked out again');
    }
  }

  /** The country's airtime product on sale for a network, taking the gift's amount. */
  private async productFor(store: Store & { reseller: { house: boolean } }, gift: Gift, brand: string) {
    const rows = await this.prisma.product.findMany({ where: { category: 'airtime', country: gift.country, brand, active: true, denominationType: 'range' }, orderBy: { key: 'asc' } });
    for (const row of rows) {
      if (gift.faceValueMinor < (row.minValueMinor ?? 1n) || gift.faceValueMinor > (row.maxValueMinor ?? gift.faceValueMinor)) continue;
      if (await this.onSale(store, gift.resellerId, row)) return row;
    }
    return null;
  }

  /**
   * A claim's checkout settled. Delivered: the gift is claimed and what the lock still holds goes back to the sender.
   * Failed: the price is already back in the lock; the gift reopens, or ends after `maxClaimFailures`.
   */
  private async settled(giftId: string, checkoutId: string, outcome: 'completed' | 'failed') {
    const gift = await this.prisma.gift.findUnique({ where: { id: giftId } });
    const checkout = await this.prisma.checkout.findUnique({ where: { id: checkoutId } });
    if (!gift || !checkout) return;
    const recipient = { customerId: gift.senderId, storeId: gift.storeId };
    const phone = gift.claimerPhone ? this.encryption().decrypt(gift.claimerPhone) : null;
    // A gift card's claimer is shown to its sender masked (the plan: their number in full, an email masked).
    const who = phone ?? (gift.claimerEmail ? maskEmail(this.encryption().decrypt(gift.claimerEmail)) : null);
    // Worked out only once the gift has moved on, so settling waits for nothing else.
    const what = () => this.describe(gift);
    if (outcome === 'completed') {
      const rest = gift.lockedMinor - checkout.amountMinor;
      const entry = rest > 0n ? await this.unlockEntry(gift, rest, 'Gift claimed: the rest back to your wallet') : null;
      const done = await this.prisma.$transaction(async tx => {
        const claimed = await tx.gift.updateMany({ where: { id: giftId, status: 'claiming' }, data: { status: 'claimed', checkoutId, claimedAt: new Date(), endedAt: new Date(), failureReason: null } });
        if (claimed.count === 1 && entry) await this.ledger.write(tx, entry);
        return claimed.count === 1;
      });
      if (done) {
        await this.inbox.customer(recipient, 'customer.gift.claimed', {
          subject: `${giftId}:claimed`,
          title: 'Your gift was claimed',
          body: `Your ${await what()} gift was claimed${who ? ` by ${who}` : ''} and delivered.`,
          link: `/account/gifts/${giftId}`,
          mode: gift.mode,
        });
      }
      return;
    }
    const failures = gift.claimFailures + 1;
    const reason =
      gift.kind === 'gift_card' ? 'The gift card could not be sent. Try again.' : `The ${gift.kind === 'data' ? 'data' : 'airtime'} could not be sent to that number. Try another number.`;
    if (failures >= maxClaimFailures) {
      await this.prisma.gift.updateMany({ where: { id: giftId, status: 'claiming' }, data: { claimFailures: failures } });
      if (await this.end({ ...gift, claimFailures: failures }, 'failed', 'claiming', 'The gift could not be delivered.')) {
        await this.inbox.customer(recipient, 'customer.gift.failed', {
          subject: `${giftId}:failed`,
          title: 'Your gift could not be delivered',
          body: `Your ${await what()} gift could not be delivered after ${failures} tries, so ${formatMoney(gift.lockedMinor, gift.currency)} is back in your wallet.`,
          link: `/account/gifts/${giftId}`,
          mode: gift.mode,
        });
      }
      return;
    }
    await this.prisma.gift.updateMany({ where: { id: giftId, status: 'claiming' }, data: { status: 'open', claimFailures: failures, checkoutId: null, failureReason: reason } });
  }

  // -- The job ------------------------------------------------------------------------------------------------------

  /** The hourly `gifts` job: gifts not claimed in time end, their money back with the sender. Safe to run twice. */
  async job(now = new Date()) {
    const due = await this.prisma.gift.findMany({ where: { status: 'open', expiresAt: { lte: now } }, take: 200 });
    let expired = 0;
    for (const gift of due) {
      try {
        if (!(await this.end(gift, 'expired'))) continue;
        expired += 1;
        await this.inbox.customer({ customerId: gift.senderId, storeId: gift.storeId }, 'customer.gift.expired', {
          subject: `${gift.id}:expired`,
          title: 'Your gift was not claimed',
          body: `Nobody claimed your ${await this.describe(gift)} gift in time, so ${formatMoney(gift.lockedMinor, gift.currency)} is back in your wallet.`,
          link: `/account/gifts/${gift.id}`,
          mode: gift.mode,
        });
      } catch (error) {
        this.logger.error({ err: error, giftId: gift.id }, 'Gift not expired');
      }
    }
    return { expired };
  }

  // -- Admins -------------------------------------------------------------------------------------------------------

  async adminList(query: { status?: string; q?: string; limit?: number; starting_after?: string }) {
    const limit = query.limit ?? 50;
    const number = query.q?.match(/^G-?0*(\d+)$/i)?.[1];
    const rows = await this.prisma.gift.findMany({
      where: { ...(query.status ? { status: query.status } : {}), ...(number ? { number: Number(number) } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.starting_after ? { cursor: { id: query.starting_after }, skip: 1 } : {}),
    });
    return { object: 'list' as const, data: rows.slice(0, limit).map(row => this.presentAdmin(row)), has_more: rows.length > limit };
  }

  async adminGet(id: string) {
    const gift = await this.prisma.gift.findUnique({ where: { id } });
    if (!gift) throw notFound();
    const claims = await this.prisma.giftClaim.findMany({ where: { giftId: id }, orderBy: { createdAt: 'asc' } });
    return {
      ...this.presentAdmin(gift),
      claims: claims.map(claim => ({ id: claim.id, customer_id: claim.customerId, outcome: claim.outcome, code: claim.code, checkout_id: claim.checkoutId, created_at: claim.createdAt.toISOString() })),
    };
  }

  async adminCancel(adminId: string, id: string, reason: string) {
    const gift = await this.prisma.gift.findUnique({ where: { id } });
    if (!gift) throw notFound();
    if (!(await this.end(gift, 'cancelled', 'open', reason))) throw conflict('gift_not_open', gift.status === 'claiming' ? 'This gift is being claimed right now.' : 'This gift has already ended.');
    await this.audit.record({ actorId: adminId, action: 'gift.cancelled', targetType: 'gift', targetId: id, before: { status: gift.status }, after: { status: 'cancelled', reason } });
    await this.inbox.customer({ customerId: gift.senderId, storeId: gift.storeId }, 'customer.gift.expired', {
      subject: `${gift.id}:cancelled`,
      title: 'Your gift was cancelled',
      body: `We cancelled your ${await this.describe(gift)} gift, so ${formatMoney(gift.lockedMinor, gift.currency)} is back in your wallet.`,
      link: `/account/gifts/${gift.id}`,
      mode: gift.mode,
    });
    return this.adminGet(id);
  }

  async adminSettings(country: string) {
    const code = country.toUpperCase();
    if (!(await this.prisma.country.findUnique({ where: { code } }))) throw notFound();
    return presentSettings(code, await this.limits(code));
  }

  async updateSettings(adminId: string, country: string, input: Partial<{ max_open_per_sender: number; max_gift: number | null; max_locked: number | null; max_per_day: number; default_expiry_days: number; max_expiry_days: number; claims_per_phone_day: number; claims_per_address_day: number; price_cushion_bps: number }>) {
    const code = country.toUpperCase();
    if (!(await this.prisma.country.findUnique({ where: { code } }))) throw notFound();
    const before = await this.limits(code);
    const next: Settings = {
      maxOpenPerSender: input.max_open_per_sender ?? before.maxOpenPerSender,
      maxGiftMinor: input.max_gift === undefined ? before.maxGiftMinor : input.max_gift === null ? null : BigInt(input.max_gift),
      maxLockedMinor: input.max_locked === undefined ? before.maxLockedMinor : input.max_locked === null ? null : BigInt(input.max_locked),
      maxPerDay: input.max_per_day ?? before.maxPerDay,
      defaultExpiryDays: input.default_expiry_days ?? before.defaultExpiryDays,
      maxExpiryDays: input.max_expiry_days ?? before.maxExpiryDays,
      claimsPerPhoneDay: input.claims_per_phone_day ?? before.claimsPerPhoneDay,
      claimsPerAddressDay: input.claims_per_address_day ?? before.claimsPerAddressDay,
      priceCushionBps: input.price_cushion_bps ?? before.priceCushionBps,
    };
    if (next.defaultExpiryDays > next.maxExpiryDays) throw invalid('The default expiry cannot be longer than the longest.', 'default_expiry_days');
    await this.prisma.giftSetting.upsert({ where: { country: code }, create: { country: code, ...next }, update: next });
    await this.audit.record({ actorId: adminId, action: 'gift.settings_changed', targetType: 'country', targetId: code, before: presentSettings(code, before), after: presentSettings(code, next) });
    return presentSettings(code, next);
  }

  // -- Presenting ---------------------------------------------------------------------------------------------------

  /** The sender's view, with the link (theirs to share). */
  present(gift: Gift, store: Pick<Store, 'subdomain'>, productName: string | null = null) {
    return {
      object: 'gift' as const,
      id: gift.id,
      number: giftNumber(gift.number),
      mode: gift.mode,
      kind: gift.kind,
      visibility: gift.visibility,
      status: this.status(gift),
      country: gift.country,
      network: gift.network,
      product_id: gift.productId,
      product_name: productName,
      face_value: minor(gift.faceValueMinor),
      face_currency: gift.faceCurrency,
      locked: minor(gift.lockedMinor),
      currency: gift.currency,
      /** The price went past what is locked: add this much (`POST …/add-funds`) or cancel. */
      needs: gift.status === 'open' && gift.needsMinor !== null ? minor(gift.needsMinor) : null,
      message: gift.message,
      sender_name: gift.senderName,
      recipient_email: gift.recipientEmail,
      url: this.linkFor(store, this.encryption().decrypt(gift.tokenSealed)),
      expires_at: gift.expiresAt.toISOString(),
      claimed_at: gift.claimedAt?.toISOString() ?? null,
      claimed_by:
        gift.status === 'claimed' && gift.claimerPhone
          ? { phone: this.encryption().decrypt(gift.claimerPhone), email: null }
          : gift.status === 'claimed' && gift.claimerEmail
            ? { phone: null, email: maskEmail(this.encryption().decrypt(gift.claimerEmail)) }
            : null,
      claim_failures: gift.claimFailures,
      failure_reason: gift.failureReason,
      created_at: gift.createdAt.toISOString(),
    };
  }

  /** Admins: never the link (it is the gift's value) nor the claimer's number. */
  private presentAdmin(gift: Gift) {
    return {
      object: 'gift' as const,
      id: gift.id,
      number: giftNumber(gift.number),
      mode: gift.mode,
      kind: gift.kind,
      visibility: gift.visibility,
      status: this.status(gift),
      store_id: gift.storeId,
      reseller_id: gift.resellerId,
      sender_id: gift.senderId,
      claimer_id: gift.claimerId,
      country: gift.country,
      network: gift.network,
      face_value: minor(gift.faceValueMinor),
      face_currency: gift.faceCurrency,
      locked: minor(gift.lockedMinor),
      currency: gift.currency,
      checkout_id: gift.checkoutId,
      claim_failures: gift.claimFailures,
      failure_reason: gift.failureReason,
      expires_at: gift.expiresAt.toISOString(),
      claimed_at: gift.claimedAt?.toISOString() ?? null,
      ended_at: gift.endedAt?.toISOString() ?? null,
      created_at: gift.createdAt.toISOString(),
    };
  }

  /** On the store it was sent from: bitocard.com, or the reseller's subdomain. */
  private linkFor(store: Pick<Store, 'subdomain'>, token: string) {
    const base = new URL(this.integrations.config.STOREFRONT_URL);
    const host = store.subdomain && store.subdomain !== 'bitocard' ? `${store.subdomain}.${base.host}` : base.host;
    return `${base.protocol}//${host}/g/${token}`;
  }
}

const settingsOf = (row: GiftSetting): Settings => ({
  maxOpenPerSender: row.maxOpenPerSender,
  maxGiftMinor: row.maxGiftMinor,
  maxLockedMinor: row.maxLockedMinor,
  maxPerDay: row.maxPerDay,
  defaultExpiryDays: row.defaultExpiryDays,
  maxExpiryDays: row.maxExpiryDays,
  claimsPerPhoneDay: row.claimsPerPhoneDay,
  claimsPerAddressDay: row.claimsPerAddressDay,
  priceCushionBps: row.priceCushionBps,
});

const presentSettings = (country: string, settings: Settings) => ({
  object: 'gift_settings' as const,
  country,
  max_open_per_sender: settings.maxOpenPerSender,
  max_gift: settings.maxGiftMinor === null ? null : minor(settings.maxGiftMinor),
  max_locked: settings.maxLockedMinor === null ? null : minor(settings.maxLockedMinor),
  max_per_day: settings.maxPerDay,
  default_expiry_days: settings.defaultExpiryDays,
  max_expiry_days: settings.maxExpiryDays,
  claims_per_phone_day: settings.claimsPerPhoneDay,
  claims_per_address_day: settings.claimsPerAddressDay,
  price_cushion_bps: settings.priceCushionBps,
});

