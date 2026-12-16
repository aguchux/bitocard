import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { Encryption } from '../common/encryption.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { PrismaService } from '../database/prisma.service.js';
import type { CustomerBankAccount, CustomerPayout, LedgerMode, Prisma } from '../generated/prisma/client.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { minor } from '../ledger/mode.js';
import { EmailService } from '../notifications/email.service.js';
import { InboxService } from '../notifications/inbox.service.js';
import { customerTremendousAddedEmail, formatMoney } from '../notifications/templates.js';
import { PaymentProviders } from '../payments/payment-providers.js';
import { testModeOnly } from '../payments/payments.service.js';
import { ProviderError } from '../payments/provider-error.js';
import type { TransferResult } from '../payments/providers.js';
import { tremendousNextStep } from './destination.js';
import { maskEmail, tremendousCurrencies, type TremendousPayouts } from './tremendous.js';

/** How a Tremendous reward's email stands, in words. */
export function deliveryLabel(status: string | null | undefined) {
  switch (status) {
    case 'SUCCEEDED':
      return 'Email delivered';
    case 'FAILED':
      return 'Email not delivered';
    case 'CANCELED':
      return 'Cancelled';
    case 'SCHEDULED':
    case 'PENDING':
      return 'Email on its way';
    default:
      return null;
  }
}

/** Delivery states still worth reading again (a reward delivered or cancelled no longer changes). */
export const openDeliveries = ['SCHEDULED', 'PENDING', 'FAILED'];

/**
 * Wallet money that can be withdrawn: what came in from top-ups (card, mobile money, the account number, bank deposits,
 * a US dollar top-up once released) and from selling (gift cards, airtime). Bonuses, spin rewards, refunds, money moved
 * between wallets and goodwill adjustments stay spend only.
 */
export const withdrawableEntryTypes = ['customer_top_up', 'customer_deposit', 'funding_release', 'gift_card_sale', 'airtime_sale'];
const payoutType = 'customer_wallet_payout';
const reversalType = 'customer_wallet_payout_reversal';
/** Money loaded onto a virtual card (with its funding fee) leaves BitoCard like a withdrawal, so it is counted as one. */
export const cardOutTypes = ['card_fund'];
/** Money back from a card (a refused load, an unload, a closed card's balance) is withdrawable again at once. */
export const cardBackTypes = ['card_fund_returned', 'card_unload'];

const maxAccounts = 3;
const coolingOffMs = 24 * 60 * 60 * 1000;
const unclearAfterMs = 60 * 60 * 1000;
const dayMs = 86_400_000;
/** The smallest withdrawal from a US dollar wallet (other currencies use their market's minimum). */
export const usdMinimumMinor = 1000n;

/** Who is withdrawing: a customer who passed the cash-out checks (confirmed email, live identity check). */
export type WalletPayoutContext = {
  customer: { id: string; email: string; name: string; storeId: string; country: string | null; store: { name: string } };
  mode: LedgerMode;
  /** The store's market (their home currency's minimum when the customer has no country). */
  country: string;
  verifiedName: string | null;
};

/** The reward and its delivery from a Tremendous result, when it names them. */
export const rewardOf = (result: TransferResult) =>
  result.rewardId ? { rewardId: result.rewardId, deliveryStatus: result.deliveryStatus ?? null, deliveryCheckedAt: new Date() } : {};

const notFound = (what: string) => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', `No such ${what}.`);
const sum = (value: { _sum: { amountMinor: bigint | null } }) => value._sum.amountMinor ?? 0n;

export function presentWalletPayoutAccount(account: CustomerBankAccount) {
  return {
    object: 'wallet_payout_account' as const,
    id: account.id,
    mode: account.mode,
    kind: account.kind,
    name: account.kind === 'tremendous' ? 'Tremendous' : account.bankName,
    /** The masked email for Tremendous, the last four digits otherwise. */
    detail: account.accountNumberLast4,
    account_name: account.accountName,
    payouts_available_from: account.payoutsFrom.toISOString(),
    ready: account.payoutsFrom <= new Date(),
    created_at: account.createdAt.toISOString(),
  };
}

