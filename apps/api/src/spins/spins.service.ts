import { FraudService } from '../fraud/fraud.js';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { type LedgerMode, Prisma, type Reseller, type Spin, type SpinAllowance } from '../generated/prisma/client.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { FxService } from '../fx/fx.service.js';
import { walletCurrencies } from '../ledger/wallet.service.js';
import { CustomerWalletsService } from '../checkout/customer-wallets.js';
import { StoreSellers } from '../checkout/store-sellers.js';

/** Spins a customer may take per day (UTC) where the market sets none (admins set it per market: `countries.spin_daily_limit`). */
export const spinDailyLimit = 2;

/** A market's wheel: its 10 slots and what each customer can win in all, in its currency's minor units (admins set both). */
export type SpinWheel = { country: string; currency: string; slots: number[]; total: number };

/**
 * One spin's win: a slot of the wheel chosen at random among those that still fit what the customer can win
 * (`left`, in minor units), so every spin is a fair turn of the whole wheel until the last few units, and the wins add
 * up to exactly the total however many spins it takes. Null once nothing is left.
 */
export function spinWin(left: number, slots: readonly number[], random: (max: number) => number = max => randomInt(max)): { amount: number; segment: number } | null {
  const fitting = slots.map((amount, index) => ({ amount, segment: index })).filter(item => item.amount <= left);
  return fitting.length ? fitting[random(fitting.length)] : null;
}

/** Coins Spin and win paid in before US dollars: their spins' `amount` is in the coin's base units, so `cents` counts. */
const legacyCoins = new Set(['USDT', 'USDC', 'BUSD', 'DAI', 'BNB']);

const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message);
const usd = (cents: number) => (cents / 100).toFixed(2);
const startOfDay = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const nextDay = (now = new Date()) => new Date(startOfDay(now).getTime() + 24 * 60 * 60_000);
const publicClaimDays = 30;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
/** The gates whose refusal the status page explains instead of failing. */
const gateCodes = ['email_not_verified', 'store_unavailable', 'country_required', 'phone_required', 'spins_blocked'];
const notOpen = () => conflict('spins_not_enabled', 'Spin and win is not available in your country yet.');

/** Where a customer spins: their store's seller, its mode, the seller's country and currency, and its wheel (null when not set). */
type SpinContext = { mode: LedgerMode; seller: Reseller; country: string; currency: string; wheel: SpinWheel | null };

/** Minor units to US cents, for the `usd` fields older clients read: one rate per currency, 0 where there is none. */
type UsdOf = (amount: number, currency: string) => string;

/**
 * Spin and win (`spin_rewards` switch, off by default), a BitoCard promotion paid in **each market's own currency**:
 * admins set the wheel's 10 slots and what each customer can win in all per market (`countries.spin_slots`,
 * `spin_total_minor`); a market without them has no Spin and win, whatever the switch says. Each customer, once per
 * person (email) and mode across every store, wins up to that total, at most the market's daily limit of spins. Each
 * spin lands on a random slot among those that still fit what is left (`spinWin`, on the server); once the total is won
 * the spins stop until an admin resets the customer (`adminReset`) or everyone who reached it (`adminResetFinished`),
 * which adds the market's total again. Each win is credited at once to the customer's **spin rewards** (`promotions` to
 * `spin_rewards`, in the market's currency, reference `spin_win:<id>`): kept apart from their wallet, never withdrawn,
 * only moved into their store wallet (`exchange`) to buy the store's products. Allowances and rewards from before wins
 * went local are in US dollars: an allowance is moved to its market's currency at its next spin, keeping its progress.
 */
