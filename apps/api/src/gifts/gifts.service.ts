import { createHmac } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { NetworkDetectionService } from '../catalogue/network-detection.service.js';
import { QuotesService } from '../catalogue/quotes.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { CustomerWalletsService } from '../checkout/customer-wallets.js';
import { StoreSellers } from '../checkout/store-sellers.js';
import { numericCode, randomToken, sameDigest, sha256 } from '../common/crypto.js';
import { Encryption } from '../common/encryption.js';
import { ApiError } from '../common/errors/api-error.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { type Gift, type GiftSetting, type LedgerMode, Prisma, type Product, type Store } from '../generated/prisma/client.js';
import { IdentityService } from '../identity/identity.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { WalletService } from '../ledger/wallet.service.js';
import { minor } from '../ledger/mode.js';
import { InboxService } from '../notifications/inbox.service.js';
import { rankedSmsProviders } from '../notifications/sms-providers.js';
import { SmsService } from '../notifications/sms.service.js';
import { formatMoney } from '../notifications/templates.js';
import { maskEmail } from '../orders/order-access.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { templateSells } from '../stores/templates.js';
import type { EventType } from '../webhooks/events.js';
import { EventsService } from '../webhooks/events.service.js';
import { GiftBackgroundsService } from './backgrounds.js';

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
/** A giveaway: a gift more than one person may claim. */
export const isGiveaway = (gift: Pick<Gift, 'claimLimit'>) => gift.claimLimit > 1;
/**
 * A gift card giveaway: claimed to an email address (any number of which anyone can make), so its claimer also gives
 * their mobile number, confirmed by a texted code, and each number claims once.
 */
export const confirmsNumber = (gift: Pick<Gift, 'claimLimit' | 'kind'>) => isGiveaway(gift) && gift.kind === 'gift_card';
/** Codes texted to claim a gift card giveaway: their lifetime, tries, one a minute, and how many a number gets a day. */
const claimCodeLifetimeMs = 10 * 60 * 1000;
const claimCodeAttempts = 5;
const claimCodeEveryMs = 60 * 1000;
const claimCodesPerNumberDay = 5;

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
  /** Giveaways: the most claims one may allow. */
  maxGiveawayClaims: 100,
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
  /** The name or brand the gift is from, shown in place of the sender's own name (first name and initial) when given. */
  from_name?: string;
  expires_in_days?: number;
  recipient_email?: string;
  preview?: boolean;
  expected_amount?: number;
  terms_version?: string;
  /** A giveaway: how many people may claim it (2 or more; each number, email and account once). */
  claims?: number;
  /** A banner the sender uploaded, drawn behind the card. */
  background_id?: string;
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