export function presentWalletPayout(payout: CustomerPayout & { bankAccount?: CustomerBankAccount | null }) {
  const delivery = payout.status === 'paid' ? (payout.deliveryStatus ?? null) : payout.cancelledAt ? 'CANCELED' : null;
  return {
    object: 'wallet_payout' as const,
    id: payout.id,
    mode: payout.mode,
    status: payout.status,
    amount: minor(payout.amountMinor),
    currency: payout.currency,
    account: payout.bankAccount ? { kind: payout.bankAccount.kind, name: payout.bankAccount.kind === 'tremendous' ? 'Tremendous' : payout.bankAccount.bankName, detail: payout.bankAccount.accountNumberLast4 } : null,
    failure_reason: payout.failureReason,
    /** The reward's email: SCHEDULED, PENDING, SUCCEEDED, FAILED or CANCELED; null until paid. */
    delivery_status: delivery,
    delivery_label: deliveryLabel(delivery),
    /** The email bounced: the customer can have it sent again. */
    can_resend: payout.status === 'paid' && payout.deliveryStatus === 'FAILED' && !payout.cancelledAt,
    hidden: payout.hiddenAt != null,
    /** Finished (paid or failed) rewards can be hidden from the list. */
    can_hide: payout.status === 'paid' || payout.status === 'failed',
    cancelled_at: payout.cancelledAt?.toISOString() ?? null,
    created_at: payout.createdAt.toISOString(),
    completed_at: payout.completedAt?.toISOString() ?? null,
  };
}

/**
 * Customers withdrawing their wallet money as a Tremendous reward, emailed to their own confirmed address (bitocard.com
 * and resellers' stores alike). Only money from top-ups and sales can go, and only once the market's payout hold has
 * passed since it arrived, so a reversed card payment or sale can still be put right; spending uses the spend-only
 * money first. The amount moves to `customer_payouts_pending` before Tremendous is asked, and back to the wallet only
 * if Tremendous definitely refused or cancelled it; an unclear answer is read back by our reference.
 */