@Injectable()
export class SpinsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly settings: SettingsService,
    private readonly fx: FxService,
    private readonly stores: StoreSellers,
    private readonly customerWallets: CustomerWalletsService,
    private readonly audit: AuditService,
    @Optional() private readonly fraud?: FraudService,
  ) {}

  /** A market's wheel, or null while admins have not set its slots and total (Spin and win is then closed there). */
  async wheel(country: string | null | undefined): Promise<SpinWheel | null> {
    if (!country) return null;
    const market = await this.prisma.country.findUnique({ where: { code: country }, select: { code: true, currency: true, spinSlots: true, spinTotalMinor: true } });
    if (!market || !market.spinSlots.length || !market.spinTotalMinor) return null;
    return { country: market.code, currency: market.currency, slots: market.spinSlots, total: market.spinTotalMinor };
  }

  /** The customer's store seller, mode and market (`store_unavailable` without a country). */
  private async context(customer: CustomerWithStore): Promise<SpinContext> {
    const seller = this.stores.isHouse(customer.store)
      ? await this.stores.sellerFor(customer)
      : await this.prisma.reseller.findUniqueOrThrow({ where: { id: customer.store.resellerId } });
    if (!seller.country) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'store_unavailable', 'This store is not open.');
    const market = await this.prisma.country.findUniqueOrThrow({ where: { code: seller.country }, select: { code: true, currency: true } });
    return { mode: this.stores.mode(customer.store), seller, country: market.code, currency: market.currency, wheel: await this.wheel(market.code) };
  }

  /** The wallets rewards can go to: the store's market's currency, US dollars and every other wallet the customer holds. */
  private async walletsFor(customer: CustomerWithStore, marketCurrency: string) {
    const held = await this.customerWallets
      .walletsOf(customer)
      .then(wallets => wallets.held)
      .catch(() => [] as string[]);
    return [...new Set([...walletCurrencies(marketCurrency), ...held])];
  }

  /** A converter to US dollars for the `usd` fields older clients still read (one rate per currency; "0.00" without one). */
  private async usdOf(currencies: Iterable<string>): Promise<UsdOf> {
    const scale = 1_000_000n;
    const rates = new Map<string, bigint | null>();
    for (const currency of new Set(currencies)) {
      if (currency === 'USD') rates.set(currency, scale);
      else rates.set(currency, await this.fx.exchange(scale, currency, 'USD').then(out => out.amount, () => null));
    }
    return (amount, currency) => {
      const rate = rates.get(currency);
      return rate ? usd(Number((BigInt(amount) * rate) / scale)) : '0.00';
    };
  }

  /** The public Customer Catcher is BitoCard-only and separately enabled per market in Admin > Spin rewards. */
  private async publicContext(storeKey: string | null, askedCountry?: string) {
    const store = await this.stores.resolve(storeKey);
    if (!this.stores.isHouse(store)) throw conflict('public_spins_not_enabled', 'The public wheel is not available on this store.');
    const countryCode = this.stores.isRoot(store) ? askedCountry?.toUpperCase() : store.reseller.country ?? undefined;
    if (!countryCode) throw conflict('country_required', 'Choose your country before you spin.');
    const country = await this.prisma.country.findUnique({ where: { code: countryCode } });
    if (!country || !country.publicSpinsEnabled) throw conflict('public_spins_not_enabled', 'The public wheel is not open in this country yet.');
    const seller = await this.stores.seller(store, country.code);
    if (!(await this.settings.isOn('spin_rewards', seller.id))) throw conflict('spins_not_enabled', 'Spin and win is not available in this country yet.');
    const wheel = await this.wheel(country.code);
    if (!wheel) throw conflict('spins_not_enabled', 'Spin and win is not available in this country yet.');
    return { store, country, wheel, mode: this.stores.mode(store) };
  }

  private publicWins(row: { wins: Prisma.JsonValue }) {
    return (Array.isArray(row.wins) ? row.wins : []) as Array<{ id: string; number: number; amount?: number; currency?: string; usd: string; segment: number; created_at: string }>;
  }

  /** The wheel's slots as clients draw them: `amount` in the market currency's minor units, `usd` for older clients. */
  private segments(wheel: SpinWheel | null, usdOf: UsdOf) {
    return wheel ? wheel.slots.map((amount, index) => ({ index, amount, currency: wheel.currency, usd: usdOf(amount, wheel.currency) })) : [];
  }

  private presentPublic(
    row: { status: string; limit: number; spinsUsed: number; wonCents: number; currency: string; wins: Prisma.JsonValue; expiresAt: Date; invalidatedReason: string | null },
    wheel: SpinWheel,
    usdOf: UsdOf,
  ) {
    const active = row.status === 'active' && row.expiresAt > new Date();
    const finished = row.spinsUsed >= row.limit || row.wonCents >= wheel.total;
    return {
      object: 'public_spin_rewards' as const,
      enabled: active && !finished,
      reason: active ? null : row.status === 'invalidated' ? row.invalidatedReason : row.status,
      currency: wheel.currency,
      segments: this.segments(wheel, usdOf),
      daily_limit: row.limit,
      allowance: {
        won: row.wonCents,
        currency: row.currency,
        won_usd: usdOf(row.wonCents, row.currency),
        spins_used: row.spinsUsed,
        today_left: finished ? 0 : Math.max(0, row.limit - row.spinsUsed),
        daily_limit: row.limit,
        next_spin_at: null,
        finished,
      },
      recent: this.publicWins(row).toReversed(),
      rewards: {
        amount: row.wonCents,
        currency: row.currency,
        balances: row.wonCents ? [{ currency: row.currency, amount: row.wonCents }] : [],
        usd: usdOf(row.wonCents, row.currency),
        exchange_currencies: [],
      },
      claim_expires_at: row.expiresAt.toISOString(),
    };
  }

  /** Reads the visitor claim named by the opaque storefront cookie, or an empty wheel. */
  async publicStatus(storeKey: string | null, country: string | undefined, token?: string) {
    const context = await this.publicContext(storeKey, country);
    const usdOf = await this.usdOf([context.wheel.currency]);
    const row = token ? await this.prisma.publicSpinClaim.findUnique({ where: { tokenHash: tokenHash(token) } }) : null;
    if (row && row.storeId === context.store.id && row.countryCode === context.country.code && row.mode === context.mode && row.currency === context.wheel.currency) {
      if (row.status === 'active' && row.expiresAt <= new Date()) {
        const expired = await this.prisma.publicSpinClaim.update({ where: { id: row.id }, data: { status: 'expired' } });
        return this.presentPublic(expired, context.wheel, usdOf);
      }
      return this.presentPublic(row, context.wheel, usdOf);
    }
    const limit = context.country.publicSpinLimit;
    return this.presentPublic(
      { status: 'active', limit, spinsUsed: 0, wonCents: 0, currency: context.wheel.currency, wins: [], expiresAt: new Date(Date.now() + publicClaimDays * 86_400_000), invalidatedReason: null },
      context.wheel,
      usdOf,
    );
  }

  /** One of the visitor's spins. The returned token is kept only in an HttpOnly storefront cookie. */
  async publicSpin(storeKey: string | null, country: string | undefined, token?: string) {
    const context = await this.publicContext(storeKey, country);
    const wheel = context.wheel;
    let raw = token;
    let claim = raw ? await this.prisma.publicSpinClaim.findUnique({ where: { tokenHash: tokenHash(raw) } }) : null;
    // A claim from before wins went local is replaced by a new one in the market's currency.
    if (claim && claim.status === 'active' && claim.currency !== wheel.currency) claim = null;
    if (!claim) {
      raw = randomBytes(32).toString('base64url');
      const limit = context.country.publicSpinLimit;
      claim = await this.prisma.publicSpinClaim.create({
        data: {
          tokenHash: tokenHash(raw),
          storeId: context.store.id,
          countryCode: context.country.code,
          mode: context.mode,
          limit,
          currency: wheel.currency,
          // Wins are drawn spin by spin (`spinWin`); what the visitor won counts towards the account's total once claimed.
          schedule: [],
          expiresAt: new Date(Date.now() + publicClaimDays * 86_400_000),
        },
      });
    }
    if (claim.storeId !== context.store.id || claim.countryCode !== context.country.code || claim.mode !== context.mode) throw conflict('claim_invalid', 'This spin claim belongs to another store or country.');
    if (claim.status !== 'active' || claim.expiresAt <= new Date()) throw conflict('claim_expired', 'This spin claim is no longer available.');
    if (claim.spinsUsed >= claim.limit) throw conflict('public_spins_finished', 'Create an account to claim your wins and keep spinning.');
    // Drawn from what this claim has won so far; the transaction below refuses it if another spin got in first.
    const win = spinWin(wheel.total - claim.wonCents, wheel.slots);
    if (!win) throw conflict('public_spins_finished', 'Create an account to claim your wins.');
    const usdOf = await this.usdOf([wheel.currency]);
    const outcome = {
      id: randomUUID(),
      number: claim.spinsUsed + 1,
      amount: win.amount,
      currency: wheel.currency,
      usd: usdOf(win.amount, wheel.currency),
      segment: win.segment,
      created_at: new Date().toISOString(),
    };
    const updated = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM public_spin_claims WHERE id = ${claim!.id}::uuid FOR UPDATE`;
      const fresh = await tx.publicSpinClaim.findUniqueOrThrow({ where: { id: claim!.id } });
      if (fresh.status !== 'active' || fresh.spinsUsed !== outcome.number - 1) throw conflict('spin_in_progress', 'Your last spin is still being counted. Try again.');
      return tx.publicSpinClaim.update({
        where: { id: fresh.id },
        data: { spinsUsed: { increment: 1 }, wonCents: { increment: win.amount }, wins: [...this.publicWins(fresh), outcome] as Prisma.InputJsonValue },
      });
    });
    const status = this.presentPublic(updated, wheel, usdOf);
    return { token: raw!, spin: { object: 'spin' as const, ...outcome, allowance: status.allowance }, status };
  }

  private async invalidatePublicClaim(id: string, reason: string) {
    return this.prisma.publicSpinClaim.update({ where: { id }, data: { status: 'invalidated', invalidatedReason: reason } });
  }

  /** What a signed-in customer may claim on first login; also invalidates an ineligible or already-used claim. */
  async publicClaimStatus(customer: CustomerWithStore, token?: string) {
    if (!token) return null;
    const claim = await this.prisma.publicSpinClaim.findUnique({ where: { tokenHash: tokenHash(token) } });
    if (!claim || claim.storeId !== customer.storeId) return null;
    if (claim.status !== 'active') return { object: 'public_spin_claim', status: claim.status, reason: claim.invalidatedReason, message: claim.invalidatedReason === 'daily_limit' ? 'Your saved visitor spins expired because you already used today’s registered spins.' : null };
    if (claim.expiresAt <= new Date()) {
      await this.prisma.publicSpinClaim.update({ where: { id: claim.id }, data: { status: 'expired' } });
      return { object: 'public_spin_claim', status: 'expired', reason: 'expired', message: 'Your saved visitor spins have expired.' };
    }
    const context = await this.context(customer);
    if (context.mode !== claim.mode || context.country !== claim.countryCode || !context.wheel || context.wheel.currency !== claim.currency) {
      await this.invalidatePublicClaim(claim.id, 'market_changed');
      return { object: 'public_spin_claim', status: 'invalidated', reason: 'market_changed', message: 'Those visitor spins were for another market and cannot be claimed here.' };
    }
    const earlier = await this.prisma.publicSpinClaim.findFirst({ where: { id: { not: claim.id }, mode: context.mode, status: 'claimed', customer: { email: customer.email.toLowerCase() } }, select: { id: true } });
    if (earlier) {
      await this.invalidatePublicClaim(claim.id, 'already_claimed');
      return { object: 'public_spin_claim', status: 'invalidated', reason: 'already_claimed', message: 'This account has already claimed a Customer Catcher win.' };
    }
    const allowance = await this.prisma.spinAllowance.findFirst({ where: { customerId: customer.id, mode: context.mode } });
    if (allowance) {
      const limit = await this.dailyLimit(context.country);
      const reason = (await this.spinsToday(allowance.id)) >= limit ? 'daily_limit' : 'already_started';
      await this.invalidatePublicClaim(claim.id, reason);
      return {
        object: 'public_spin_claim', status: 'invalidated', reason,
        message: reason === 'daily_limit' ? 'Your saved visitor spins were removed because you already used today’s registered spins.' : 'This account has already started Spin and win, so the visitor claim cannot be added.',
      };
    }
    const currencies = await this.walletsFor(customer, context.currency);
    const won = BigInt(claim.wonCents);
    const amounts = (
      await Promise.all(
        currencies.map(async currency => ({
          currency,
          amount: currency === claim.currency ? Number(won) : await this.fx.convert(won, claim.currency, currency).then(out => Number(out.amount), () => 0),
        })),
      )
    ).filter(item => item.amount > 0);
    const usdOf = await this.usdOf([claim.currency]);
    return { object: 'public_spin_claim', status: 'active', reason: null, amount: claim.wonCents, won_currency: claim.currency, usd: usdOf(claim.wonCents, claim.currency), spins: claim.spinsUsed, currencies: amounts };
  }

  /** Credits the whole visitor total once to one of the customer's store wallets. */
  async claimPublic(customer: CustomerWithStore, token: string | undefined, currencyAsked: string) {
    if (!customer.emailVerifiedAt) throw conflict('email_not_verified', 'Confirm your email before claiming your wins.');
    const status = await this.publicClaimStatus(customer, token);
    if (!status || status.status !== 'active' || !token) throw conflict('claim_invalid', status?.message ?? 'There is no visitor win to claim.');
    const claim = await this.prisma.publicSpinClaim.findUniqueOrThrow({ where: { tokenHash: tokenHash(token) } });
    if (claim.spinsUsed < 1) throw conflict('nothing_to_exchange', 'Spin first, then claim your win.');
    const selected = status.currencies?.find(item => item.currency === currencyAsked.toUpperCase());
    if (!selected) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'currency_unsupported', 'Choose one of your wallets.', 'currency');
    const context = await this.context(customer);
    const wheel = context.wheel;
    if (!wheel) throw notOpen();
    const amount = BigInt(selected.amount);
    const id = randomUUID();
    const entry = await this.ledger.prepare({
      mode: claim.mode,
      type: 'public_spin_claim',
      reference: `public_spin_claim:${claim.id}`,
      description: 'Customer Catcher spin wins',
      metadata: { public_spin_claim_id: claim.id, won: claim.wonCents, won_currency: claim.currency, spins: claim.spinsUsed },
      lines: [
        { account: { kind: 'promotions', currency: selected.currency }, debit: amount },
        { account: { kind: 'customer_wallet', currency: selected.currency, customerId: customer.id }, credit: amount },
      ],
    });
    await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM public_spin_claims WHERE id = ${claim.id}::uuid FOR UPDATE`;
      const fresh = await tx.publicSpinClaim.findUniqueOrThrow({ where: { id: claim.id } });
      if (fresh.status !== 'active') throw conflict('claim_invalid', 'This visitor win has already been handled.');
      await tx.spinAllowance.create({
        data: {
          customerId: customer.id,
          mode: claim.mode,
          emailKey: customer.email.toLowerCase(),
          schedule: [],
          currency: wheel.currency,
          country: context.country,
          totalCents: wheel.total,
          spinsUsed: claim.spinsUsed,
          wonCents: Math.min(claim.wonCents, wheel.total),
        },
      }).catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict('claimed_elsewhere', 'This account has already started or claimed Spin and win.');
        throw error;
      });
      await this.ledger.write(tx, entry);
      await tx.publicSpinClaim.update({ where: { id: claim.id }, data: { status: 'claimed', customerId: customer.id, claimCurrency: selected.currency, claimAmountMinor: amount, claimedAt: new Date() } });
    });
    const usdOf = await this.usdOf([claim.currency]);
    return { object: 'public_spin_claim', id, status: 'claimed', usd: usdOf(claim.wonCents, claim.currency), currency: selected.currency, amount: Number(amount) };
  }

  /**
   * The customer's context once every gate passes; throws the gate's refusal otherwise: a confirmed email, their store
   * open (a reseller's published), the promotion switched on for the store's seller, the market's wheel set by admins,
   * and not started at another store.
   */
  private async gate(customer: CustomerWithStore): Promise<SpinContext & { wheel: SpinWheel; phone: string | null }> {
    if (!customer.emailVerifiedAt) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'email_not_verified', 'Confirm your email first: enter the code we emailed you.');
    }
    if (!this.stores.isHouse(customer.store)) await this.stores.seller(customer.store, '');
    const context = await this.context(customer);
    if (!(await this.settings.isOn('spin_rewards', context.seller.id))) throw notOpen();
    if (!context.wheel) throw notOpen();
    const other = await this.prisma.spinAllowance.findUnique({ where: { mode_emailKey: { mode: context.mode, emailKey: customer.email.toLowerCase() } }, select: { customerId: true } });
    if (other && other.customerId !== customer.id) throw conflict('claimed_elsewhere', 'You have already had your Spin and win at another store.');
    // One person, one wheel: a confirmed mobile number (when admins require it), one allowance per number, never a blocked one.
    const phone = this.fraud ? await this.fraud.checkSpinner(customer, context.mode) : null;
    return { ...context, wheel: context.wheel, phone };
  }

  /** The customer's progress, without the total or how many spins are left: what they have won and today's spins. */
  private present(allowance: SpinAllowance | null, today: number, limit: number, usdOf: UsdOf) {
    if (!allowance) return null;
    const left = allowance.totalCents - allowance.wonCents;
    const todayLeft = left > 0 ? Math.max(0, limit - today) : 0;
    return {
      won: allowance.wonCents,
      currency: allowance.currency,
      won_usd: usdOf(allowance.wonCents, allowance.currency),
      spins_used: allowance.spinsUsed,
      today_left: todayLeft,
      daily_limit: limit,
      next_spin_at: left > 0 && todayLeft === 0 ? nextDay().toISOString() : null,
      finished: left <= 0,
    };
  }

  /** The customer's spin rewards in each currency they hold some (minor units), not yet moved into their wallet. */
  private async rewards(customerId: string, mode: LedgerMode) {
    const accounts = await this.prisma.ledgerAccount.findMany({
      where: { kind: 'spin_rewards', customerId, mode, balanceMinor: { gt: 0n } },
      select: { currency: true, balanceMinor: true },
      orderBy: { currency: 'asc' },
    });
    return accounts.map(account => ({ currency: account.currency, amount: account.balanceMinor }));
  }

  /** What a spin won, in its currency's minor units: older spins were in US cents (and before that in coins, valued in cents). */
  private spinMoney(spin: Spin) {
    return legacyCoins.has(spin.asset) ? { amount: spin.cents, currency: 'USD' } : { amount: Number(spin.amount), currency: spin.asset };
  }

  private presentSpin(spin: Spin, usdOf: UsdOf) {
    const money = this.spinMoney(spin);
    return { id: spin.id, number: spin.number, ...money, usd: usdOf(money.amount, money.currency), segment: spin.segment, created_at: spin.createdAt.toISOString() };
  }

  /** The market's spins per day (`countries.spin_daily_limit`, set by admins on Settings > Markets). */
  private async dailyLimit(country: string | null | undefined) {
    if (!country) return spinDailyLimit;
    const market = await this.prisma.country.findUnique({ where: { code: country }, select: { spinDailyLimit: true } });
    return market?.spinDailyLimit ?? spinDailyLimit;
  }

  private spinsToday(allowanceId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    return db.spin.count({ where: { allowanceId, createdAt: { gte: startOfDay() } } });
  }

  /** The wheel, the customer's progress and their latest wins; why they cannot spin, if they cannot. */
  async status(customer: CustomerWithStore) {
    let reason: string | null = null;
    try {
      await this.gate(customer);
    } catch (error) {
      if (!(error instanceof ApiError) || !(gateCodes.includes(error.code) || error.code === 'spins_not_enabled' || error.code === 'claimed_elsewhere')) throw error;
      reason = error.code === 'spins_not_enabled' || error.code === 'store_unavailable' || error.code === 'country_required' ? 'not_enabled' : error.code;
    }
    const market = await this.context(customer).catch(() => null);
    const mode = market?.mode ?? this.stores.mode(customer.store);
    let allowance = await this.prisma.spinAllowance.findFirst({ where: { customerId: customer.id, mode } });
    if (allowance && market?.wheel) allowance = await this.inMarket(allowance, market.wheel);
    const limit = await this.dailyLimit(market?.country);
    // Every win, newest first: an allowance has at most 100 spins shown, so the dialog pages through them all.
    const recent = allowance ? await this.prisma.spin.findMany({ where: { allowanceId: allowance.id }, orderBy: { number: 'desc' }, take: 100 }) : [];
    const balances = await this.rewards(customer.id, mode);
    const usdOf = await this.usdOf([
      ...(market?.wheel ? [market.wheel.currency] : []),
      ...(allowance ? [allowance.currency] : []),
      ...balances.map(item => item.currency),
      ...recent.map(spin => this.spinMoney(spin).currency),
    ]);
    const currency = market?.currency ?? allowance?.currency ?? 'USD';
    const home = balances.find(item => item.currency === currency);
    return {
      object: 'spin_rewards' as const,
      mode,
      enabled: reason === null && (!allowance || allowance.wonCents < allowance.totalCents),
      reason,
      currency,
      segments: this.segments(market?.wheel ?? null, usdOf),
      daily_limit: limit,
      allowance: this.present(allowance, allowance ? await this.spinsToday(allowance.id) : 0, limit, usdOf),
      recent: recent.map(spin => this.presentSpin(spin, usdOf)),
      rewards: {
        /** The rewards in the market's currency; `balances` lists every currency held (older rewards are in US dollars). */
        amount: Number(home?.amount ?? 0n),
        currency,
        balances: balances.map(item => ({ currency: item.currency, amount: Number(item.amount) })),
        usd: usd(balances.reduce((sum, item) => sum + Math.round(Number(usdOf(Number(item.amount), item.currency)) * 100), 0)),
        exchange_currencies: market ? await this.walletsFor(customer, market.currency) : walletCurrencies(undefined),
      },
    };
  }

  /**
   * The allowance counted in its market's currency: one from before wins went local (US dollars), or from another
   * market, is moved to this wheel keeping its progress (the share already won of the total), so a finished allowance
   * stays finished. Rewards already won stay as they are.
   */
  private async inMarket(allowance: SpinAllowance, wheel: SpinWheel) {
    if (allowance.currency === wheel.currency && allowance.country === wheel.country) return allowance;
    if (allowance.currency === wheel.currency) {
      return this.prisma.spinAllowance.update({ where: { id: allowance.id }, data: { country: wheel.country } });
    }
    const won = allowance.wonCents >= allowance.totalCents ? wheel.total : Math.min(wheel.total, Math.round((allowance.wonCents / Math.max(1, allowance.totalCents)) * wheel.total));
    await this.prisma.spinAllowance.updateMany({
      where: { id: allowance.id, currency: allowance.currency, wonCents: allowance.wonCents },
      data: { currency: wheel.currency, country: wheel.country, totalCents: wheel.total, wonCents: won },
    });
    return this.prisma.spinAllowance.findUniqueOrThrow({ where: { id: allowance.id } });
  }

  /** The customer's allowance in this mode, started now if it is their first spin, counted in the market's currency. */
  private async allowanceFor(customer: CustomerWithStore, mode: LedgerMode, wheel: SpinWheel) {
    const existing = await this.prisma.spinAllowance.findFirst({ where: { customerId: customer.id, mode } });
    if (existing) return this.inMarket(existing, wheel);
    try {
      return await this.prisma.spinAllowance.create({
        data: { customerId: customer.id, mode, emailKey: customer.email.toLowerCase(), schedule: [], currency: wheel.currency, country: wheel.country, totalCents: wheel.total },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      // Started by a parallel spin (theirs), or the same person at another store first.
      const raced = await this.prisma.spinAllowance.findFirst({ where: { customerId: customer.id, mode } });
      if (raced) return this.inMarket(raced, wheel);
      throw conflict('claimed_elsewhere', 'You have already had your Spin and win at another store.');
    }
  }

  /** One spin: a random win of what the customer can still win (`spinWin`), credited to their spin rewards at once. Once per number. */
  async spin(customer: CustomerWithStore) {
    const context = await this.gate(customer);
    const wheel = context.wheel;
    const allowance = await this.allowanceFor(customer, context.mode, wheel);
    // The number it is spun with is kept, so moving the number to a new account never spins again.
    if (context.phone && !allowance.phone) await this.prisma.spinAllowance.updateMany({ where: { id: allowance.id, phone: null }, data: { phone: context.phone } });
    const limit = await this.dailyLimit(context.country);
    const number = allowance.spinsUsed + 1;
    // Drawn from the allowance as read; the transaction refuses it if another spin was counted in between.
    const win = spinWin(allowance.totalCents - allowance.wonCents, wheel.slots);
    if (!win) throw conflict('spins_finished', 'You have won everything Spin and win gives for now.');
    const amount = BigInt(win.amount);
    const id = randomUUID();
    const entry = await this.ledger.prepare({
      mode: context.mode,
      type: 'spin_win',
      reference: `spin_win:${id}`,
      description: `Spin and win: ${wheel.currency} ${win.amount}`,
      metadata: { spin_id: id, amount: win.amount, currency: wheel.currency },
      lines: [
        { account: { kind: 'promotions', currency: wheel.currency }, debit: amount },
        { account: { kind: 'spin_rewards', currency: wheel.currency, customerId: customer.id }, credit: amount },
      ],
    });
    const spin = await this.prisma.$transaction(async tx => {
      // The allowance row is the lock: one spin at a time per customer, so a number is paid once and the daily limit holds.
      await tx.$queryRaw`SELECT id FROM spin_allowances WHERE id = ${allowance.id}::uuid FOR UPDATE`;
      const fresh = await tx.spinAllowance.findUniqueOrThrow({ where: { id: allowance.id } });
      if (fresh.spinsUsed !== number - 1 || fresh.currency !== wheel.currency) throw conflict('spin_in_progress', 'Your last spin is still being counted. Try again.');
      if ((await this.spinsToday(allowance.id, tx)) >= limit) {
        throw conflict('spin_limit_today', `You have used today’s ${limit === 1 ? 'spin' : `${limit} spins`}. Come back from ${nextDay().toISOString()}.`);
      }
      const created = await tx.spin.create({
        data: { id, allowanceId: allowance.id, customerId: customer.id, mode: context.mode, number, cents: win.amount, asset: wheel.currency, amount, segment: win.segment, priceUsd: null },
      });
      await tx.spinAllowance.update({ where: { id: allowance.id }, data: { spinsUsed: number, wonCents: { increment: win.amount } } });
      await this.ledger.write(tx, entry);
      return created;
    });
    const updated = await this.prisma.spinAllowance.findUniqueOrThrow({ where: { id: allowance.id } });
    const usdOf = await this.usdOf([wheel.currency]);
    return { object: 'spin' as const, ...this.presentSpin(spin, usdOf), allowance: this.present(updated, await this.spinsToday(allowance.id), limit, usdOf)! };
  }

  /**
   * Moves every spin reward the customer holds into one of their store wallets: rewards already in that currency as
   * they are, any other (older rewards in US dollars) at BitoCard's wallet conversion rate (rounded down). One entry;
   * a converted reward goes back to `promotions` in its currency and the wallet is paid from `promotions` in its own.
   * `preview` only quotes; `expected_amount` (what the preview showed) refuses a lower amount (`rate_changed`). Needs
   * no switch: rewards already won are never trapped.
   */
  async exchange(customer: CustomerWithStore, input: { currency?: string; preview?: boolean; expected_amount?: number }) {
    if (!customer.emailVerifiedAt) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'email_not_verified', 'Confirm your email first: enter the code we emailed you.');
    }
    const context = await this.context(customer);
    const currencies = await this.walletsFor(customer, context.currency);
    const currency = (input.currency ?? context.currency).toUpperCase();
    if (!currencies.includes(currency)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'currency_unsupported', `Rewards go to your ${currencies.join(' or ')} wallet.`, 'currency');
    }
    const balances = await this.rewards(customer.id, context.mode);
    if (!balances.length) throw conflict('nothing_to_exchange', 'You have no rewards to move yet.');
    const parts = await Promise.all(
      balances.map(async item => ({
        ...item,
        out: item.currency === currency ? { amount: item.amount, rate: '1' } : await this.fx.convert(item.amount, item.currency, currency).then(out => ({ amount: out.amount, rate: out.rate.toString() })),
      })),
    );
    const total = parts.reduce((sum, part) => sum + part.out.amount, 0n);
    if (total < 1n) throw conflict('nothing_to_exchange', 'Your rewards are too small to move yet: keep spinning.');
    const usdOf = await this.usdOf(balances.map(item => item.currency));
    const rate = parts.length === 1 ? parts[0].out.rate : 'mixed';
    const worth = balances.reduce((sum, item) => sum + Math.round(Number(usdOf(Number(item.amount), item.currency)) * 100), 0);
    const quote = { usd: usd(worth), currency, amount: Number(total), rate, from: balances.map(item => ({ currency: item.currency, amount: Number(item.amount) })) };
    if (input.preview) return { object: 'spin_exchange_preview' as const, ...quote };
    if (input.expected_amount !== undefined && total < BigInt(input.expected_amount)) {
      throw conflict('rate_changed', 'The rate changed. Check the new amount and try again.');
    }
    const id = randomUUID();
    const wallet = { kind: 'customer_wallet' as const, currency, customerId: customer.id };
    const lines = parts.flatMap(part => {
      const rewards = { kind: 'spin_rewards' as const, currency: part.currency, customerId: customer.id };
      if (part.currency === currency) return [{ account: rewards, debit: part.amount }, { account: wallet, credit: part.amount }];
      return [
        { account: rewards, debit: part.amount },
        { account: { kind: 'promotions' as const, currency: part.currency }, credit: part.amount },
        ...(part.out.amount > 0n ? [{ account: { kind: 'promotions' as const, currency }, debit: part.out.amount }, { account: wallet, credit: part.out.amount }] : []),
      ];
    });
    const entry = await this.ledger.prepare({
      mode: context.mode,
      type: 'spin_exchange',
      reference: `spin_exchange:${id}`,
      description: 'Spin and win rewards',
      metadata: { spin_exchange_id: id, from: quote.from },
      lines,
    });
    const usdCents = Number(balances.find(item => item.currency === 'USD')?.amount ?? 0n);
    const created = await this.prisma.$transaction(async tx => {
      const row = await tx.spinExchange.create({
        data: { id, customerId: customer.id, mode: context.mode, amounts: Object.fromEntries(balances.map(item => [item.currency, item.amount.toString()])), usdCents, currency, amountMinor: total, rate },
      });
      // A parallel exchange already moved them: the rewards account's balance check refuses this one.
      await this.ledger.write(tx, entry).catch((error: unknown) => {
        throw error instanceof ApiError && error.code === 'insufficient_funds' ? conflict('nothing_to_exchange', 'Your rewards were just moved.') : error;
      });
      return row;
    });
    return { object: 'spin_exchange' as const, id: created.id, ...quote, created_at: created.createdAt.toISOString() };
  }

  // -- Admin ----------------------------------------------------------------------------------------------------

  /**
   * Lets a customer who has won their total win it again: their allowance's total grows by their market's total, so
   * their spins open again (still within the market's daily limit). Only once they have reached it
   * (`spins_not_finished` before). Audited.
   */
  async adminReset(actorId: string | null, allowanceId: string, reason: string) {
    let before = await this.prisma.spinAllowance.findUnique({ where: { id: allowanceId } });
    if (!before) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such Spin and win.');
    const country = before.country ?? (await this.prisma.customer.findUnique({ where: { id: before.customerId }, select: { country: true } }))?.country;
    const wheel = await this.wheel(country);
    if (!wheel) throw conflict('spins_not_configured', 'Set the wheel’s slots and what each customer can win in this customer’s market first.');
    before = await this.inMarket(before, wheel);
    const done = await this.prisma.spinAllowance.updateMany({
      where: { id: allowanceId, wonCents: { gte: before.totalCents }, totalCents: before.totalCents, currency: wheel.currency },
      data: { totalCents: { increment: wheel.total } },
    });
    if (!done.count) throw conflict('spins_not_finished', 'This customer has not won everything yet, so their spins are still open.');
    const after = await this.prisma.spinAllowance.findUniqueOrThrow({ where: { id: allowanceId }, include: { customer: { select: { email: true } } } });
    await this.audit.record({
      actorId, action: 'spins.reset', targetType: 'spin_allowance', targetId: allowanceId,
      before: { total: before.totalCents, won: before.wonCents, currency: before.currency }, after: { total: after.totalCents, currency: after.currency, reason },
    });
    return this.presentAllowanceAdmin(after);
  }

  /**
   * Resets every customer in a mode who has won their total (as `adminReset` does for one), in one statement: each
   * gets their market's total again, where that market's wheel is set and the allowance is in its currency. Audited.
   */
  async adminResetFinished(actorId: string | null, mode: LedgerMode, reason: string) {
    const reset = await this.prisma.$executeRaw`
      UPDATE spin_allowances a SET total_cents = a.total_cents + c.spin_total_minor, updated_at = now()
      FROM countries c
      WHERE a.mode = ${mode}::"LedgerMode" AND a.won_cents >= a.total_cents
        AND c.code = a.country AND c.currency = a.currency
        AND c.spin_total_minor IS NOT NULL AND cardinality(c.spin_slots) > 0`;
    await this.audit.record({ actorId, action: 'spins.reset_all', targetType: 'spin_allowances', targetId: mode, after: { reset, reason } });
    return { object: 'spin_reset' as const, mode, reset };
  }

  private presentAllowanceAdmin(row: SpinAllowance & { customer: { email: string } }) {
    return {
      object: 'spin_allowance' as const,
      id: row.id,
      mode: row.mode,
      customer: { id: row.customerId, email: row.customer.email },
      currency: row.currency,
      country: row.country,
      won: row.wonCents,
      goal: row.totalCents,
      spins: row.spinsUsed,
      finished: row.wonCents >= row.totalCents,
      updated_at: row.updatedAt.toISOString(),
    };
  }

  /** Customers' allowances in a mode, newest activity first: still spinning, or won their total (`finished`). */
  async adminAllowances(query: { mode?: LedgerMode; finished?: boolean; customer_id?: string }) {
    const mode = query.mode ?? 'live';
    const customer = query.customer_id ? Prisma.sql`AND customer_id = ${query.customer_id}::uuid` : Prisma.empty;
    const state = query.finished === undefined ? Prisma.empty : query.finished ? Prisma.sql`AND won_cents >= total_cents` : Prisma.sql`AND won_cents < total_cents`;
    const ids = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM spin_allowances WHERE mode = ${mode}::"LedgerMode" ${customer} ${state} ORDER BY updated_at DESC LIMIT 200`;
    const rows = await this.prisma.spinAllowance.findMany({
      where: { id: { in: ids.map(row => row.id) } }, include: { customer: { select: { email: true } } }, orderBy: { updatedAt: 'desc' },
    });
    const [finished] = await this.prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS count FROM spin_allowances WHERE mode = ${mode}::"LedgerMode" AND won_cents >= total_cents`;
    return { object: 'list' as const, data: rows.map(row => this.presentAllowanceAdmin(row)), finished: Number(finished?.count ?? 0n) };
  }

  /** Spins in a mode (newest first), what they won in all per currency and how many customers have started. */
  async adminList(query: { mode?: LedgerMode; customer_id?: string }) {
    const mode = query.mode ?? 'live';
    const where = { mode, ...(query.customer_id ? { customerId: query.customer_id } : {}) };
    const [rows, byAsset, customers, exchanged] = await Promise.all([
      this.prisma.spin.findMany({ where, include: { customer: { select: { email: true } } }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.spin.groupBy({ by: ['asset'], where, _sum: { cents: true, amount: true }, _count: { _all: true } }),
      this.prisma.spinAllowance.count({ where: { mode, ...(query.customer_id ? { customerId: query.customer_id } : {}) } }),
      this.prisma.spinExchange.groupBy({ by: ['currency'], where, _sum: { amountMinor: true }, _count: { _all: true } }),
    ]);
    const won = new Map<string, number>();
    for (const item of byAsset) {
      const currency = legacyCoins.has(item.asset) ? 'USD' : item.asset;
      const amount = legacyCoins.has(item.asset) ? (item._sum.cents ?? 0) : Number(item._sum.amount ?? 0n);
      won.set(currency, (won.get(currency) ?? 0) + amount);
    }
    const usdOf = await this.usdOf([...won.keys(), ...rows.map(row => this.spinMoney(row).currency)]);
    return {
      object: 'list' as const,
      data: rows.map(row => ({ ...this.presentSpin(row, usdOf), mode: row.mode, customer: { id: row.customerId, email: row.customer.email } })),
      totals: {
        mode,
        spins: byAsset.reduce((sum, item) => sum + item._count._all, 0),
        won: [...won].map(([currency, amount]) => ({ currency, amount })),
        usd: usd([...won].reduce((sum, [currency, amount]) => sum + Math.round(Number(usdOf(amount, currency)) * 100), 0)),
      },
      customers,
      exchanged: exchanged.map(item => ({ currency: item.currency, amount: Number(item._sum.amountMinor ?? 0n), exchanges: item._count._all })),
    };
  }
}