/** A gift's own "From" (a name or a brand, 2 to 40 characters): what is wrong with it, or null. Never links, numbers or codes. */
export function giftFromProblem(name: string) {
  const from = name.trim();
  if (from.length < 2 || from.length > 40) return 'The name it is from must be 2 to 40 characters.';
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&'’!-]*$/u.test(from)) return "The name it is from can hold letters, numbers, spaces and . , & ' ! - only.";
  const problem = giftMessageProblem(from);
  return problem ? problem.replace('A gift message', 'The name it is from') : null;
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
    private readonly orders: OrdersService,
    private readonly resellerWallets: WalletService,
    private readonly events: EventsService,
    private readonly backgrounds: GiftBackgroundsService,
    private readonly sms: SmsService,
  ) {}

  onModuleInit() {
    this.checkout.onGift({ settled: (giftId, checkoutId, outcome) => this.settled(giftId, checkoutId, outcome) });
    this.orders.onGiftOrder({ settled: (giftId, orderId, outcome) => this.orderSettled(giftId, orderId, outcome) });
  }

  /**
   * What a gift's webhook events need, read before its transaction: whether its seller is a reseller (BitoCard's own
   * house accounts have no endpoints) and the product's name for the payload.
   */
  private async eventContext(gift: Pick<Gift, 'resellerId' | 'productId'>) {
    const seller = await this.prisma.reseller.findUnique({ where: { id: gift.resellerId }, select: { house: true } });
    return { send: Boolean(seller && !seller.house), productName: (await this.productNames([gift])).get(gift.productId ?? '') ?? null };
  }

  /** Records a gift's event in the transaction that changed it (`gift.created`, `gift.claimed`…), from its row as it now is. */
  private async recordEvent(tx: Prisma.TransactionClient, giftId: string, type: EventType, context: { send: boolean; productName: string | null }) {
    if (!context.send) return;
    const row = await tx.gift.findUniqueOrThrow({ where: { id: giftId } });
    await this.events.record(tx, { resellerId: row.resellerId, storeId: row.storeId, mode: row.mode, type, object: this.presentSummary(row, context.productName) });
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
    const claims = input.claims ?? 1;
    if (claims > 1 && input.recipient_email) throw invalid('A giveaway is for many people: it cannot be for one email address.', 'recipient_email');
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
    const fromName = input.from_name?.trim().replace(/\s+/g, ' ') || null;
    if (fromName && giftFromProblem(fromName)) throw invalid(giftFromProblem(fromName)!, 'from_name');
    const backgroundUrl = await this.backgrounds.urlFor(customer, input.background_id);
    const limits = await this.limits(seller.country!);
    const days = input.expires_in_days ?? limits.defaultExpiryDays;
    if (days < 1 || days > limits.maxExpiryDays) throw invalid(`A gift can last from 1 to ${limits.maxExpiryDays} days.`, 'expires_in_days');

    if (claims > limits.maxGiveawayClaims) throw invalid(`A giveaway can have at most ${limits.maxGiveawayClaims} claims.`, 'claims');
    // Each claimer of a gift card giveaway confirms their number by a texted code: none can be sent, none can be made.
    if (claims > 1 && input.kind === 'gift_card' && !(await this.textsCodes(seller.country!))) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'giveaway_unavailable', 'Gift card giveaways are not available in your country yet. Send a gift card to one person instead.', 'claims');
    }
    const unit = await this.lockFor(seller.id, mode, store, product, country, amount, input.kind === 'gift_card' ? BigInt(limits.priceCushionBps) : null);
    if (limits.maxGiftMinor !== null && unit.amount > limits.maxGiftMinor) throw invalid(`A gift can be at most ${formatMoney(limits.maxGiftMinor, unit.currency)}.`, 'amount', 'gift_too_large');
    // A giveaway locks the most each claim may cost, once for every claim.
    const lock = { ...unit, amount: unit.amount * BigInt(claims) };
    const expiresAt = new Date(Date.now() + days * day);
    if (input.preview) {
      return {
        object: 'gift_preview' as const,
        amount: minor(lock.amount),
        currency: lock.currency,
        face_value: amount,
        face_currency: lock.faceCurrency,
        claims,
        per_claim: minor(unit.amount),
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
      description: claims > 1 ? `Giveaway of ${formatMoney(BigInt(amount), lock.faceCurrency)} ${product?.name ?? 'airtime'} for ${claims} people` : `Gift of ${formatMoney(BigInt(amount), lock.faceCurrency)} ${product?.name ?? 'airtime'}`,
      metadata: { gift_id: id },
      lines: [
        { account: { kind: 'customer_wallet', currency: lock.currency, customerId: customer.id }, debit: lock.amount },
        { account: { kind: 'customer_wallet_locked', currency: lock.currency, customerId: customer.id }, credit: lock.amount },
      ],
    });
    const context = await this.eventContext({ resellerId: seller.id, productId: product?.id ?? null });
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
            claimLimit: claims,
            unitLockMinor: claims > 1 ? unit.amount : null,
            currency: lock.currency,
            message: input.message?.trim() || null,
            backgroundUrl,
            senderName: fromName ?? senderNameOf(customer.name),
            recipientEmail: input.recipient_email?.trim().toLowerCase() || null,
            tokenHash: sha256(token),
            tokenSealed: this.encryption().encrypt(token),
            termsVersion: giftTermsVersion,
            expiresAt,
          },
        });
        await this.ledger.write(tx, entry);
        await this.recordEvent(tx, id, 'gift.created', context);
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'insufficient_funds') throw short();
      throw error;
    }
    this.events.committed();
    return this.present(await this.prisma.gift.findUniqueOrThrow({ where: { id } }), store, product?.name ?? null);
  }

  /**
   * What a gift locks (a reseller's own, `store` null: what its order will cost them): one product's price now; for "any network", the dearest of the country's airtime products on
   * sale that take the amount. Plus a cushion: gift cards always (`cushionBps`, sold by a rate that moves), anything else
   * when paid in another currency than the face value.
   */
  private async lockFor(sellerId: string, mode: LedgerMode, store: (Store & { reseller: { house: boolean } }) | null, product: Product | null, country: string, amount: number, cushionBps: bigint | null = null) {
    const candidates = product
      ? [product]
      : (await this.prisma.product.findMany({ where: { category: 'airtime', country, active: true }, orderBy: { key: 'asc' } })).filter(
          item => item.denominationType === 'range' && BigInt(amount) >= (item.minValueMinor ?? 1n) && BigInt(amount) <= (item.maxValueMinor ?? BigInt(amount)),
        );
    let best: { amount: bigint; currency: string; faceCurrency: string } | null = null;
    let refusal: unknown = null;
    for (const candidate of candidates) {
      if (!product && !(store ? await this.onSale(store, sellerId, candidate) : candidate.active)) continue;
      try {
        // A reseller's own gift (no store) holds what their order will cost them: wholesale and tax.
        const estimate = await this.quotes.estimate(sellerId, mode, candidate.id, amount, { wholesale: !store });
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

  /** A gift's product can be claimed: on sale at its store, or for a reseller's own gift, sold at all (their API sells every listed product). */
  private async giftOnSale(gift: Pick<Gift, 'source' | 'resellerId'>, store: Store & { reseller: { house: boolean } }, product: Product) {
    return gift.source === 'api' ? product.active : this.onSale(store, gift.resellerId, product);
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
    if (!(await this.end(gift, 'cancelled'))) throw this.notEnded(gift);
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
    if (gift.needsMinor === null || isGiveaway(gift)) throw conflict('gift_funded', 'This gift needs nothing more.');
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

  /** Why a gift could not be ended now. */
  private notEnded(gift: Gift) {
    if (isGiveaway(gift) && gift.status === 'open' && gift.claimsUsed > gift.claimsDelivered) return conflict('gift_claims_in_progress', 'Some claims are being delivered right now. Try again in a few minutes.');
    return conflict('gift_not_open', gift.status === 'claiming' ? 'This gift is being claimed right now.' : 'This gift has already ended.');
  }

  /**
   * Ends an open gift (cancelled, expired, failed): claimed on its status, so only one run ends it, and its whole lock
   * goes back to the sender's wallet in the same transaction.
   */
  private async end(gift: Gift, status: 'cancelled' | 'expired' | 'failed', fromStatus: string = 'open', reason?: string) {
    const description = status === 'cancelled' ? 'Gift cancelled' : status === 'expired' ? 'Gift not claimed in time' : 'Gift could not be delivered';
    // A store customer's gift unlocks its money in the same transaction; a reseller's own releases its hold just after.
    const entry = gift.source === 'store' && gift.lockedMinor > 0n ? await this.unlockEntry(gift, gift.lockedMinor, description) : null;
    const context = await this.eventContext(gift);
    const ended = await this.prisma.$transaction(async tx => {
      // A giveaway ends only with no claim on its way (one failing would put its price back in the lock), and unlocks what
      // the lock holds now (claimed on it, so a claim delivered meanwhile is never unlocked twice).
      const giveaway = isGiveaway(gift) ? { claimsUsed: gift.claimsDelivered, claimsDelivered: gift.claimsDelivered, lockedMinor: gift.lockedMinor } : {};
      const claimed = await tx.gift.updateMany({ where: { id: gift.id, status: fromStatus, ...giveaway }, data: { status, endedAt: new Date(), ...(reason ? { failureReason: reason } : {}) } });
      if (claimed.count !== 1) return false;
      if (entry) await this.ledger.write(tx, entry);
      await this.recordEvent(tx, gift.id, `gift.${status}`, context);
      return true;
    });
    if (!ended) return false;
    this.events.committed();
    await this.releaseApiHold(gift.id, description);
    return true;
  }

  /**
   * A reseller's own gift that has ended, or whose claim placed its order: its hold goes back to their wallet (once;
   * the gifts job repeats anything this missed).
   */
  private async releaseApiHold(giftId: string, description: string) {
    const gift = await this.prisma.gift.findUnique({ where: { id: giftId }, select: { source: true, holdId: true } });
    if (gift?.source !== 'api' || !gift.holdId) return;
    await this.resellerWallets.releaseHold(gift.holdId, description);
    await this.prisma.gift.updateMany({ where: { id: giftId, holdId: gift.holdId }, data: { holdId: null } });
  }

  /** Holds a reseller's own gift's money again from their wallet (its claim failed); null when the wallet cannot cover it. */
  private async rehold(gift: Gift, reference: string) {
    try {
      return await this.resellerWallets.hold({ resellerId: gift.resellerId, mode: gift.mode, amount: gift.lockedMinor, reference, description: `Gift ${giftNumber(gift.number)} waiting to be claimed again` });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'insufficient_funds') return null;
      throw error;
    }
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
        { account: { kind: 'customer_wallet_locked', currency: gift.currency, customerId: gift.senderId! }, debit: amount },
        { account: { kind: 'customer_wallet', currency: gift.currency, customerId: gift.senderId! }, credit: amount },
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
    const mine = Boolean(customer && gift.source === 'store' && (customer.id === gift.claimerId || customer.id === gift.senderId));
    const product = gift.productId ? await this.prisma.product.findUnique({ where: { id: gift.productId }, select: { name: true, brand: true } }) : null;
    const yours =
      isGiveaway(gift) && customer && gift.source === 'store'
        ? await this.prisma.giftClaim.findFirst({ where: { giftId: gift.id, customerId: customer.id, outcome: { in: ['held', 'delivered'] } }, select: { outcome: true } })
        : null;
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
      /** The sender's banner behind the card, or null (the store's colours). */
      background_url: gift.backgroundUrl,
      // The store's brand for the card and page: its name, logo and colour (a reseller's, never BitoCard's on their store).
      store: { name: store.name, subdomain: this.claimSubdomain(gift, store), logo_url: store.logoUrl, color: store.primaryColor },
      expires_at: gift.expiresAt.toISOString(),
      claimed_at: gift.claimedAt?.toISOString() ?? null,
      /** Only to the person who claimed it (or sent it): the number it went to. */
      claimed_by_you: Boolean(customer && customer.id === gift.claimerId) || Boolean(yours),
      /** A giveaway: how many may claim it, how many places are left and how many were delivered. Null for one person's gift. */
      giveaway: this.giveawayOf(gift),
      /** A gift card giveaway: the claimer also gives their mobile number, confirmed by a code (`POST …/claim/:token/code`). */
      confirm_number: confirmsNumber(gift),
      /** Where that number must be from (the giveaway's market); null when none is asked. */
      number_country: confirmsNumber(gift) ? await this.marketOf(gift) : null,
      phone: mine && gift.claimerPhone ? this.encryption().decrypt(gift.claimerPhone) : null,
      /** Gift cards: where the code was emailed, to the one who claimed it (masked to the sender). */
      email: gift.claimerEmail && customer ? (customer.id === gift.claimerId ? this.encryption().decrypt(gift.claimerEmail) : customer.id === gift.senderId ? maskEmail(this.encryption().decrypt(gift.claimerEmail)) : null) : null,
      /** The price moved past what was locked: waiting for the sender. */
      needs_funds: gift.status === 'open' && gift.needsMinor !== null,
      // A generic sentence (never who or why in detail): an anonymous claimer of a public gift needs it too.
      failure_reason: gift.status === 'open' ? gift.failureReason : null,
    };
  }

  private giveawayOf(gift: Gift) {
    if (!isGiveaway(gift)) return null;
    return {
      claims: gift.claimLimit,
      left: gift.status === 'open' ? Math.max(0, gift.claimLimit - gift.claimsUsed) : 0,
      delivered: gift.claimsDelivered,
      per_claim: gift.unitLockMinor === null ? null : minor(gift.unitLockMinor),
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
  async claim(
    signedIn: CustomerWithStore | null,
    token: string,
    input: { phone?: string; network?: string; email?: string; code?: string },
    from: { address: string | null; storeKey: string | null },
  ) {
    const gift = await this.byToken(token);
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: gift.storeId }, include: { reseller: true } });
    const customer = this.claimer(signedIn, gift, store, from.storeKey);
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
    if (gift.status === 'claimed' && isGiveaway(gift)) throw await refuse(conflict('gift_all_claimed', 'Everyone this giveaway was for has claimed it.'));
    if (gift.status === 'claimed' || gift.status === 'claiming') throw await refuse(conflict('gift_already_claimed', 'This gift has already been claimed.'));
    if (gift.status !== 'open' || gift.expiresAt <= new Date()) throw await refuse(conflict('gift_ended', 'This gift has ended.'));
    if (isGiveaway(gift)) {
      if (customer && customer.id === gift.senderId) throw await refuse(new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'own_gift', 'You cannot claim your own giveaway. Share its link instead.'));
      if (gift.claimsUsed >= gift.claimLimit) throw await refuse(conflict('gift_all_claimed', 'Everyone this giveaway was for has claimed it.'));
    }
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
    // Giveaways: each number once. Airtime and data go to the number itself; a gift card's claimer confirms theirs by code.
    let numberHash: string | null = byEmail ? null : phoneHash;
    let codeId: string | null = null;
    if (confirmsNumber(gift)) {
      const number = await this.giveawayNumber(gift, input.phone);
      if (!number.phone || !number.numberHash) throw await refuse(invalid(`Enter your mobile number from ${number.market}.`, 'phone'), phoneHash);
      numberHash = number.numberHash;
      if (await this.numberClaimed(gift.id, numberHash)) throw await refuse(conflict('giveaway_already_claimed', 'This number has already claimed from this giveaway.', 'phone'), phoneHash);
      try {
        codeId = await this.checkClaimCode(gift.id, numberHash, input.code);
      } catch (error) {
        throw error instanceof ApiError ? await refuse(error, phoneHash) : error;
      }
    } else if (isGiveaway(gift) && numberHash && (await this.numberClaimed(gift.id, numberHash))) {
      throw await refuse(conflict('giveaway_already_claimed', `This ${customer ? 'account or number' : 'number'} has already claimed from this giveaway.`, 'phone'), phoneHash);
    }
    const recent = await this.prisma.giftClaim.count({ where: { phoneHash, outcome: { in: ['claimed', 'held', 'delivered'] }, createdAt: { gte: new Date(Date.now() - day) } } });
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
    if (!product || !(await this.giftOnSale(gift, store, product))) {
      throw await refuse(new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'gift_unavailable', byEmail ? 'This gift card cannot be claimed right now.' : 'This gift cannot be claimed on this network right now.', byEmail ? undefined : 'network'), phoneHash);
    }

    if (isGiveaway(gift)) {
      const yours = await this.claimGiveaway(gift, store, customer, product, byEmail ? { email: email! } : { phone: phone! }, { phoneHash, numberHash, addressHash, field }, refuse);
      // The code did its work (the number holds its claim now): it cannot be used again.
      if (codeId) await this.prisma.giftClaimCode.updateMany({ where: { id: codeId, consumedAt: null }, data: { consumedAt: new Date() } });
      return { ...(await this.view(token, customer)), phone, email, your_claim: yours };
    }

    const sealed = { claimerPhone: phone ? this.encryption().encrypt(phone) : null, claimerEmail: email ? this.encryption().encrypt(email) : null };
    const taken = await this.prisma.gift.updateMany({ where: { id: gift.id, status: 'open', needsMinor: null, expiresAt: { gt: new Date() } }, data: { status: 'claiming', claimerId: customer?.id ?? null, ...sealed } });
    if (taken.count !== 1) throw await refuse(conflict('gift_already_claimed', 'This gift has already been claimed.'), phoneHash);

    if (gift.source === 'api') {
      const orderId = await this.claimApi(gift, product, byEmail ? { email: email! } : { phone: phone! }, field, error => refuse(error, phoneHash));
      const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { status: true } });
      await this.prisma.giftClaim.create({ data: { giftId: gift.id, customerId: null, phoneHash, addressHash, outcome: order?.status === 'failed' ? 'failed' : 'claimed' } });
      return { ...(await this.view(token, null)), phone, email };
    }

    let checkoutId: string;
    try {
      const checkout = await this.checkout.claimGift({
        giftId: gift.id,
        store,
        senderId: gift.senderId!,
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

  /** Who claims: the signed-in customer where they may, else nobody (anonymous); refuses what they may not claim. */
  private claimer(signedIn: CustomerWithStore | null, gift: Gift, store: Store, storeKey: string | null) {
    // A reseller's own gift is public and has no store account behind it: whoever claims it does so anonymously.
    const customer = gift.source === 'api' ? null : signedIn;
    // Customer accounts belong to one store: a gift is claimed at the store it was sent from (where its link is).
    if (customer ? gift.storeId !== customer.store.id : (storeKey ?? 'bitocard') !== this.claimSubdomain(gift, store)) throw notFound();
    if (!customer && gift.visibility === 'private') throw new ApiError(HttpStatus.UNAUTHORIZED, 'authentication_error', 'unauthenticated', 'Sign in to claim this gift.');
    if (customer && gift.visibility === 'private' && !customer.emailVerifiedAt) throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'email_not_verified', 'Confirm your email before claiming a gift.');
    if (customer && gift.recipientEmail && gift.recipientEmail !== customer.email.toLowerCase()) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'gift_not_for_you', 'This gift was sent to someone else. Sign in with the email it was sent to.');
    }
    return customer;
  }

  /** Whether a market can text codes (it has an SMS provider ranked). */
  private async textsCodes(country: string) {
    const row = await this.prisma.country.findUnique({ where: { code: country }, select: { smsProvider: true, smsProviders: true } });
    return Boolean(row && rankedSmsProviders(row).length);
  }

  /** A claimer's mobile number for a giveaway: a valid mobile of the giveaway's market (where it was sent from), in E.164. */
  private async giveawayNumber(gift: Gift, phone: string | undefined) {
    const market = await this.marketOf(gift);
    const e164 = this.detection.normalise(phone ?? '', market);
    return { market, phone: e164, numberHash: e164 ? this.hash('phone', e164) : null };
  }

  private claimCodeDigest(giftId: string, numberHash: string, code: string) {
    return sha256(`gift-claim:${giftId}:${numberHash}:${code}`);
  }

  /**
   * Texts a code to the number a gift card giveaway's claimer gives (each number claims a giveaway once, so it must be
   * theirs). One a minute per gift and number, five a day per number, and the market's claims a day per address.
   */
  async sendClaimCode(signedIn: CustomerWithStore | null, token: string, input: { phone?: string }, from: { address: string | null; storeKey: string | null }) {
    const gift = await this.byToken(token);
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: gift.storeId } });
    const customer = this.claimer(signedIn, gift, store, from.storeKey);
    if (!confirmsNumber(gift)) throw conflict('code_not_needed', 'This gift needs no code: claim it with your number or email address.');
    if (gift.status === 'claimed') throw conflict('gift_all_claimed', 'Everyone this giveaway was for has claimed it.');
    if (gift.status !== 'open' || gift.expiresAt <= new Date()) throw conflict('gift_ended', 'This gift has ended.');
    if (gift.claimsUsed >= gift.claimLimit) throw conflict('gift_all_claimed', 'Everyone this giveaway was for has claimed it.');
    if (customer && customer.id === gift.senderId) throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'own_gift', 'You cannot claim your own giveaway. Share its link instead.');
    const { market, phone, numberHash } = await this.giveawayNumber(gift, input.phone);
    if (!phone || !numberHash) throw invalid(`Enter a mobile number from ${market}.`, 'phone');
    if (await this.numberClaimed(gift.id, numberHash)) throw conflict('giveaway_already_claimed', 'This number has already claimed from this giveaway.', 'phone');

    const tooMany = (message: string) => new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'code_limit', message, 'phone');
    const since = (ms: number) => new Date(Date.now() - ms);
    const latest = await this.prisma.giftClaimCode.findFirst({ where: { giftId: gift.id, numberHash }, orderBy: { createdAt: 'desc' } });
    if (latest && latest.createdAt > since(claimCodeEveryMs)) throw tooMany('A code was just sent to this number. Wait a minute before asking for another.');
    if ((await this.prisma.giftClaimCode.count({ where: { numberHash, createdAt: { gte: since(day) } } })) >= claimCodesPerNumberDay) {
      throw tooMany('This number has been sent as many codes as it can today. Try again tomorrow.');
    }
    const addressHash = from.address ? this.hash('address', from.address) : null;
    const limits = await this.limits(market);
    if (addressHash && (await this.prisma.giftClaimCode.count({ where: { addressHash, createdAt: { gte: since(day) } } })) >= limits.claimsPerAddressDay) {
      throw tooMany('Too many codes sent from here today. Try again tomorrow.');
    }

    const code = numericCode();
    const expiresAt = new Date(Date.now() + claimCodeLifetimeMs);
    const [, row] = await this.prisma.$transaction([
      this.prisma.giftClaimCode.updateMany({ where: { giftId: gift.id, numberHash, consumedAt: null }, data: { consumedAt: new Date() } }),
      this.prisma.giftClaimCode.create({ data: { giftId: gift.id, numberHash, addressHash, codeHash: this.claimCodeDigest(gift.id, numberHash, code), expiresAt } }),
    ]);
    try {
      await this.sms.sendForCountry(market, { to: phone, text: `Your code to claim your gift from ${store.name} is ${code}. It expires in 10 minutes. Never share it.` });
    } catch (error) {
      await this.prisma.giftClaimCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
      throw error;
    }
    return { object: 'gift_claim_code' as const, phone, expires_at: expiresAt.toISOString() };
  }

  /** Whether a number holds a claim of a giveaway (on its way or delivered). */
  private async numberClaimed(giftId: string, numberHash: string) {
    return Boolean(await this.prisma.giftClaim.findFirst({ where: { giftId, numberHash, outcome: { in: ['held', 'delivered'] } }, select: { id: true } }));
  }

  /** Checks the code texted to a number (each try counted first, so parallel guesses never get more than five). */
  private async checkClaimCode(giftId: string, numberHash: string, code: string | undefined) {
    if (!code || !/^\d{6}$/.test(code)) throw invalid('Enter the 6-digit code we texted to your number.', 'code', code ? 'code_invalid' : 'parameter_missing');
    const record = await this.prisma.giftClaimCode.findFirst({ where: { giftId, numberHash, consumedAt: null }, orderBy: { createdAt: 'desc' } });
    if (!record || record.expiresAt <= new Date()) throw invalid('This code has expired. Ask for a new one.', 'code', 'code_expired');
    const tried = await this.prisma.giftClaimCode.updateMany({ where: { id: record.id, consumedAt: null, attempts: { lt: claimCodeAttempts } }, data: { attempts: { increment: 1 } } });
    if (tried.count !== 1) throw invalid('Too many wrong codes. Ask for a new one.', 'code', 'code_expired');
    if (!sameDigest(record.codeHash, this.claimCodeDigest(giftId, numberHash, code))) throw invalid('That code is not right. Check it and try again.', 'code', 'code_invalid');
    return record.id;
  }

  /**
   * One claim of a giveaway: the claimer's row is written first (`held`: a partial unique index lets each number, email
   * and account hold one per giveaway), then a place is taken in one conditional update, then the claim is an ordinary
   * checkout paid from the sender's lock, at most what was locked for each. Anything refused gives the place back.
   * Returns where the claim stands: `delivered`, `on_its_way` or `failed`.
   */
  private async claimGiveaway(
    gift: Gift,
    store: Store & { reseller: { house: boolean } },
    customer: CustomerWithStore | null,
    product: Product,
    recipient: { phone: string } | { email: string },
    hashes: { phoneHash: string; numberHash: string | null; addressHash: string | null; field: string },
    refuse: (error: ApiError, phoneHash?: string | null) => Promise<ApiError>,
  ): Promise<'delivered' | 'on_its_way' | 'failed'> {
    const checkoutId = randomUUID();
    let claimId: string;
    try {
      const row = await this.prisma.giftClaim.create({
        data: { giftId: gift.id, customerId: customer?.id ?? null, phoneHash: hashes.phoneHash, numberHash: hashes.numberHash, addressHash: hashes.addressHash, outcome: 'held', checkoutId },
      });
      claimId = row.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // Two claims at once from the same number, email address or account: the index lets one hold it.
        const what = hashes.field === 'email' ? 'number or email address' : 'number';
        throw await refuse(conflict('giveaway_already_claimed', `This ${customer ? `account or ${what}` : what} has already claimed from this giveaway.`, hashes.field), hashes.phoneHash);
      }
      throw error;
    }
    const release = async (code: string) => {
      await this.prisma.$transaction(async tx => {
        const freed = await tx.giftClaim.updateMany({ where: { id: claimId, outcome: 'held' }, data: { outcome: 'refused', code } });
        if (freed.count === 1) await tx.$executeRaw`UPDATE gifts SET claims_used = claims_used - 1, updated_at = now() WHERE id = ${gift.id}::uuid AND claims_used > claims_delivered`;
      });
    };
    const taken = await this.prisma.$executeRaw`UPDATE gifts SET claims_used = claims_used + 1, updated_at = now() WHERE id = ${gift.id}::uuid AND status = 'open' AND expires_at > now() AND claims_used < claim_limit`;
    if (taken !== 1) {
      await this.prisma.giftClaim.updateMany({ where: { id: claimId, outcome: 'held' }, data: { outcome: 'refused', code: 'gift_all_claimed' } });
      throw conflict('gift_all_claimed', 'Everyone this giveaway was for has claimed it.');
    }
    try {
      await this.checkout.claimGift({
        giftId: gift.id,
        store,
        senderId: gift.senderId!,
        sellerId: gift.resellerId,
        mode: gift.mode,
        productId: product.id,
        faceValue: gift.faceValueMinor,
        recipient,
        lockedMinor: gift.unitLockMinor!,
        currency: gift.currency,
        productName: product.name,
        checkoutId,
      });
    } catch (thrown) {
      // Paid but the order was not placed (an unexpected error): the checkout job places it and the claim settles then.
      if (await this.prisma.checkout.findUnique({ where: { id: checkoutId }, select: { id: true } })) throw thrown;
      const error =
        thrown instanceof ApiError && ['product_unavailable', 'category_unavailable', 'conversion_unavailable', 'insufficient_stock', 'gift_price_changed'].includes(thrown.code)
          ? new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'gift_unavailable', 'This giveaway cannot be claimed right now. Try again later.', hashes.field)
          : thrown;
      await release(error instanceof ApiError ? error.code : 'error');
      throw error;
    }
    const settled = await this.prisma.checkout.findUniqueOrThrow({ where: { id: checkoutId } });
    return settled.status === 'completed' ? 'delivered' : settled.status === 'refunded' || settled.status === 'refund_pending' ? 'failed' : 'on_its_way';
  }

  /**
   * A giveaway's claim settled. Delivered: counted, its price leaves what the gift holds, and once every place is
   * delivered the gift is claimed and the rest of the lock goes back to the sender. Failed: its price is already back in
   * the lock, and its place (and the claimer's number) is free again.
   */
  private async settledGiveaway(gift: Gift, checkoutId: string, amount: bigint, outcome: 'completed' | 'failed') {
    if (outcome === 'failed') {
      await this.prisma.$transaction(async tx => {
        const freed = await tx.giftClaim.updateMany({ where: { giftId: gift.id, checkoutId, outcome: 'held' }, data: { outcome: 'failed' } });
        if (freed.count === 1) await tx.$executeRaw`UPDATE gifts SET claims_used = claims_used - 1, claim_failures = claim_failures + 1, updated_at = now() WHERE id = ${gift.id}::uuid AND claims_used > claims_delivered`;
      });
      return;
    }
    const counted = await this.prisma.$transaction(async tx => {
      const done = await tx.giftClaim.updateMany({ where: { giftId: gift.id, checkoutId, outcome: 'held' }, data: { outcome: 'delivered' } });
      if (done.count !== 1) return false;
      await tx.$executeRaw`UPDATE gifts SET claims_delivered = claims_delivered + 1, locked_minor = locked_minor - ${amount}, updated_at = now() WHERE id = ${gift.id}::uuid`;
      return true;
    });
    if (counted) await this.finishGiveaway(gift.id);
  }

  /** Every place of a giveaway delivered: it is claimed, and what its lock still holds goes back to the sender (once). */
  private async finishGiveaway(giftId: string) {
    const gift = await this.prisma.gift.findUnique({ where: { id: giftId } });
    if (!gift || gift.status !== 'open' || gift.claimsDelivered < gift.claimLimit) return;
    const entry = gift.lockedMinor > 0n ? await this.unlockEntry(gift, gift.lockedMinor, 'Giveaway claimed by everyone: the rest back to your wallet') : null;
    const context = await this.eventContext(gift);
    const done = await this.prisma.$transaction(async tx => {
      const claimed = await tx.gift.updateMany({ where: { id: giftId, status: 'open', claimsDelivered: gift.claimLimit, lockedMinor: gift.lockedMinor }, data: { status: 'claimed', claimedAt: new Date(), endedAt: new Date(), failureReason: null } });
      if (claimed.count !== 1) return false;
      if (entry) await this.ledger.write(tx, entry);
      await this.recordEvent(tx, giftId, 'gift.claimed', context);
      return true;
    });
    if (!done) return;
    this.events.committed();
    await this.inbox.customer({ customerId: gift.senderId!, storeId: gift.storeId }, 'customer.gift.claimed', {
      subject: `${giftId}:claimed`,
      title: 'Your giveaway was claimed by everyone',
      body: `All ${gift.claimLimit} claims of your ${await this.describe(gift)} giveaway were delivered.`,
      link: `/account/gifts/${giftId}`,
      mode: gift.mode,
    });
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
      await this.inbox.customer({ customerId: gift.senderId!, storeId: gift.storeId }, 'customer.gift.needs_funds', {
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
      if (await this.giftOnSale(gift, store, row)) return row;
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
    if (isGiveaway(gift)) return this.settledGiveaway(gift, checkoutId, checkout.amountMinor, outcome);
    const recipient = { customerId: gift.senderId!, storeId: gift.storeId };
    const phone = gift.claimerPhone ? this.encryption().decrypt(gift.claimerPhone) : null;
    // A gift card's claimer is shown to its sender masked (the plan: their number in full, an email masked).
    const who = phone ?? (gift.claimerEmail ? maskEmail(this.encryption().decrypt(gift.claimerEmail)) : null);
    // Worked out only once the gift has moved on, so settling waits for nothing else.
    const what = () => this.describe(gift);
    if (outcome === 'completed') {
      const rest = gift.lockedMinor - checkout.amountMinor;
      const entry = rest > 0n ? await this.unlockEntry(gift, rest, 'Gift claimed: the rest back to your wallet') : null;
      const context = await this.eventContext(gift);
      const done = await this.prisma.$transaction(async tx => {
        const claimed = await tx.gift.updateMany({ where: { id: giftId, status: 'claiming' }, data: { status: 'claimed', checkoutId, claimedAt: new Date(), endedAt: new Date(), failureReason: null } });
        if (claimed.count !== 1) return false;
        if (entry) await this.ledger.write(tx, entry);
        await this.recordEvent(tx, giftId, 'gift.claimed', context);
        return true;
      });
      if (done) {
        this.events.committed();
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

  // -- Resellers' own gifts (the API) ---------------------------------------------------------------------------------

  /**
   * A claim of a reseller's own gift becomes an ordinary order on their account: quoted now for the claimer's number or
   * email, the gift's hold making way for the order's (wholesale and tax, as any order holds). An order not placed puts
   * the hold back and reopens the gift (or ends it, when the wallet no longer covers it). Returns the order's ID.
   */
  private async claimApi(gift: Gift, product: Product, recipient: { phone: string } | { email: string }, field: string, refuse: (error: ApiError) => Promise<ApiError>) {
    const reopen = (holdId: string) =>
      this.prisma.gift.updateMany({ where: { id: gift.id, status: 'claiming', orderId: null }, data: { status: 'open', holdId, claimerPhone: null, claimerEmail: null } });
    const unavailableNow = () => new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'gift_unavailable', 'This gift cannot be claimed right now. Try again later.', field);
    let quoteId: string;
    try {
      const quote = await this.quotes.create(gift.resellerId, gift.mode, { product_id: product.id, face_value: Number(gift.faceValueMinor), recipient, customer_reference: gift.customerReference! }, { ownSources: false, storeId: gift.storeId });
      quoteId = quote.id;
    } catch (thrown) {
      // Nothing was taken: the gift is open again for another try.
      await this.prisma.gift.updateMany({ where: { id: gift.id, status: 'claiming', orderId: null }, data: { status: 'open', claimerPhone: null, claimerEmail: null } });
      if (!(thrown instanceof ApiError)) throw thrown;
      // A number or email the quote refused is the claimer's to fix; anything else about the product is the gift's.
      throw await refuse(thrown.param?.startsWith('recipient.') ? invalid(thrown.message.replace(/^recipient\.(phone|email)/, `The ${field === 'email' ? 'email address' : 'number'}`), field) : thrown.getStatus() < 500 ? unavailableNow() : thrown);
    }
    // The gift's hold goes back to the wallet and the order holds what it costs now, from the same wallet.
    await this.releaseApiHold(gift.id, `Gift ${giftNumber(gift.number)} claimed: its order holds the cost`);
    try {
      const order = await this.orders.create(gift.resellerId, gift.mode, { quote_id: quoteId, ...(gift.mode === 'test' && gift.simulate ? { simulate: gift.simulate as 'completed' | 'failed' | 'pending' } : {}) }, undefined, gift.storeId, { giftId: gift.id });
      // Settling may already have reopened it (a failed order): only a gift still being claimed takes the order.
      await this.prisma.gift.updateMany({ where: { id: gift.id, status: 'claiming', orderId: null }, data: { orderId: order.id } });
      return order.id;
    } catch (thrown) {
      // The order was not placed (the wallet no longer covers it, say): hold the gift's money again, or end it.
      const hold = await this.rehold(gift, `gift:${gift.id}:hold:${randomUUID()}`);
      if (hold) await reopen(hold.id);
      else await this.end({ ...gift, status: 'claiming', holdId: null }, 'failed', 'claiming', 'The gift could not be delivered.');
      this.logger.warn({ err: thrown, giftId: gift.id }, 'A gift claim could not place its order');
      throw await refuse(unavailableNow());
    }
  }

  /**
   * The order a reseller's own gift's claim placed has settled. Delivered: the gift is claimed. Failed: its hold is
   * already back in the wallet; the gift holds its money again and reopens, or ends after `maxClaimFailures` (or when the
   * wallet no longer covers it).
   */
  private async orderSettled(giftId: string, orderId: string, outcome: 'completed' | 'failed') {
    const gift = await this.prisma.gift.findUnique({ where: { id: giftId } });
    if (!gift || gift.source !== 'api' || gift.status !== 'claiming') return;
    if (outcome === 'completed') {
      const context = await this.eventContext(gift);
      const done = await this.prisma.$transaction(async tx => {
        const claimed = await tx.gift.updateMany({ where: { id: giftId, status: 'claiming' }, data: { status: 'claimed', orderId, claimedAt: new Date(), endedAt: new Date(), failureReason: null } });
        if (claimed.count !== 1) return false;
        await this.recordEvent(tx, giftId, 'gift.claimed', context);
        return true;
      });
      if (done) this.events.committed();
      return;
    }
    const failures = gift.claimFailures + 1;
    const ended = { ...gift, claimFailures: failures, holdId: null };
    if (failures >= maxClaimFailures) {
      await this.prisma.gift.updateMany({ where: { id: giftId, status: 'claiming' }, data: { claimFailures: failures, orderId } });
      await this.end(ended, 'failed', 'claiming', 'The gift could not be delivered.');
      return;
    }
    // Once per order: the reference makes a repeated settle hold nothing more.
    const hold = await this.rehold(gift, `gift:${giftId}:hold:${orderId}`);
    if (!hold) {
      await this.prisma.gift.updateMany({ where: { id: giftId, status: 'claiming' }, data: { claimFailures: failures } });
      await this.end(ended, 'failed', 'claiming', 'The gift could not be delivered.');
      return;
    }
    const reason = gift.kind === 'gift_card' ? 'The gift card could not be sent. Try again.' : `The ${gift.kind === 'data' ? 'data' : 'airtime'} could not be sent to that number. Try another number.`;
    await this.prisma.gift.updateMany({
      where: { id: giftId, status: 'claiming' },
      data: { status: 'open', holdId: hold.id, orderId: null, claimFailures: failures, failureReason: reason, claimerPhone: null, claimerEmail: null },
    });
  }

  /** The store a reseller's own gift belongs to: the API key's, else their oldest published store, else their oldest. */
  private async apiStore(resellerId: string, storeId?: string) {
    const stores = await this.prisma.store.findMany({ where: { resellerId, ...(storeId ? { id: storeId } : {}) }, orderBy: { createdAt: 'asc' }, include: { reseller: true } });
    const store = stores.find(item => item.status === 'published') ?? stores[0];
    if (!store) throw conflict('store_required', 'Create a store first: it is where your gifts are claimed.');
    return store;
  }

  /**
   * A reseller's own system makes a gift for one of its customers (`customer_reference`): public (anyone with the link
   * claims it), paid from the reseller's wallet with a hold of what its order will cost them (wholesale and tax, plus the
   * market's cushion for gift cards), released when it ends. `preview` says how much without holding it.
   */
  async resellerCreate(resellerId: string, mode: LedgerMode, input: CreateGiftInput & { customer_reference: string; sender_name: string; simulate?: 'completed' | 'failed' | 'pending' }, storeScope?: string) {
    const reseller = await this.prisma.reseller.findUniqueOrThrow({ where: { id: resellerId } });
    if (reseller.house || !(await this.settings.isOn('gifts', resellerId))) throw unavailable();
    if (mode === 'live' && reseller.status !== 'active') throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'reseller_not_verified', 'Your account must be verified before making live gifts. Test them in the sandbox meanwhile.');
    if (input.simulate && mode !== 'test') throw invalid('simulate is for the sandbox only.', 'simulate');
    const category = giftCategories[input.kind];
    if (!category) throw invalid('Send airtime, data or a gift card.', 'kind');
    if (input.visibility && input.visibility !== 'public') throw invalid('Gifts made through the API are public: whoever has the link claims them.', 'visibility');
    if (input.recipient_email) throw invalid('Gifts made through the API are public: they cannot be for one email address.', 'recipient_email');
    const store = await this.apiStore(resellerId, storeScope);

    let product: Product | null = null;
    let country: string;
    if (input.product_id) {
      product = await this.prisma.product.findUnique({ where: { id: input.product_id } });
      if (!product || product.category !== category || !product.active) throw invalid('No such product.', 'product_id', 'resource_missing');
      country = product.country;
    } else {
      if (input.kind !== 'airtime') throw invalid(input.kind === 'data' ? 'Choose the data plan.' : 'Choose the gift card.', 'product_id', 'parameter_missing');
      if (!input.country) throw invalid('Choose the country the airtime is for, or a network.', 'country', 'parameter_missing');
      country = input.country.toUpperCase();
    }
    const amount = input.amount ?? (product?.denominationType === 'fixed' && product.fixedValues.length === 1 ? Number(product.fixedValues[0]) : undefined);
    if (!amount || amount <= 0) throw invalid('Enter the amount.', 'amount', 'parameter_missing');
    if (input.message && giftMessageProblem(input.message)) throw invalid(giftMessageProblem(input.message)!, 'message');
    const limits = await this.limits(reseller.country ?? country);
    const days = input.expires_in_days ?? limits.defaultExpiryDays;
    if (days < 1 || days > limits.maxExpiryDays) throw invalid(`A gift can last from 1 to ${limits.maxExpiryDays} days.`, 'expires_in_days');

    const lock = await this.lockFor(resellerId, mode, null, product, country, amount, input.kind === 'gift_card' ? BigInt(limits.priceCushionBps) : null);
    if (limits.maxGiftMinor !== null && lock.amount > limits.maxGiftMinor) throw invalid(`A gift can be at most ${formatMoney(limits.maxGiftMinor, lock.currency)}.`, 'amount', 'gift_too_large');
    const expiresAt = new Date(Date.now() + days * day);
    if (input.preview) {
      return { object: 'gift_preview' as const, amount: minor(lock.amount), currency: lock.currency, face_value: amount, face_currency: lock.faceCurrency, expires_at: expiresAt.toISOString(), terms_version: giftTermsVersion };
    }
    if (input.expected_amount !== undefined && BigInt(input.expected_amount) !== lock.amount) throw conflict('price_changed', 'The price changed. Check it and send again.', 'expected_amount');

    // The market's limits apply to each of the reseller's customers, as to a store customer.
    const mine = { resellerId, mode, source: 'api', customerReference: input.customer_reference };
    const [open, today, locked] = await Promise.all([
      this.prisma.gift.count({ where: { ...mine, status: { in: openStatuses } } }),
      this.prisma.gift.count({ where: { ...mine, createdAt: { gte: new Date(Date.now() - day) } } }),
      this.prisma.gift.aggregate({ where: { ...mine, status: { in: openStatuses }, currency: lock.currency }, _sum: { lockedMinor: true } }),
    ]);
    if (open >= limits.maxOpenPerSender) throw conflict('too_many_gifts', `This customer has ${open} gifts waiting to be claimed. Wait for some to be claimed, or cancel one.`);
    if (today >= limits.maxPerDay) throw conflict('gift_daily_limit', 'This customer has made as many gifts as they can today.');
    if (limits.maxLockedMinor !== null && (locked._sum.lockedMinor ?? 0n) + lock.amount > limits.maxLockedMinor) {
      throw conflict('gift_limit_reached', `This customer's gifts waiting to be claimed can hold at most ${formatMoney(limits.maxLockedMinor, lock.currency)}.`);
    }

    const id = randomUUID();
    const token = `bcg_${randomToken(16)}`;
    const description = `Gift of ${formatMoney(BigInt(amount), lock.faceCurrency)} ${product?.name ?? 'airtime'} waiting to be claimed`;
    const hold = await this.resellerWallets.hold({ resellerId, mode, amount: lock.amount, reference: `gift:${id}:hold`, description });
    const context = { send: true, productName: product?.name ?? null };
    try {
      await this.prisma.$transaction(async tx => {
        await tx.gift.create({
          data: {
            id,
            storeId: store.id,
            resellerId,
            senderId: null,
            source: 'api',
            customerReference: input.customer_reference,
            holdId: hold.id,
            simulate: input.simulate ?? null,
            mode,
            kind: input.kind,
            visibility: 'public',
            country,
            network: product?.brand ?? null,
            productId: product?.id ?? null,
            faceValueMinor: BigInt(amount),
            faceCurrency: lock.faceCurrency,
            lockedMinor: lock.amount,
            currency: lock.currency,
            message: input.message?.trim() || null,
            senderName: senderNameOf(input.sender_name),
            tokenHash: sha256(token),
            tokenSealed: this.encryption().encrypt(token),
            termsVersion: giftTermsVersion,
            expiresAt,
          },
        });
        await this.recordEvent(tx, id, 'gift.created', context);
      });
    } catch (error) {
      await this.resellerWallets.releaseHold(hold.id, 'Gift not made: funds released');
      throw error;
    }
    this.events.committed();
    return this.presentReseller(await this.prisma.gift.findUniqueOrThrow({ where: { id } }), store, product?.name ?? null);
  }

  /** Every gift sold through the reseller: their own (the API) and their store customers' (no link), newest first. */
  async resellerList(resellerId: string, mode: LedgerMode, filter: { status?: string; source?: string; customer_reference?: string; limit?: number; starting_after?: string }, storeScope?: string) {
    const limit = filter.limit ?? 20;
    const rows = await this.prisma.gift.findMany({
      where: {
        resellerId,
        mode,
        ...(storeScope ? { storeId: storeScope } : {}),
        ...(filter.source ? { source: filter.source } : {}),
        ...(filter.customer_reference ? { customerReference: filter.customer_reference } : {}),
        ...(filter.status === 'expired' ? { OR: [{ status: 'expired' }, { status: 'open', expiresAt: { lte: new Date() } }] } : filter.status === 'open' ? { status: 'open', expiresAt: { gt: new Date() } } : filter.status ? { status: filter.status } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(filter.starting_after ? { cursor: { id: filter.starting_after }, skip: 1 } : {}),
    });
    const [names, stores] = await Promise.all([this.productNames(rows), this.prisma.store.findMany({ where: { id: { in: [...new Set(rows.map(row => row.storeId))] } } })]);
    const byId = new Map(stores.map(item => [item.id, item]));
    return { object: 'list' as const, data: rows.slice(0, limit).map(row => this.presentReseller(row, byId.get(row.storeId)!, names.get(row.productId ?? '') ?? null)), has_more: rows.length > limit };
  }

  private async resellerGift(resellerId: string, mode: LedgerMode, id: string, storeScope?: string) {
    const gift = await this.prisma.gift.findFirst({ where: { id, resellerId, mode, ...(storeScope ? { storeId: storeScope } : {}) } });
    if (!gift) throw notFound();
    return gift;
  }

  async resellerGet(resellerId: string, mode: LedgerMode, id: string, storeScope?: string) {
    const gift = await this.resellerGift(resellerId, mode, id, storeScope);
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: gift.storeId } });
    return this.presentReseller(gift, store, (await this.productNames([gift])).get(gift.productId ?? '') ?? null);
  }

  /** Cancels one of the reseller's own gifts while it is open: its hold goes back to their wallet and the link stops working. */
  async resellerCancel(resellerId: string, mode: LedgerMode, id: string, storeScope?: string) {
    const gift = await this.resellerGift(resellerId, mode, id, storeScope);
    if (gift.source !== 'api') throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'gift_sent_by_customer', 'Only the customer who sent this gift can cancel it.');
    if (!(await this.end(gift, 'cancelled'))) throw conflict('gift_not_open', gift.status === 'claiming' ? 'This gift is being claimed right now.' : 'This gift has already ended.');
    return this.resellerGet(resellerId, mode, id, storeScope);
  }

  // -- The job ------------------------------------------------------------------------------------------------------

  /** The hourly `gifts` job: gifts not claimed in time end, their money back with the sender. Safe to run twice. */
  async job(now = new Date()) {
    // Resellers' own gifts: a claim whose order settled without telling the gift, and a hold an ended gift still has.
    const claiming = await this.prisma.gift.findMany({ where: { source: 'api', status: 'claiming', orderId: { not: null }, updatedAt: { lte: new Date(now.getTime() - 10 * 60_000) } }, take: 200 });
    for (const gift of claiming) {
      const order = await this.prisma.order.findUnique({ where: { id: gift.orderId! }, select: { status: true } });
      if (order?.status === 'completed' || order?.status === 'refunded') await this.orderSettled(gift.id, gift.orderId!, 'completed').catch(error => this.logger.error({ err: error, giftId: gift.id }, 'Gift not settled'));
      else if (order?.status === 'failed') await this.orderSettled(gift.id, gift.orderId!, 'failed').catch(error => this.logger.error({ err: error, giftId: gift.id }, 'Gift not settled'));
    }
    const held = await this.prisma.gift.findMany({ where: { source: 'api', status: { notIn: openStatuses }, holdId: { not: null } }, select: { id: true }, take: 200 });
    for (const gift of held) await this.releaseApiHold(gift.id, 'Gift ended: funds released').catch(error => this.logger.error({ err: error, giftId: gift.id }, 'Gift hold not released'));

    const due = await this.prisma.gift.findMany({ where: { status: 'open', expiresAt: { lte: now } }, take: 200 });
    let expired = 0;
    for (const gift of due) {
      try {
        if (!(await this.end(gift, 'expired'))) continue;
        expired += 1;
        // A reseller's own gift is told to their systems by its webhook event (`gift.expired`).
        if (!gift.senderId) continue;
        await this.inbox.customer({ customerId: gift.senderId, storeId: gift.storeId }, 'customer.gift.expired', {
          subject: `${gift.id}:expired`,
          title: isGiveaway(gift) ? 'Your giveaway has ended' : 'Your gift was not claimed',
          body: isGiveaway(gift)
            ? `Your ${await this.describe(gift)} giveaway ended with ${gift.claimsDelivered} of ${gift.claimLimit} claims delivered${gift.lockedMinor > 0n ? `, so ${formatMoney(gift.lockedMinor, gift.currency)} is back in your wallet` : ''}.`
            : `Nobody claimed your ${await this.describe(gift)} gift in time, so ${formatMoney(gift.lockedMinor, gift.currency)} is back in your wallet.`,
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
    if (!(await this.end(gift, 'cancelled', 'open', reason))) throw this.notEnded(gift);
    await this.audit.record({ actorId: adminId, action: 'gift.cancelled', targetType: 'gift', targetId: id, before: { status: gift.status }, after: { status: 'cancelled', reason } });
    if (!gift.senderId) return this.adminGet(id);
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

  async updateSettings(adminId: string, country: string, input: Partial<{ max_open_per_sender: number; max_gift: number | null; max_locked: number | null; max_per_day: number; default_expiry_days: number; max_expiry_days: number; claims_per_phone_day: number; claims_per_address_day: number; price_cushion_bps: number; max_giveaway_claims: number }>) {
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
      maxGiveawayClaims: input.max_giveaway_claims ?? before.maxGiveawayClaims,
    };
    if (next.defaultExpiryDays > next.maxExpiryDays) throw invalid('The default expiry cannot be longer than the longest.', 'default_expiry_days');
    await this.prisma.giftSetting.upsert({ where: { country: code }, create: { country: code, ...next }, update: next });
    await this.audit.record({ actorId: adminId, action: 'gift.settings_changed', targetType: 'country', targetId: code, before: presentSettings(code, before), after: presentSettings(code, next) });
    return presentSettings(code, next);
  }

  // -- Presenting ---------------------------------------------------------------------------------------------------

  /** The sender's view, with the link (theirs to share). */
  present(gift: Gift, store: Pick<Store, 'subdomain' | 'status'>, productName: string | null = null) {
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
      /** A giveaway: its claims (each claimer's number is not shown: it is many people's). Null for one person's gift. */
      giveaway: this.giveawayOf(gift),
      message: gift.message,
      sender_name: gift.senderName,
      background_url: gift.backgroundUrl,
      recipient_email: gift.recipientEmail,
      url: this.linkFor(gift, store),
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

  /**
   * What the reseller (and their webhook events) see of a gift sold through them: never the link of a store customer's
   * gift, nor who claimed it (theirs to share); of their own gifts, who claimed it (the number in full, an email masked)
   * and its order.
   */
  presentSummary(gift: Gift, productName: string | null) {
    const own = gift.source === 'api';
    return {
      object: 'gift' as const,
      id: gift.id,
      number: giftNumber(gift.number),
      mode: gift.mode,
      source: gift.source,
      kind: gift.kind,
      visibility: gift.visibility,
      status: this.status(gift),
      store_id: gift.storeId,
      customer_reference: gift.customerReference,
      sender_name: gift.senderName,
      country: gift.country,
      network: gift.network,
      product_id: gift.productId,
      product_name: productName,
      face_value: minor(gift.faceValueMinor),
      face_currency: gift.faceCurrency,
      locked: minor(gift.lockedMinor),
      currency: gift.currency,
      giveaway: this.giveawayOf(gift),
      message: gift.message,
      expires_at: gift.expiresAt.toISOString(),
      claimed_at: gift.claimedAt?.toISOString() ?? null,
      claimed_by:
        own && gift.status === 'claimed' && gift.claimerPhone
          ? { phone: this.encryption().decrypt(gift.claimerPhone), email: null }
          : own && gift.status === 'claimed' && gift.claimerEmail
            ? { phone: null, email: maskEmail(this.encryption().decrypt(gift.claimerEmail)) }
            : null,
      order_id: own ? gift.orderId : null,
      claim_failures: gift.claimFailures,
      failure_reason: gift.failureReason,
      created_at: gift.createdAt.toISOString(),
      updated_at: gift.updatedAt.toISOString(),
    };
  }

  /** The reseller's view: the summary, with the link of their own gifts (theirs to give their customer). */
  presentReseller(gift: Gift, store: Pick<Store, 'subdomain' | 'status'>, productName: string | null) {
    return { ...this.presentSummary(gift, productName), url: gift.source === 'api' ? this.linkFor(gift, store) : null };
  }

  /** Admins: never the link (it is the gift's value) nor the claimer's number. */
  private presentAdmin(gift: Gift) {
    return {
      object: 'gift' as const,
      id: gift.id,
      number: giftNumber(gift.number),
      mode: gift.mode,
      source: gift.source,
      customer_reference: gift.customerReference,
      order_id: gift.orderId,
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
      giveaway: this.giveawayOf(gift),
      claim_failures: gift.claimFailures,
      failure_reason: gift.failureReason,
      expires_at: gift.expiresAt.toISOString(),
      claimed_at: gift.claimedAt?.toISOString() ?? null,
      ended_at: gift.endedAt?.toISOString() ?? null,
      created_at: gift.createdAt.toISOString(),
    };
  }

  /**
   * Where a gift is claimed: the store it was sent from (bitocard.com, or the reseller's subdomain). A reseller's own gift
   * is on their store once it is published; until then on bitocard.com's neutral claim page, under the store's name.
   */
  private claimSubdomain(gift: Pick<Gift, 'source'>, store: Pick<Store, 'subdomain' | 'status'>) {
    if (gift.source === 'api' && store.status !== 'published') return 'bitocard';
    return store.subdomain || 'bitocard';
  }

  private linkFor(gift: Pick<Gift, 'source' | 'tokenSealed'>, store: Pick<Store, 'subdomain' | 'status'>) {
    const base = new URL(this.integrations.config.STOREFRONT_URL);
    const subdomain = this.claimSubdomain(gift, store);
    const host = subdomain !== 'bitocard' ? `${subdomain}.${base.host}` : base.host;
    return `${base.protocol}//${host}/g/${this.encryption().decrypt(gift.tokenSealed)}`;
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
  maxGiveawayClaims: row.maxGiveawayClaims,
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
  max_giveaway_claims: settings.maxGiveawayClaims,
});

