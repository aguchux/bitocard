import { createHash, randomInt } from 'node:crypto';
import { HttpStatus, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { BankDepositsService } from '../bank-deposits/bank-deposits.service.js';
import { HouseService } from '../checkout/house.service.js';
import { houseStoreId } from '../checkout/house-ids.js';
import { ApiError } from '../common/errors/api-error.js';
import { CustomersService, type SignupChannel } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { type Customer, type LedgerMode, Prisma, type PromotionSettings } from '../generated/prisma/client.js';
import { FxService } from '../fx/fx.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { minor } from '../ledger/mode.js';
import { formatMoney } from '../notifications/templates.js';
import { InboxService } from '../notifications/inbox.service.js';
import { PaymentsService } from '../payments/payments.service.js';

export type PromotionKind = 'welcome' | 'top_up' | 'referral';

/** Money added to a customer's wallet that may earn the top-up bonus. */
export interface WalletFunded {
  /** The payment or bank deposit: one bonus per source. */
  sourceId: string;
  customerId: string;
  mode: LedgerMode;
  currency: string;
  amountMinor: bigint;
}

const settingsId = 'bitocard';
/** Referral codes: no 0/O or 1/I, so they read aloud and type cleanly. */
const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const codeLength = 8;
export const referralCodePattern = /^[A-Za-z0-9]{4,16}$/;

/** The inviter's row, read and locked raw (column names as stored). */
interface InviterRow {
  id: string;
  store_id: string;
  status: string;
  deleted_at: Date | null;
  email_verified_at: Date | null;
  country: string | null;
}

const emailHash = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
const newCode = () => Array.from({ length: codeLength }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('');
const startOfDay = (at = new Date()) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
/** "Ada L." for the inviter's list: never the invitee's full name or email. */
const shortName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0]!.toUpperCase()}.` : first || 'Someone';
};

/**
 * BitoCard's own customers' promotions (bitocard.com and the app; never resellers' stores, whose customers are theirs):
 *
 * - **Welcome bonus:** once per person (one email, ever), a flat amount in US dollars to their US dollar wallet when
 *   they confirm their email, set separately for sign-ups on the web and in the app.
 * - **Top-up bonus:** a share of each top-up (card, mobile money, bank transfer to their account number, bank deposit),
 *   in the top-up's currency, while it runs (between its start and end), capped per top-up.
 * - **Referral bonus:** a fixed amount in US dollars to the inviter when someone who signed up with their code confirms
 *   their email, within a daily and a lifetime limit.
 *
 * Each is switched on by admins (Storefront > Promotions), optionally only in some markets, and paid from BitoCard's
 * `promotions` expense into the customer's `customer_wallet`: store credit, spent on products and never withdrawn.
 * Every bonus is one ledger entry with its own reference (`promotion:<kind>:<source>`), so it is paid once only.
 */
@Injectable()
export class PromotionsService implements OnModuleInit {
  private readonly logger = new Logger(PromotionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly fx: FxService,
    private readonly inbox: InboxService,
    private readonly audit: AuditService,
    private readonly house: HouseService,
    private readonly integrations: IntegrationsService,
    private readonly customers: CustomersService,
    private readonly payments: PaymentsService,
    private readonly bankDeposits: BankDepositsService,
  ) {}

  onModuleInit() {
    this.customers.onSignup({ referrer: async (code, giftToken) => (await this.referrerFor(code)) ?? (code ? null : await this.giftSender(giftToken)), emailConfirmed: id => this.emailConfirmed(id) });
    const funded = (event: WalletFunded) => this.topUpBonus(event).catch(error => this.logger.error({ err: error, sourceId: event.sourceId }, 'Could not pay a top-up bonus'));
    this.payments.onWalletFunded(funded);
    this.bankDeposits.onWalletFunded(funded);
  }

  // -- Settings --------------------------------------------------------------------------------------------------

  async settings() {
    return (await this.prisma.promotionSettings.findUnique({ where: { id: settingsId } })) ?? this.prisma.promotionSettings.create({ data: { id: settingsId } });
  }

  private inMarket(settings: PromotionSettings, country: string | null) {
    return settings.countries.length === 0 || (country !== null && settings.countries.includes(country));
  }

  private topUpRunning(settings: PromotionSettings, at = new Date()) {
    return (
      settings.topUpEnabled &&
      settings.topUpBps > 0 &&
      (!settings.topUpStartsAt || settings.topUpStartsAt <= at) &&
      (!settings.topUpEndsAt || settings.topUpEndsAt > at)
    );
  }

  /** What is on offer now, for the store and the app to show (never the limits that protect it). */
  async offers(country?: string | null) {
    const settings = await this.settings();
    const market = country ? country.toUpperCase() : null;
    const open = market === null ? true : this.inMarket(settings, market);
    return {
      object: 'promotions' as const,
      welcome: settings.welcomeEnabled && open ? { currency: 'USD', web: settings.welcomeWebCents, app: settings.welcomeAppCents } : null,
      top_up:
        this.topUpRunning(settings) && open
          ? { percent: settings.topUpBps / 100, max_usd: settings.topUpMaxCents, starts_at: settings.topUpStartsAt?.toISOString() ?? null, ends_at: settings.topUpEndsAt?.toISOString() ?? null }
          : null,
      referral: settings.referralEnabled && settings.referralCents > 0 && open ? { currency: 'USD', amount: settings.referralCents } : null,
      countries: settings.countries,
    };
  }

  presentSettings(settings: PromotionSettings) {
    return {
      object: 'promotion_settings' as const,
      welcome: { enabled: settings.welcomeEnabled, web: settings.welcomeWebCents, app: settings.welcomeAppCents },
      top_up: {
        enabled: settings.topUpEnabled,
        percent: settings.topUpBps / 100,
        max_usd: settings.topUpMaxCents,
        starts_at: settings.topUpStartsAt?.toISOString() ?? null,
        ends_at: settings.topUpEndsAt?.toISOString() ?? null,
        running: this.topUpRunning(settings),
      },
      referral: { enabled: settings.referralEnabled, amount: settings.referralCents, daily_limit: settings.referralDailyLimit, total_limit: settings.referralTotalLimit },
      countries: settings.countries,
      updated_at: settings.updatedAt.toISOString(),
    };
  }

  /** Admin: changes the promotions (fields left out stay). Audited. */
  async update(
    actorId: string | null,
    input: {
      welcome?: { enabled?: boolean; web?: number; app?: number };
      top_up?: { enabled?: boolean; percent?: number; max_usd?: number | null; starts_at?: string | null; ends_at?: string | null };
      referral?: { enabled?: boolean; amount?: number; daily_limit?: number; total_limit?: number | null };
      countries?: string[];
    },
  ) {
    const before = await this.settings();
    const data: Prisma.PromotionSettingsUpdateInput = { updatedById: actorId };
    if (input.welcome) {
      if (input.welcome.enabled !== undefined) data.welcomeEnabled = input.welcome.enabled;
      if (input.welcome.web !== undefined) data.welcomeWebCents = input.welcome.web;
      if (input.welcome.app !== undefined) data.welcomeAppCents = input.welcome.app;
    }
    if (input.top_up) {
      if (input.top_up.enabled !== undefined) data.topUpEnabled = input.top_up.enabled;
      if (input.top_up.percent !== undefined) data.topUpBps = Math.round(input.top_up.percent * 100);
      if (input.top_up.max_usd !== undefined) data.topUpMaxCents = input.top_up.max_usd;
      if (input.top_up.starts_at !== undefined) data.topUpStartsAt = input.top_up.starts_at ? new Date(input.top_up.starts_at) : null;
      if (input.top_up.ends_at !== undefined) data.topUpEndsAt = input.top_up.ends_at ? new Date(input.top_up.ends_at) : null;
    }
    if (input.referral) {
      if (input.referral.enabled !== undefined) data.referralEnabled = input.referral.enabled;
      if (input.referral.amount !== undefined) data.referralCents = input.referral.amount;
      if (input.referral.daily_limit !== undefined) data.referralDailyLimit = input.referral.daily_limit;
      if (input.referral.total_limit !== undefined) data.referralTotalLimit = input.referral.total_limit;
    }
    if (input.countries !== undefined) {
      const codes = [...new Set(input.countries.map(code => code.toUpperCase()))];
      const known = await this.prisma.country.findMany({ where: { code: { in: codes } }, select: { code: true } });
      const unknown = codes.filter(code => !known.some(country => country.code === code));
      if (unknown.length) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'market_unavailable', `Not a BitoCard market: ${unknown.join(', ')}.`, 'countries');
      data.countries = codes;
    }
    const startsAt = data.topUpStartsAt !== undefined ? (data.topUpStartsAt as Date | null) : before.topUpStartsAt;
    const endsAt = data.topUpEndsAt !== undefined ? (data.topUpEndsAt as Date | null) : before.topUpEndsAt;
    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'The top-up bonus must end after it starts.', 'top_up.ends_at');
    }
    const after = await this.prisma.promotionSettings.update({ where: { id: settingsId }, data });
    await this.audit.record({ actorId, action: 'promotions.changed', targetType: 'promotions', targetId: settingsId, before: this.presentSettings(before), after: this.presentSettings(after) });
    return this.presentSettings(after);
  }

  // -- Paying ----------------------------------------------------------------------------------------------------

  /**
   * One bonus: a `promotion` ledger entry from BitoCard's promotions expense to the customer's wallet, and its grant row,
   * in one transaction. False when this source was already paid (the reference and the grant are unique).
   */
  private async pay(input: { kind: PromotionKind; customer: Pick<Customer, 'id' | 'storeId'>; mode: LedgerMode; currency: string; amount: bigint; sourceId: string; channel?: string | null; emailHash?: string | null; description: string }) {
    if (input.amount <= 0n) return false;
    const entry = await this.ledger.prepare({
      mode: input.mode,
      type: `${input.kind}_bonus`,
      reference: `promotion:${input.kind}:${input.sourceId}`,
      resellerId: null,
      description: input.description,
      metadata: { kind: input.kind, source_id: input.sourceId },
      lines: [
        { account: { kind: 'promotions', currency: input.currency }, debit: input.amount },
        { account: { kind: 'customer_wallet', currency: input.currency, customerId: input.customer.id }, credit: input.amount },
      ],
    });
    try {
      await this.prisma.$transaction(async tx => {
        await tx.promotionGrant.create({
          data: { customerId: input.customer.id, kind: input.kind, mode: input.mode, currency: input.currency, amountMinor: input.amount, sourceId: input.sourceId, channel: input.channel ?? null, emailHash: input.emailHash ?? null },
        });
        await this.ledger.write(tx, entry);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false;
      throw error;
    }
    return true;
  }

  private tell(customer: Pick<Customer, 'id' | 'storeId'>, subject: string, title: string, body: string, mode: LedgerMode) {
    return this.inbox.customer({ customerId: customer.id, storeId: customer.storeId }, 'customer.promotion.credited', { subject, title, body, link: '/account/wallet', mode }).catch(() => undefined);
  }

  /** A bitocard.com customer confirmed their email: their welcome bonus, then their inviter's referral bonus. */
  async emailConfirmed(customerId: string) {
    try {
      const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
      if (!customer || customer.storeId !== houseStoreId || !customer.emailVerifiedAt || customer.deletedAt) return;
      const settings = await this.settings();
      await this.welcome(customer, settings);
      await this.referral(customer, settings);
    } catch (error) {
      this.logger.error({ err: error, customerId }, 'Could not pay a sign-up bonus');
    }
  }

  private async welcome(customer: Customer, settings: PromotionSettings) {
    if (!settings.welcomeEnabled || !customer.signupChannel || !this.inMarket(settings, customer.country)) return;
    const cents = customer.signupChannel === 'app' ? settings.welcomeAppCents : settings.welcomeWebCents;
    if (cents <= 0) return;
    const hash = emailHash(customer.email);
    // Once per email, ever: closing an account and signing up again never earns it twice.
    if (await this.prisma.promotionGrant.findFirst({ where: { kind: 'welcome', emailHash: hash }, select: { id: true } })) return;
    const mode = this.house.mode();
    const paid = await this.pay({ kind: 'welcome', customer, mode, currency: 'USD', amount: BigInt(cents), sourceId: customer.id, channel: customer.signupChannel, emailHash: hash, description: 'Welcome bonus' });
    if (paid) await this.tell(customer, `welcome:${customer.id}`, `Welcome to BitoCard: ${formatMoney(BigInt(cents), 'USD')} added`, 'Your welcome bonus is in your US dollar wallet. Spend it on anything in the store.', mode);
  }

  private async referral(invited: Customer, settings: PromotionSettings) {
    if (!invited.referredById || !settings.referralEnabled || settings.referralCents <= 0) return;
    const hash = emailHash(invited.email);
    if (await this.prisma.promotionGrant.findFirst({ where: { kind: 'referral', emailHash: hash }, select: { id: true } })) return;
    const mode = this.house.mode();
    const amount = BigInt(settings.referralCents);
    const inviterId = invited.referredById;
    // Prepared first (it may make ledger accounts): only the claim and the write happen in the transaction.
    const entry = await this.ledger.prepare({
      mode,
      type: 'referral_bonus',
      reference: `promotion:referral:${invited.id}`,
      resellerId: null,
      description: 'Referral bonus',
      metadata: { kind: 'referral', source_id: invited.id },
      lines: [
        { account: { kind: 'promotions', currency: 'USD' }, debit: amount },
        { account: { kind: 'customer_wallet', currency: 'USD', customerId: inviterId }, credit: amount },
      ],
    });
    // The inviter's row is locked while their bonuses are counted, so parallel confirmations never pass the limits.
    const paid = await this.prisma.$transaction(async tx => {
      const [inviter] = await tx.$queryRaw<InviterRow[]>`SELECT id, store_id, status, deleted_at, email_verified_at, country FROM customers WHERE id = ${invited.referredById}::uuid FOR UPDATE`;
      if (!inviter) return null;
      const ok = inviter.store_id === houseStoreId && inviter.status === 'active' && !inviter.deleted_at && inviter.email_verified_at && this.inMarket(settings, inviter.country);
      if (!ok) return null;
      const [today, total] = await Promise.all([
        tx.promotionGrant.count({ where: { customerId: inviter.id, kind: 'referral', createdAt: { gte: startOfDay() } } }),
        settings.referralTotalLimit ? tx.promotionGrant.count({ where: { customerId: inviter.id, kind: 'referral' } }) : Promise.resolve(0),
      ]);
      if (today >= settings.referralDailyLimit || (settings.referralTotalLimit && total >= settings.referralTotalLimit)) return null;
      await tx.promotionGrant.create({ data: { customerId: inviter.id, kind: 'referral', mode, currency: 'USD', amountMinor: amount, sourceId: invited.id, channel: invited.signupChannel, emailHash: hash } });
      await this.ledger.write(tx, entry);
      return { id: inviter.id, storeId: inviter.store_id };
    }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    });
    if (paid) {
      await this.tell(paid, `referral:${invited.id}`, `${formatMoney(amount, 'USD')} for inviting ${shortName(invited.name)}`, 'Someone you invited joined BitoCard. Your referral bonus is in your US dollar wallet.', mode);
    }
  }

  /** Money a bitocard.com customer added to their wallet: its share while the top-up bonus runs. */
  async topUpBonus(event: WalletFunded) {
    const settings = await this.settings();
    if (!this.topUpRunning(settings)) return;
    const customer = await this.prisma.customer.findUnique({ where: { id: event.customerId } });
    if (!customer || customer.storeId !== houseStoreId || customer.deletedAt || !this.inMarket(settings, customer.country)) return;
    let bonus = (event.amountMinor * BigInt(settings.topUpBps)) / 10_000n;
    if (settings.topUpMaxCents !== null) {
      let cap = BigInt(settings.topUpMaxCents);
      if (event.currency !== 'USD') {
        try {
          cap = (await this.fx.exchange(cap, 'USD', event.currency)).amount;
        } catch {
          // No rate to hold the cap to: no bonus rather than an uncapped one.
          this.logger.warn({ currency: event.currency, sourceId: event.sourceId }, 'No exchange rate for the top-up bonus cap; not paid');
          return;
        }
      }
      if (bonus > cap) bonus = cap;
    }
    if (bonus <= 0n) return;
    const paid = await this.pay({ kind: 'top_up', customer, mode: event.mode, currency: event.currency, amount: bonus, sourceId: event.sourceId, description: `Top-up bonus (${settings.topUpBps / 100}%)` });
    if (paid) await this.tell(customer, `top_up:${event.sourceId}`, `Top-up bonus: ${formatMoney(bonus, event.currency)} added`, `You earned ${settings.topUpBps / 100}% extra on your top-up of ${formatMoney(event.amountMinor, event.currency)}.`, event.mode);
  }

  // -- Referrals -------------------------------------------------------------------------------------------------

  /** The active bitocard.com customer a code names, for sign-up (null otherwise: a wrong code never stops anyone). */
  async referrerFor(code: string | undefined | null) {
    if (!code || !referralCodePattern.test(code)) return null;
    const inviter = await this.prisma.customer.findUnique({ where: { referralCode: code.toUpperCase() }, select: { id: true, storeId: true, status: true, deletedAt: true } });
    return inviter && inviter.storeId === houseStoreId && inviter.status === 'active' && !inviter.deletedAt ? inviter.id : null;
  }

  /**
   * Someone who signs up through a gift's link (docs/BITOCARD_GIFTS_PLAN.md, phase 5) counts as its sender's referral:
   * a bitocard.com customer's gift, its sender still active. The referral bonus then follows its own rules.
   */
  async giftSender(token: string | undefined | null) {
    if (!token || !/^bcg_[A-Za-z0-9_-]{22}$/.test(token)) return null;
    const gift = await this.prisma.gift.findUnique({ where: { tokenHash: createHash('sha256').update(token).digest('hex') }, select: { senderId: true, storeId: true, source: true } });
    if (!gift || gift.source !== 'store' || gift.storeId !== houseStoreId || !gift.senderId) return null;
    const sender = await this.prisma.customer.findUnique({ where: { id: gift.senderId }, select: { status: true, deletedAt: true } });
    return sender && sender.status === 'active' && !sender.deletedAt ? gift.senderId : null;
  }

  /** The customer's code, made the first time it is asked for (retried on the rare clash). */
  private async codeFor(customer: Customer) {
    if (customer.referralCode) return customer.referralCode;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newCode();
      try {
        const set = await this.prisma.customer.updateMany({ where: { id: customer.id, referralCode: null }, data: { referralCode: code } });
        if (set.count) return code;
        return (await this.prisma.customer.findUniqueOrThrow({ where: { id: customer.id }, select: { referralCode: true } })).referralCode!;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      }
    }
    throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'referral_code_unavailable', 'Your referral link could not be made just now. Try again.');
  }

  private assertHouse(customer: Customer) {
    if (customer.storeId !== houseStoreId) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'Referrals are offered on BitoCard only.');
  }

  /** The customer's referrals: their link and code, what they earn, and how their invitations went. */
  async referrals(customer: Customer) {
    this.assertHouse(customer);
    const [code, settings] = await Promise.all([this.codeFor(customer), this.settings()]);
    const link = `${this.integrations.config.STOREFRONT_URL.replace(/\/$/, '')}/r/${code}`;
    const [visits, invited, grants] = await Promise.all([
      this.prisma.referralVisitDay.groupBy({ by: ['channel'], where: { customerId: customer.id }, _sum: { visits: true } }),
      this.prisma.customer.findMany({
        where: { referredById: customer.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { id: true, name: true, createdAt: true, emailVerifiedAt: true, signupChannel: true },
      }),
      this.prisma.promotionGrant.findMany({ where: { customerId: customer.id, kind: 'referral' }, select: { sourceId: true, amountMinor: true, currency: true, createdAt: true } }),
    ]);
    const joined = await this.prisma.customer.count({ where: { referredById: customer.id } });
    const paidFor = new Map(grants.map(grant => [grant.sourceId, grant]));
    const earned = new Map<string, bigint>();
    for (const grant of grants) earned.set(grant.currency, (earned.get(grant.currency) ?? 0n) + grant.amountMinor);
    const open = settings.referralEnabled && settings.referralCents > 0 && this.inMarket(settings, customer.country);
    const amount = formatMoney(BigInt(settings.referralCents), 'USD');
    return {
      object: 'referrals' as const,
      code,
      link,
      share_text: open ? `Join me on BitoCard: buy airtime, data, gift cards and pay bills in minutes. Sign up with my link: ${link}` : `Join me on BitoCard: ${link}`,
      enabled: open,
      reward: open ? { currency: 'USD', amount: settings.referralCents, text: `${amount} for each friend who joins and confirms their email` } : null,
      stats: {
        visits: visits.reduce((sum, row) => sum + (row._sum.visits ?? 0), 0),
        visits_web: visits.find(row => row.channel === 'web')?._sum.visits ?? 0,
        visits_app: visits.find(row => row.channel === 'app')?._sum.visits ?? 0,
        joined,
        rewarded: grants.length,
        earned: [...earned].map(([currency, total]) => ({ currency, amount: minor(total) })),
      },
      invited: invited.map(person => {
        const grant = paidFor.get(person.id);
        return {
          name: shortName(person.name),
          joined_at: person.createdAt.toISOString(),
          channel: person.signupChannel,
          /** `rewarded` once their bonus was paid; `confirmed` (email confirmed, no bonus: limits or the promotion off); `pending` until they confirm. */
          status: grant ? ('rewarded' as const) : person.emailVerifiedAt ? ('confirmed' as const) : ('pending' as const),
          reward: grant ? { currency: grant.currency, amount: minor(grant.amountMinor) } : null,
        };
      }),
    };
  }

  /** A referral link was opened (the store's server or the app tells): counted per day, nothing about the visitor kept. */
  async visit(code: string, channel: SignupChannel) {
    const inviter = await this.referrerFor(code);
    if (!inviter) return;
    const today = startOfDay();
    await this.prisma.referralVisitDay.upsert({
      where: { customerId_day_channel: { customerId: inviter, day: today, channel } },
      create: { customerId: inviter, day: today, channel, visits: 1 },
      update: { visits: { increment: 1 } },
    });
  }

  // -- Admin -----------------------------------------------------------------------------------------------------

  /** The promotions with what they have paid: this month and in all, per kind and currency. */
  async adminOverview() {
    const settings = await this.settings();
    const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const [all, thisMonth, referrers, visits] = await Promise.all([
      this.prisma.promotionGrant.groupBy({ by: ['kind', 'mode', 'currency'], _sum: { amountMinor: true }, _count: true }),
      this.prisma.promotionGrant.groupBy({ by: ['kind', 'mode', 'currency'], where: { createdAt: { gte: month } }, _sum: { amountMinor: true }, _count: true }),
      this.prisma.promotionGrant.groupBy({ by: ['customerId'], where: { kind: 'referral' }, _count: true, orderBy: { _count: { customerId: 'desc' } }, take: 10 }),
      this.prisma.referralVisitDay.groupBy({ by: ['channel'], _sum: { visits: true } }),
    ]);
    const people = await this.prisma.customer.findMany({ where: { id: { in: referrers.map(row => row.customerId) } }, select: { id: true, name: true, email: true } });
    const sums = (rows: typeof all) =>
      rows.map(row => ({ kind: row.kind, mode: row.mode, currency: row.currency, count: row._count, amount: minor(row._sum.amountMinor ?? 0n) }));
    const signups = await this.prisma.customer.groupBy({ by: ['signupChannel'], where: { storeId: houseStoreId, referredById: { not: null } }, _count: true });
    return {
      object: 'promotions_overview' as const,
      settings: this.presentSettings(settings),
      paid: { all_time: sums(all), this_month: sums(thisMonth) },
      referrals: {
        visits_web: visits.find(row => row.channel === 'web')?._sum.visits ?? 0,
        visits_app: visits.find(row => row.channel === 'app')?._sum.visits ?? 0,
        signups_web: signups.find(row => row.signupChannel === 'web')?._count ?? 0,
        signups_app: signups.find(row => row.signupChannel === 'app')?._count ?? 0,
        top: referrers.map(row => {
          const person = people.find(p => p.id === row.customerId);
          return { customer_id: row.customerId, name: person?.name ?? null, email: person?.email ?? null, rewarded: row._count };
        }),
      },
    };
  }

  /** Bonuses paid, newest first. */
  async adminGrants(filter: { kind?: PromotionKind; customer_id?: string; mode?: LedgerMode; limit?: number; starting_after?: string }) {
    const limit = filter.limit ?? 50;
    const after = filter.starting_after ? await this.prisma.promotionGrant.findUnique({ where: { id: filter.starting_after }, select: { createdAt: true } }) : null;
    const rows = await this.prisma.promotionGrant.findMany({
      where: { kind: filter.kind, customerId: filter.customer_id, mode: filter.mode, ...(after ? { createdAt: { lt: after.createdAt } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      include: { customer: { select: { id: true, name: true, email: true } } },
    });
    return {
      object: 'list' as const,
      has_more: rows.length > limit,
      data: rows.slice(0, limit).map(row => ({
        object: 'promotion_grant' as const,
        id: row.id,
        kind: row.kind,
        mode: row.mode,
        currency: row.currency,
        amount: minor(row.amountMinor),
        source_id: row.sourceId,
        channel: row.channel,
        customer: row.customer,
        created_at: row.createdAt.toISOString(),
      })),
    };
  }
}

/** For tests: how a code is made. */
export const referralCodeShape = new RegExp(`^[${codeAlphabet}]{${codeLength}}$`);