@Injectable()
export class CustomerWalletPayoutsService {
  private readonly logger = new Logger('WalletPayouts');

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly providers: PaymentProviders,
    private readonly email: EmailService,
    private readonly inbox: InboxService,
  ) {}

  private encryption() {
    if (!this.config.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY is not configured');
    return new Encryption(this.config.ENCRYPTION_KEY);
  }

  private async holdDays(context: WalletPayoutContext) {
    const country = await this.prisma.country.findUnique({ where: { code: context.customer.country ?? context.country } });
    return { holdDays: country?.payoutHoldDays ?? 15, minimum: country?.minWithdrawalMinor ?? 0n, currency: country?.currency ?? null };
  }

  /**
   * What the wallet in `currency` can withdraw now. From its postings: money from top-ups and sales that arrived before
   * the hold (`matured`), less what spending took beyond the spend-only money (`other`), less what was withdrawn
   * (net of failed withdrawals), never more than the balance.
   */
  async withdrawable(
    customerId: string,
    mode: LedgerMode,
    currency: string,
    holdDays: number,
    db: Pick<Prisma.TransactionClient, 'ledgerPosting' | 'ledgerAccount'> = this.prisma,
    walletId?: string,
  ) {
    // Inside a transaction the account is looked up first, outside it (the transaction holds the connection).
    const accountId = walletId ?? (await this.ledger.accountId(mode, { kind: 'customer_wallet', currency, customerId }));
    const account = await db.ledgerAccount.findUniqueOrThrow({ where: { id: accountId } });
    const cutoff = new Date(Date.now() - Math.max(holdDays, 0) * dayMs);
    const payouts = [payoutType, reversalType, ...cardOutTypes, ...cardBackTypes];
    // One after another: inside a transaction the queries share its one connection.
    const total = async (where: Prisma.LedgerPostingWhereInput) => sum(await db.ledgerPosting.aggregate({ where: { accountId, ...where }, _sum: { amountMinor: true } }));
    const matured = await total({ amountMinor: { lt: 0n }, entry: { type: { in: withdrawableEntryTypes }, createdAt: { lte: cutoff } } });
    const waiting = await total({ amountMinor: { lt: 0n }, entry: { type: { in: withdrawableEntryTypes }, createdAt: { gt: cutoff } } });
    const other = await total({ amountMinor: { lt: 0n }, entry: { type: { notIn: [...withdrawableEntryTypes, ...payouts] } } });
    const spent = await total({ amountMinor: { gt: 0n }, entry: { type: { notIn: payouts } } });
    const withdrawn = await total({ amountMinor: { gt: 0n }, entry: { type: { in: [payoutType, ...cardOutTypes] } } });
    const returned = await total({ amountMinor: { lt: 0n }, entry: { type: { in: [reversalType, ...cardBackTypes] } } });
    // Spending takes the spend-only money first, then money already past its hold.
    const fromWithdrawable = spent + other > 0n ? spent + other : 0n;
    const net = -matured - fromWithdrawable - (withdrawn + returned);
    const available = net < 0n ? 0n : net > account.balanceMinor ? account.balanceMinor : net;
    return { accountId, balance: account.balanceMinor, available, waiting: -waiting };
  }

  /** The withdrawable money of each wallet the customer holds, with the hold and the minimums. */
  async summary(context: WalletPayoutContext) {
    const { holdDays, minimum, currency: home } = await this.holdDays(context);
    const accounts = await this.prisma.ledgerAccount.findMany({ where: { kind: 'customer_wallet', mode: context.mode, ownerKey: `customer:${context.customer.id}` }, select: { currency: true } });
    const currencies = [...new Set([...(home ? [home] : []), 'USD', ...accounts.map(item => item.currency)])];
    const wallets = [];
    for (const currency of currencies) {
      const figures = await this.withdrawable(context.customer.id, context.mode, currency, holdDays);
      wallets.push({
        currency,
        balance: minor(figures.balance),
        available: minor(figures.available),
        /** Top-ups and sales still inside the hold. */
        waiting: minor(figures.waiting > figures.balance ? figures.balance : figures.waiting),
        minimum: minor(currency === 'USD' ? usdMinimumMinor : currency === home ? minimum : 0n),
        tremendous: tremendousCurrencies.has(currency),
      });
    }
    return {
      object: 'wallet_withdrawals' as const,
      mode: context.mode,
      hold_days: holdDays,
      /** Payouts through Tremendous can be sent now (always in the sandbox). */
      tremendous_available: context.mode === 'test' || this.providers.tremendousReady(),
      wallets,
    };
  }

  async accounts(customerId: string, mode: LedgerMode) {
    const rows = await this.prisma.customerBankAccount.findMany({ where: { customerId, mode, removedAt: null, kind: 'tremendous' }, orderBy: { createdAt: 'asc' } });
    return { object: 'list' as const, data: rows.map(presentWalletPayoutAccount) };
  }

  /** Tremendous payouts to the customer's own confirmed email, in their verified name (live), after a 24-hour wait. */
  async addTremendous(context: WalletPayoutContext) {
    const { customer, mode } = context;
    if (mode === 'live' && !this.providers.tremendousReady()) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'tremendous_unavailable', 'Payouts through Tremendous are not available right now.');
    }
    const existing = await this.prisma.customerBankAccount.findMany({ where: { customerId: customer.id, mode, removedAt: null } });
    if (existing.length >= maxAccounts) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_limit_reached', `You can have up to ${maxAccounts} payout accounts. Remove one first.`);
    }
    const email = customer.email.toLowerCase();
    if (existing.some(item => item.kind === 'tremendous' && this.encryption().decrypt(item.accountNumberEncrypted).toLowerCase() === email)) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_exists', 'Tremendous payouts to this email are already set up.');
    }
    const { currency } = await this.holdDays(context);
    const masked = maskEmail(email);
    const payoutsFrom = new Date(Date.now() + (mode === 'live' ? coolingOffMs : 0));
    const account = await this.prisma.customerBankAccount.create({
      data: {
        customerId: customer.id,
        mode,
        kind: 'tremendous',
        country: customer.country ?? context.country,
        currency: currency ?? 'USD',
        bankCode: 'tremendous',
        bankName: 'Tremendous',
        accountNumberEncrypted: this.encryption().encrypt(email),
        accountNumberLast4: masked,
        accountName: context.verifiedName ?? customer.name,
        payoutsFrom,
      },
    });
    const when = payoutsFrom.toUTCString().replace(':00 GMT', ' UTC');
    if (mode === 'live') {
      await this.email
        .send(customerTremendousAddedEmail(customer.email, { store: customer.store.name, masked, payoutsFrom: when }))
        .catch(error => this.logger.warn({ err: error, customerId: customer.id }, 'Could not email the payout account notice'));
    }
    await this.inbox.customer({ customerId: customer.id, storeId: customer.storeId }, 'customer.security.bank_account_added', {
      subject: account.id,
      title: 'Tremendous payouts added',
      body: `Withdrawals can be emailed to ${masked} as a Tremendous reward from ${when}. If this was not you, remove it and change your password.`,
      link: '/account/wallet/withdraw',
      mode,
    });
    return presentWalletPayoutAccount(account);
  }

  async removeAccount(customerId: string, mode: LedgerMode, id: string) {
    const removed = await this.prisma.customerBankAccount.updateMany({ where: { id, customerId, mode, removedAt: null, kind: 'tremendous' }, data: { removedAt: new Date() } });
    if (!removed.count) throw notFound('payout account');
    return { object: 'wallet_payout_account' as const, id, removed: true };
  }

  /** The customer's Tremendous withdrawals, newest first; hidden ones only when asked for. */
  async list(customerId: string, mode: LedgerMode, options: { hidden?: boolean } = {}) {
    const rows = await this.prisma.customerPayout.findMany({
      where: { customerId, mode, bankAccount: { kind: 'tremendous' }, hiddenAt: options.hidden ? { not: null } : null },
      include: { bankAccount: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const hidden = options.hidden ? rows.length : await this.prisma.customerPayout.count({ where: { customerId, mode, bankAccount: { kind: 'tremendous' }, hiddenAt: { not: null } } });
    return { object: 'list' as const, data: rows.map(presentWalletPayout), hidden_count: hidden };
  }

  private async own(customerId: string, mode: LedgerMode, id: string) {
    const payout = await this.prisma.customerPayout.findFirst({ where: { id, customerId, mode, bankAccount: { kind: 'tremendous' } }, include: { bankAccount: true } });
    if (!payout) throw notFound('payout');
    return payout;
  }

  /** One withdrawal; a paid one whose email has not settled is read from Tremendous first. */
  async get(customerId: string, mode: LedgerMode, id: string) {
    let payout = await this.own(customerId, mode, id);
    if (payout.status === 'paid' && payout.rewardId && openDeliveries.includes(payout.deliveryStatus ?? 'PENDING') && !payout.cancelledAt) {
      const client = this.providers.tremendousByName(payout.provider);
      if (client) {
        await this.readDelivery(payout, client).catch(error => this.logger.warn({ err: error, payoutId: id }, 'Could not read the reward'));
        payout = await this.own(customerId, mode, id);
      }
    }
    return presentWalletPayout(payout);
  }

  /** Hides a finished withdrawal from the list, or shows it again. */
  async hide(customerId: string, mode: LedgerMode, id: string, hidden: boolean) {
    const payout = await this.own(customerId, mode, id);
    if (payout.status !== 'paid' && payout.status !== 'failed') {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'payout_in_progress', 'This withdrawal is still on its way. You can hide it once it is finished.');
    }
    const updated = await this.prisma.customerPayout.update({ where: { id }, data: { hiddenAt: hidden ? new Date() : null }, include: { bankAccount: true } });
    return presentWalletPayout(updated);
  }

  /** The reward's email bounced: Tremendous sends it again to the same address. */
  async resend(customerId: string, mode: LedgerMode, id: string) {
    const payout = await this.own(customerId, mode, id);
    return presentWalletPayout({ ...(await this.resendReward(payout)), bankAccount: payout.bankAccount });
  }

  /** Resends a paid reward whose delivery failed (customers and admins). */
  async resendReward(payout: CustomerPayout) {
    if (payout.status !== 'paid' || payout.deliveryStatus !== 'FAILED' || payout.cancelledAt || !payout.rewardId) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'resend_unavailable', 'Only a reward whose email was not delivered can be sent again.');
    }
    const client = this.providers.tremendousByName(payout.provider);
    if (!client) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous is not available right now.');
    try {
      await client.resend(payout.rewardId);
    } catch (error) {
      if (error instanceof ProviderError && error.definite) {
        throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'resend_unavailable', 'Tremendous would not send this reward again.');
      }
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous did not answer. Try again shortly.');
    }
    return this.prisma.customerPayout.update({ where: { id: payout.id }, data: { deliveryStatus: 'PENDING', deliveryCheckedAt: new Date() } });
  }

  /**
   * Cancels a paid reward whose email failed (admins): Tremendous takes it back (refused once redeemed), and the money
   * returns to the customer's wallet, where it stays withdrawable. Claimed first, so it is cancelled and returned once.
   */
  async cancelReward(id: string, reason: string) {
    let payout = await this.prisma.customerPayout.findUnique({ where: { id }, include: { bankAccount: true } });
    if (!payout || payout.bankAccount.kind !== 'tremendous') throw notFound('payout');
    if (payout.status !== 'paid' || (!payout.cancelledAt && (payout.deliveryStatus !== 'FAILED' || !payout.rewardId))) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'cancel_unavailable', 'Only a paid reward whose email was not delivered can be cancelled.');
    }
    if (!payout.cancelledAt) {
      const client = this.providers.tremendousByName(payout.provider);
      if (!client) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous is not available right now.');
      const claimed = await this.prisma.customerPayout.updateMany({ where: { id, status: 'paid', cancelledAt: null }, data: { cancelledAt: new Date() } });
      if (!claimed.count) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'cancel_unavailable', 'This reward is already being cancelled.');
      try {
        await client.cancel(payout.rewardId!);
      } catch (error) {
        await this.prisma.customerPayout.update({ where: { id }, data: { cancelledAt: null } });
        if (error instanceof ProviderError && error.definite) {
          throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'reward_not_cancellable', 'Tremendous would not cancel this reward (it may have been redeemed).');
        }
        throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous did not answer. Try again shortly.');
      }
      payout = await this.prisma.customerPayout.findUniqueOrThrow({ where: { id }, include: { bankAccount: true } });
    }
    const entry = await this.ledger.prepare({
      mode: payout.mode,
      type: reversalType,
      reference: `customer_wallet_payout_cancelled:${payout.id}`,
      description: 'Withdrawal cancelled: returned to your wallet',
      metadata: { payout_id: payout.id, reason },
      lines: [
        { account: { kind: 'provider_balance' as const, currency: payout.currency, provider: payout.provider }, debit: payout.amountMinor },
        { account: { kind: 'customer_wallet' as const, currency: payout.currency, customerId: payout.customerId }, credit: payout.amountMinor },
      ],
    });
    const failureReason = 'The reward email could not be delivered, so it was cancelled and the money returned to your wallet.';
    const changed = await this.prisma.$transaction(async tx => {
      const settled = await tx.customerPayout.updateMany({ where: { id, status: 'paid' }, data: { status: 'failed', deliveryStatus: 'CANCELED', failureReason } });
      if (settled.count) await this.ledger.write(tx, entry);
      return settled.count === 1;
    });
    const updated = await this.prisma.customerPayout.findUniqueOrThrow({ where: { id }, include: { bankAccount: true, customer: { select: { storeId: true } } } });
    if (changed) {
      await this.inbox.customer({ customerId: updated.customerId, storeId: updated.customer.storeId }, 'customer.payout.failed', {
        subject: `${updated.id}:cancelled`,
        title: `${formatMoney(updated.amountMinor, updated.currency)} returned to your wallet`,
        body: failureReason,
        link: '/account/wallet/withdraw',
        mode: updated.mode,
      });
    }
    return updated;
  }

  /** Reads a paid reward's delivery and records it; a newly failed one tells the customer and finance once. */
  async readDelivery(payout: CustomerPayout, client: TremendousPayouts) {
    let rewardId = payout.rewardId;
    if (!rewardId) {
      const order = await client.status(payout.reference, payout.currency);
      rewardId = order.rewardId ?? null;
      if (!rewardId) return payout;
    }
    const reward = await client.reward(rewardId);
    const status = reward.deliveryStatus;
    const before = payout.deliveryStatus;
    const updated = await this.prisma.customerPayout.update({ where: { id: payout.id }, data: { rewardId, deliveryStatus: status ?? before, deliveryCheckedAt: new Date() }, include: { customer: { select: { storeId: true } }, bankAccount: true } });
    if (status === 'FAILED' && before !== 'FAILED') {
      const amount = formatMoney(updated.amountMinor, updated.currency);
      await this.inbox.customer({ customerId: updated.customerId, storeId: updated.customer.storeId }, 'customer.payout.delivery_failed', {
        subject: updated.id,
        title: `Your ${amount} reward email was not delivered`,
        body: `The Tremendous email to ${updated.bankAccount.accountNumberLast4} bounced. Open the withdrawal to send it again.`,
        link: '/account/wallet/withdraw',
        mode: updated.mode,
      });
      await this.inbox.admins('admin.tremendous.delivery_failed', {
        subject: updated.id,
        title: `${amount} Tremendous reward not delivered`,
        body: `A customer's reward email (${updated.reference}) bounced. Resend it or cancel it to return the money.`,
        link: `/orders/tremendous/customer/${updated.id}`,
        mode: updated.mode,
      });
    }
    return updated;
  }

  /** Paid rewards of the last 30 days whose email has not settled, read again at most every 10 minutes. */
  async trackDeliveries(client: TremendousPayouts | null = this.providers.tremendousByName('tremendous')) {
    if (!client) return { checked: 0 };
    const rows = await this.prisma.customerPayout.findMany({
      where: {
        provider: 'tremendous',
        mode: 'live',
        status: 'paid',
        cancelledAt: null,
        completedAt: { gt: new Date(Date.now() - 30 * dayMs) },
        OR: [{ deliveryStatus: null }, { deliveryStatus: { in: ['SCHEDULED', 'PENDING'] } }],
        AND: [{ OR: [{ deliveryCheckedAt: null }, { deliveryCheckedAt: { lt: new Date(Date.now() - 10 * 60_000) } }] }],
      },
      take: 100,
    });
    for (const payout of rows) {
      await this.readDelivery(payout, client).catch(error => this.logger.warn({ err: error, payoutId: payout.id }, 'Reward delivery check failed; will retry'));
    }
    return { checked: rows.length };
  }

  /** Withdraws from the wallet in `currency` to a Tremendous account: set aside first, then Tremendous is asked. */
  async create(context: WalletPayoutContext, input: { amount: number; currency: string; account_id: string }) {
    const { customer, mode } = context;
    const currency = input.currency.toUpperCase();
    const account = await this.prisma.customerBankAccount.findFirst({ where: { id: input.account_id, customerId: customer.id, mode, removedAt: null, kind: 'tremendous' } });
    if (!account) throw notFound('payout account');
    if (account.payoutsFrom > new Date()) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_cooling_off', `Payouts to this account start at ${account.payoutsFrom.toISOString()}.`, 'account_id');
    }
    if (!tremendousCurrencies.has(currency)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'tremendous_unavailable', `Payouts through Tremendous are not available in ${currency}.`, 'currency');
    }
    const { holdDays, minimum, currency: home } = await this.holdDays(context);
    const smallest = currency === 'USD' ? usdMinimumMinor : currency === home ? minimum : 0n;
    const amount = BigInt(input.amount);
    if (amount < smallest) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'amount_too_small', `The smallest withdrawal is ${formatMoney(smallest, currency)}.`, 'amount');
    }
    const provider = this.providers.tremendous(mode);
    const id = randomUUID();
    const walletId = await this.ledger.accountId(mode, { kind: 'customer_wallet', currency, customerId: customer.id });
    const pendingId = await this.ledger.accountId(mode, { kind: 'customer_payouts_pending', currency, customerId: customer.id });
    const payout = await this.prisma.$transaction(async tx => {
      await this.ledger.lockBalances(tx, [walletId, pendingId]);
      // With the wallet locked: what can be withdrawn now.
      const { available } = await this.withdrawable(customer.id, mode, currency, holdDays, tx, walletId);
      if (amount > available) {
        throw new ApiError(
          HttpStatus.PAYMENT_REQUIRED,
          'invalid_request_error',
          'insufficient_funds',
          `You can withdraw up to ${formatMoney(available, currency)} now. Top-ups and sales can be withdrawn ${holdDays} days after they arrive; bonuses, spin rewards and refunds can only be spent.`,
          'amount',
        );
      }
      const created = await tx.customerPayout.create({
        data: { id, customerId: customer.id, mode, bankAccountId: account.id, amountMinor: amount, currency, reference: `bc_cwp_${id.replaceAll('-', '')}`, provider: provider.name },
      });
      await this.ledger.write(tx, {
        mode,
        type: payoutType,
        reference: `customer_wallet_payout:${id}`,
        description: `Withdrawal to Tremendous ${account.accountNumberLast4}`,
        metadata: { payout_id: id },
        postings: [
          { accountId: walletId, kind: 'customer_wallet', amount },
          { accountId: pendingId, kind: 'customer_payouts_pending', amount: -amount },
        ],
      });
      return created;
    });
    let result: TransferResult;
    try {
      result = await provider.send({ reference: payout.reference, recipient: { email: this.encryption().decrypt(account.accountNumberEncrypted), name: account.accountName }, amount, currency });
    } catch (error) {
      if (error instanceof ProviderError && error.definite) {
        return presentWalletPayout({ ...(await this.apply(payout, { status: 'failed', providerTransferId: '', fee: 0n, failureReason: 'Tremendous refused the payout.' })), bankAccount: account });
      }
      this.logger.error({ err: error, payoutId: payout.id }, 'Wallet payout outcome unclear');
      return presentWalletPayout({ ...payout, bankAccount: account });
    }
    return presentWalletPayout({ ...(await this.apply(payout, result)), bankAccount: account });
  }

  /** Applies a result once: paid takes the money out to Tremendous, failed returns it to the wallet. */
  async apply(payout: CustomerPayout, result: TransferResult) {
    const transferId = result.providerTransferId || payout.providerTransferId;
    if (result.status === 'pending') {
      await this.prisma.customerPayout.updateMany({ where: { id: payout.id, status: 'pending' }, data: { status: 'processing', providerTransferId: transferId, ...rewardOf(result) } });
      return this.prisma.customerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    }
    const pending = { kind: 'customer_payouts_pending' as const, currency: payout.currency, customerId: payout.customerId };
    const fee = result.fee > 0n ? result.fee : 0n;
    const entry = await this.ledger.prepare(
      result.status === 'paid'
        ? {
            mode: payout.mode,
            type: 'customer_payout',
            reference: `customer_wallet_payout_paid:${payout.id}`,
            description: 'Withdrawal paid',
            metadata: { payout_id: payout.id, provider_transfer_id: transferId },
            lines: [
              { account: pending, debit: payout.amountMinor },
              ...(fee > 0n ? [{ account: { kind: 'processing_fees' as const, currency: payout.currency, provider: payout.provider }, debit: fee }] : []),
              { account: { kind: 'provider_balance' as const, currency: payout.currency, provider: payout.provider }, credit: payout.amountMinor + fee },
            ],
          }
        : {
            mode: payout.mode,
            type: reversalType,
            reference: `customer_wallet_payout_failed:${payout.id}`,
            description: 'Withdrawal failed: returned to your wallet',
            metadata: { payout_id: payout.id, reason: result.failureReason },
            lines: [
              { account: pending, debit: payout.amountMinor },
              { account: { kind: 'customer_wallet' as const, currency: payout.currency, customerId: payout.customerId }, credit: payout.amountMinor },
            ],
          },
    );
    const changed = await this.prisma.$transaction(async tx => {
      const claimed = await tx.customerPayout.updateMany({
        where: { id: payout.id, status: { in: ['pending', 'processing'] } },
        data: {
          status: result.status,
          providerTransferId: transferId || null,
          failureReason: result.status === 'failed' ? (result.failureReason ?? 'The payout failed.') : null,
          completedAt: new Date(),
          ...rewardOf(result),
        },
      });
      if (claimed.count === 1) await this.ledger.write(tx, entry);
      return claimed.count === 1;
    });
    const updated = await this.prisma.customerPayout.findUniqueOrThrow({ where: { id: payout.id }, include: { bankAccount: true, customer: { select: { storeId: true } } } });
    if (changed) {
      const amount = formatMoney(updated.amountMinor, updated.currency);
      const paid = updated.status === 'paid';
      await this.inbox.customer({ customerId: updated.customerId, storeId: updated.customer.storeId }, paid ? 'customer.payout.paid' : 'customer.payout.failed', {
        subject: updated.id,
        title: paid ? `${amount} sent to Tremendous` : `${amount} withdrawal failed`,
        body: paid
          ? `Your Tremendous reward was emailed to ${updated.bankAccount.accountNumberLast4}. ${tremendousNextStep}`
          : `Your withdrawal to Tremendous failed: ${(updated.failureReason ?? 'it was refused').replace(/\.+$/, '')}. The money is back in your wallet.`,
        link: '/account/wallet/withdraw',
        mode: updated.mode,
      });
    }
    return updated;
  }

  /** Live Tremendous withdrawals still in progress, read back by our reference (the payments job and Tremendous's webhook). */
  async refresh(tremendous: TremendousPayouts | null = this.providers.tremendousByName('tremendous')) {
    if (!tremendous) return { checked: 0, settled: 0, flagged: 0 };
    const rows = await this.prisma.customerPayout.findMany({ where: { provider: 'tremendous', mode: 'live', status: { in: ['pending', 'processing'] } }, take: 100 });
    let settled = 0;
    for (const payout of rows) {
      try {
        if ((await this.apply(payout, await tremendous.status(payout.reference))).status !== 'processing') settled += 1;
      } catch (error) {
        this.logger.warn({ err: error, payoutId: payout.id }, 'Wallet payout check failed; will retry');
      }
    }
    const unclear = await this.prisma.customerPayout.findMany({ where: { provider: 'tremendous', status: { in: ['pending', 'processing'] }, needsReviewAt: null, createdAt: { lt: new Date(Date.now() - unclearAfterMs) } }, take: 100 });
    for (const payout of unclear) {
      const flagged = await this.prisma.customerPayout.updateMany({ where: { id: payout.id, needsReviewAt: null }, data: { needsReviewAt: new Date() } });
      if (!flagged.count) continue;
      await this.inbox.admins('admin.customer_payout.unclear', {
        subject: payout.id,
        title: `${formatMoney(payout.amountMinor, payout.currency)} customer withdrawal unsettled`,
        body: `The Tremendous payout ${payout.reference} has no outcome after an hour (it may be waiting for approval in Tremendous). The money stays set aside.`,
        link: `/storefront/customers/${payout.customerId}`,
        mode: payout.mode,
      });
    }
    return { checked: rows.length, settled, flagged: unclear.length };
  }

  /** Sandbox: paid, failed, or paid with its email bounced (to try resending and cancelling). */
  async simulate(customerId: string, mode: LedgerMode, id: string, outcome: 'paid' | 'failed' | 'delivery_failed') {
    if (mode !== 'test') throw testModeOnly();
    const payout = await this.prisma.customerPayout.findFirst({ where: { id, customerId, mode: 'test', bankAccount: { kind: 'tremendous' } }, include: { bankAccount: true } });
    if (!payout) throw notFound('payout');
    const rewardId = payout.rewardId ?? `sandbox_reward_${payout.id.slice(0, 8)}`;
    const sandbox = this.providers.tremendous('test') as TremendousPayouts & { deliveries?: Map<string, string> };
    if (outcome === 'delivery_failed') {
      sandbox.deliveries?.set(rewardId, 'FAILED');
      if (payout.status === 'paid') {
        const updated = await this.readDelivery(payout, sandbox);
        return presentWalletPayout(updated);
      }
    }
    const paid = outcome !== 'failed';
    const result: TransferResult = {
      status: paid ? 'paid' : 'failed',
      providerTransferId: payout.providerTransferId ?? `sandbox_${payout.reference}`,
      fee: 0n,
      failureReason: paid ? undefined : 'Simulated failure.',
      ...(paid ? { rewardId, deliveryStatus: outcome === 'delivery_failed' ? 'FAILED' : 'SUCCEEDED' } : {}),
    };
    const applied = await this.apply(payout, result);
    if (outcome === 'delivery_failed' && applied.status === 'paid') {
      // Told as a real bounce would be.
      await this.readDelivery({ ...applied, deliveryStatus: 'PENDING' }, sandbox);
    }
    return presentWalletPayout(await this.own(customerId, mode, id));
  }
}
