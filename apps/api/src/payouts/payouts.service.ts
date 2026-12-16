import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiError } from '../common/errors/api-error.js';
import { Encryption } from '../common/encryption.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { PrismaService } from '../database/prisma.service.js';
import type { BankAccount, LedgerMode, Payout } from '../generated/prisma/client.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { minor } from '../ledger/mode.js';
import { WalletService } from '../ledger/wallet.service.js';
import { EmailService } from '../notifications/email.service.js';
import { bankAccountAddedEmail, formatMoney, payoutFailedEmail, payoutPaidEmail, tremendousAccountAddedEmail } from '../notifications/templates.js';
import { PaymentProviders } from '../payments/payment-providers.js';
import { resellerNotVerified, testModeOnly } from '../payments/payments.service.js';
import { ProviderError } from '../payments/provider-error.js';
import type { TransferResult } from '../payments/providers.js';
import { EventsService } from '../webhooks/events.service.js';
import { accountNameMatches } from '../identity/providers.js';
import { InboxService } from '../notifications/inbox.service.js';
import { CustomerPayoutsService } from './customer-payouts.service.js';
import { mobileMoneySplit } from './mobile-money.js';
import { CustomerWalletPayoutsService, rewardOf } from './wallet-payouts.js';
import { payoutDestination, payoutDestinationShort, tremendousNextStep } from './destination.js';
import { maskEmail, tremendousCurrencies, type TremendousPayouts } from './tremendous.js';
import { SupplierWebhooksService } from '../orders/supplier-webhooks.js';

/** Payouts to a newly added live bank account start after this, so a taken-over account cannot be emptied at once. */
export const bankAccountCoolingOffMs = 24 * 60 * 60 * 1000;
export const maxBankAccounts = 5;
const bankListTtlMs = 60 * 60 * 1000;

const notFound = (what: string) => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', `No such ${what}.`);

/** Live payouts start 24 hours after the account was added, or later when a business rename restarted the wait. */
const payoutsFrom = (account: BankAccount) => {
  if (account.mode === 'test') return account.createdAt;
  const added = account.createdAt.getTime() + bankAccountCoolingOffMs;
  return new Date(Math.max(added, account.payoutsFrom?.getTime() ?? 0));
};

export function presentBankAccount(account: BankAccount) {
  return {
    object: 'bank_account' as const,
    id: account.id,
    mode: account.mode,
    kind: account.kind,
    country: account.country,
    currency: account.currency,
    bank_code: account.bankCode,
    bank_name: account.bankName,
    account_number_last4: account.accountNumberLast4,
    account_name: account.accountName,
    payouts_available_from: payoutsFrom(account).toISOString(),
    created_at: account.createdAt.toISOString(),
  };
}

/**
 * A payout. With its bank account (list and get), it names the bank and last four digits, which stay readable after the
 * account is removed; webhook payloads leave the account details out.
 */
export function presentPayout(payout: Payout & { bankAccount?: BankAccount | null }) {
  return {
    object: 'payout' as const,
    id: payout.id,
    mode: payout.mode,
    status: payout.status,
    amount: minor(payout.amountMinor),
    fee: minor(payout.feeMinor),
    sent: minor(payout.amountMinor - payout.feeMinor),
    currency: payout.currency,
    bank_account_id: payout.bankAccountId,
    ...(payout.bankAccount
      ? { bank_account: { kind: payout.bankAccount.kind, bank_name: payout.bankAccount.bankName, account_number_last4: payout.bankAccount.accountNumberLast4, removed: payout.bankAccount.removedAt !== null } }
      : {}),
    failure_reason: payout.failureReason,
    created_at: payout.createdAt.toISOString(),
    completed_at: payout.completedAt?.toISOString() ?? null,
  };
}

/**
 * Withdrawals of earnings to the reseller's bank account. Only matured earnings can be withdrawn. The amount moves to
 * "payouts in progress" before the bank transfer starts, and back to earnings only if the transfer definitely failed.
 */
@Injectable()
export class PayoutsService implements OnModuleInit {
  private readonly logger = new Logger('Payouts');
  private readonly bankLists = new Map<string, { at: number; banks: Array<{ code: string; name: string }> }>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly wallets: WalletService,
    private readonly providers: PaymentProviders,
    private readonly email: EmailService,
    private readonly events: EventsService,
    private readonly inbox: InboxService,
    private readonly customerPayouts: CustomerPayoutsService,
    private readonly walletPayouts: CustomerWalletPayoutsService,
    private readonly modules: ModuleRef,
  ) {}

  /** pawaPay's callbacks about withdrawals arrive at the supplier webhook address; it hands them here. */
  onModuleInit() {
    try {
      this.modules.get(SupplierWebhooksService, { strict: false }).onPayoutNotice(reference => this.refreshMobileMoney(reference));
    } catch {
      // Not loaded (the webhook queue consumer): the payments job checks withdrawals instead.
    }
  }

  private encryption() {
    if (!this.config.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY is not configured');
    return new Encryption(this.config.ENCRYPTION_KEY);
  }

  private async ownerEmail(resellerId: string) {
    const owner = await this.prisma.resellerMember.findFirst({ where: { resellerId, role: 'owner' }, include: { user: true } });
    return owner?.user.email ?? null;
  }

  private notify(resellerId: string, build: (to: string) => Parameters<EmailService['send']>[0]) {
    void this.ownerEmail(resellerId)
      .then(to => (to ? this.email.send(build(to)) : undefined))
      .catch(error => this.logger.warn({ err: error, resellerId }, 'Could not send the email'));
  }

  // -- Banks and bank accounts -----------------------------------------------------------------------------------

  async banks(resellerId: string, mode: LedgerMode) {
    const { country } = await this.wallets.currencyOf(resellerId);
    const provider = this.providers.transfers(mode, country.code);
    const key = `${provider.name}:${country.code}`;
    const cached = this.bankLists.get(key);
    if (cached && Date.now() - cached.at < bankListTtlMs) return { object: 'list' as const, data: cached.banks };
    const banks = await provider.listBanks(country.code).catch(error => {
      this.logger.warn({ err: error }, 'Could not list banks');
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'provider_error', 'The bank list is unavailable right now. Try again shortly.');
    });
    this.bankLists.set(key, { at: Date.now(), banks });
    return { object: 'list' as const, data: banks };
  }

  async listBankAccounts(resellerId: string, mode: LedgerMode) {
    const accounts = await this.prisma.bankAccount.findMany({ where: { resellerId, mode, removedAt: null }, orderBy: { createdAt: 'asc' } });
    return { object: 'list' as const, data: accounts.map(presentBankAccount) };
  }

  /** Adds a payout account. The bank confirms it exists and supplies the account name; the owner is emailed. */
  async addBankAccount(resellerId: string, mode: LedgerMode, userId: string, input: { bank_code: string; account_number: string }) {
    const { reseller, country, currency } = await this.wallets.currencyOf(resellerId);
    if (mode === 'live' && !reseller.verifiedAt) throw resellerNotVerified();
    const active = await this.prisma.bankAccount.count({ where: { resellerId, mode, removedAt: null } });
    if (active >= maxBankAccounts) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_limit_reached', `You can have up to ${maxBankAccounts} payout accounts. Remove one first.`);
    }
    const bank = (await this.banks(resellerId, mode)).data.find(b => b.code === input.bank_code);
    if (!bank) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'Unknown bank. Use a code from the bank list.', 'bank_code');

    const provider = this.providers.transfers(mode, country.code);
    let accountName: string;
    try {
      ({ accountName } = await provider.resolveAccount({ country: country.code, bankCode: bank.code, accountNumber: input.account_number }));
    } catch (error) {
      if (error instanceof ProviderError && error.definite) {
        throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'bank_account_invalid', 'The bank could not find this account. Check the number and bank.', 'account_number');
      }
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'provider_error', 'The bank could not be reached. Try again shortly.');
    }
    // Live payouts go only to the verified owner's or the business's own account.
    if (mode === 'live' && !accountNameMatches(accountName, [reseller.verifiedName, reseller.name])) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'invalid_request_error',
        'account_name_mismatch',
        `This account is in the name of ${accountName}. Payouts can only go to an account in your verified name or your business name.`,
        'account_number',
      );
    }
    const account = await this.prisma.bankAccount.create({
      data: {
        resellerId,
        mode,
        country: country.code,
        currency,
        bankCode: bank.code,
        bankName: bank.name,
        accountNumberEncrypted: this.encryption().encrypt(input.account_number),
        accountNumberLast4: input.account_number.slice(-4),
        accountName,
        createdById: userId,
      },
    });
    if (mode === 'live') this.notify(resellerId, to => bankAccountAddedEmail(to, bank.name, account.accountNumberLast4));
    await this.inbox.reseller(resellerId, 'bank_account.added', {
      subject: account.id,
      title: 'Payout bank account added',
      body: `${bank.name} account ending ${account.accountNumberLast4} (${accountName}) can receive withdrawals after the 24-hour wait. If you did not add it, remove it and contact support.`,
      link: '/wallet/bank-accounts',
      mode,
    });
    return presentBankAccount(account);
  }

  /**
   * Adds a mobile money wallet for withdrawals: one of the owner's own confirmed phone numbers, on a network pawaPay
   * pays out to in the reseller's country and currency. pawaPay gives no holder's name, so the number being the
   * verified owner's own confirmed phone stands in for the bank's name check. The same 24-hour wait applies.
   */
  async addMobileMoneyAccount(resellerId: string, mode: LedgerMode, userId: string, input: { phone: string }) {
    const { reseller, country, currency } = await this.wallets.currencyOf(resellerId);
    if (mode === 'live' && !reseller.verifiedAt) throw resellerNotVerified();
    const phone = await this.prisma.userPhone.findFirst({ where: { userId, realm: 'reseller', phone: input.phone } });
    if (!phone) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'invalid_request_error',
        'phone_not_confirmed',
        'Withdrawals go only to one of your own confirmed phone numbers. Add and confirm it in Settings > Profile first.',
        'phone',
      );
    }
    const accounts = await this.prisma.bankAccount.findMany({ where: { resellerId, mode, removedAt: null } });
    if (accounts.length >= maxBankAccounts) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_limit_reached', `You can have up to ${maxBankAccounts} payout accounts. Remove one first.`);
    }
    if (accounts.some(item => item.kind === 'mobile_money' && this.encryption().decrypt(item.accountNumberEncrypted) === phone.phone)) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_exists', 'This number is already a payout account.', 'phone');
    }
    const payouts = this.providers.mobileMoney(mode);
    let network;
    try {
      network = await payouts.network(phone.phone, country.code, currency);
    } catch (error) {
      this.logger.warn({ err: error }, 'Could not find the mobile money network');
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'provider_error', 'The mobile money service could not be reached. Try again shortly.');
    }
    if (!network) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'mobile_money_unavailable', `Withdrawals to this number's mobile money network are not available in ${currency}.`, 'phone');
    }
    const last4 = phone.phone.slice(-4);
    const account = await this.prisma.bankAccount.create({
      data: {
        resellerId,
        mode,
        kind: 'mobile_money',
        country: country.code,
        currency,
        bankCode: network.code,
        bankName: network.name,
        accountNumberEncrypted: this.encryption().encrypt(phone.phone),
        accountNumberLast4: last4,
        accountName: reseller.verifiedName ?? reseller.name,
        createdById: userId,
      },
    });
    const name = network.name;
    if (mode === 'live') this.notify(resellerId, to => bankAccountAddedEmail(to, name, last4));
    await this.inbox.reseller(resellerId, 'bank_account.added', {
      subject: account.id,
      title: 'Mobile money payout account added',
      body: `${name} number ending ${last4} can receive withdrawals after the 24-hour wait. If you did not add it, remove it and contact support.`,
      link: '/wallet/bank-accounts',
      mode,
    });
    return presentBankAccount(account);
  }

  /**
   * Adds Tremendous payouts: withdrawals emailed as a Tremendous reward to the owner's own confirmed address (their
   * primary email, which needs the password to change and tells the old address), addressed to their verified name;
   * they then choose a Visa card, a gift card or another option. The same 24-hour wait and limits as bank accounts.
   */
  async addTremendousAccount(resellerId: string, mode: LedgerMode, userId: string) {
    const { reseller, country, currency } = await this.wallets.currencyOf(resellerId);
    if (mode === 'live' && !reseller.verifiedAt) throw resellerNotVerified();
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.emailVerifiedAt) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'email_not_verified', 'Confirm your email first: Tremendous payouts are emailed to it.');
    }
    if (!tremendousCurrencies.has(currency) || (mode === 'live' && !this.providers.tremendousReady())) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'tremendous_unavailable', `Payouts through Tremendous are not available in ${currency} right now.`);
    }
    const accounts = await this.prisma.bankAccount.findMany({ where: { resellerId, mode, removedAt: null } });
    if (accounts.length >= maxBankAccounts) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_limit_reached', `You can have up to ${maxBankAccounts} payout accounts. Remove one first.`);
    }
    const email = user.email.toLowerCase();
    if (accounts.some(item => item.kind === 'tremendous' && this.encryption().decrypt(item.accountNumberEncrypted).toLowerCase() === email)) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_exists', 'Tremendous payouts to this email are already set up.');
    }
    const masked = maskEmail(email);
    const account = await this.prisma.bankAccount.create({
      data: {
        resellerId,
        mode,
        kind: 'tremendous',
        country: country.code,
        currency,
        bankCode: 'tremendous',
        bankName: 'Tremendous',
        accountNumberEncrypted: this.encryption().encrypt(email),
        accountNumberLast4: masked,
        accountName: reseller.verifiedName ?? user.name,
        createdById: userId,
      },
    });
    if (mode === 'live') this.notify(resellerId, to => tremendousAccountAddedEmail(to, masked));
    await this.inbox.reseller(resellerId, 'bank_account.added', {
      subject: account.id,
      title: 'Tremendous payouts added',
      body: `Withdrawals can be paid as a Tremendous reward emailed to ${masked} after the 24-hour wait. If you did not add it, remove it and contact support.`,
      link: '/wallet/bank-accounts',
      mode,
    });
    return presentBankAccount(account);
  }

  async removeBankAccount(resellerId: string, mode: LedgerMode, id: string) {
    const account = await this.prisma.bankAccount.findFirst({ where: { id, resellerId, mode, removedAt: null } });
    if (!account) throw notFound('bank account');
    return { ...presentBankAccount(await this.prisma.bankAccount.update({ where: { id }, data: { removedAt: new Date() } })), removed: true };
  }

  // -- Payouts ---------------------------------------------------------------------------------------------------

  async listPayouts(resellerId: string, mode: LedgerMode, page: { limit?: number; starting_after?: string }) {
    const limit = page.limit ?? 25;
    const payouts = await this.prisma.payout.findMany({
      where: { resellerId, mode },
      include: { bankAccount: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(page.starting_after ? { cursor: { id: page.starting_after }, skip: 1 } : {}),
    });
    return { object: 'list' as const, data: payouts.slice(0, limit).map(presentPayout), has_more: payouts.length > limit };
  }

  async getPayout(resellerId: string, mode: LedgerMode, id: string) {
    const payout = await this.prisma.payout.findFirst({ where: { id, resellerId, mode }, include: { bankAccount: true } });
    if (!payout) throw notFound('payout');
    return presentPayout(payout);
  }

  async createPayout(resellerId: string, mode: LedgerMode, userId: string, input: { amount: number; bank_account_id: string }) {
    const { reseller, country, currency } = await this.wallets.currencyOf(resellerId);
    if (mode === 'live' && reseller.status !== 'active') throw resellerNotVerified();
    const account = await this.prisma.bankAccount.findFirst({ where: { id: input.bank_account_id, resellerId, mode, removedAt: null } });
    if (!account) throw notFound('bank account');
    // Withdrawals wait while a chargeback is open, or a lost one's shortfall is not settled: the money may be owed back.
    const charged = await this.prisma.chargeback.count({
      where: { resellerId, mode, protected: false, OR: [{ status: 'open' }, { status: 'lost', shortfallMinor: { gt: 0n }, clearedAt: null }] },
    });
    if (charged > 0) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'payouts_on_hold', 'Withdrawals wait while a chargeback is open or unsettled. Contact support for details.');
    }
    if (payoutsFrom(account) > new Date()) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'bank_account_cooling_off', `Payouts to this account start at ${payoutsFrom(account).toISOString()}.`, 'bank_account_id');
    }
    const amount = BigInt(input.amount);
    if (amount < country.minWithdrawalMinor) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'amount_too_small', `The smallest withdrawal is ${formatMoney(country.minWithdrawalMinor, currency)}.`, 'amount');
    }

    // Mobile money: pawaPay's fee comes out of the amount withdrawn, so what is sent is less (`fee`, `sent`).
    const mobile = account.kind === 'mobile_money';
    const momo = mobile ? this.providers.mobileMoney(mode) : null;
    let fee = 0n;
    if (momo) {
      const percent = mode === 'test' ? (this.providers.mobileMoneyFeePercent() ?? '0') : this.providers.mobileMoneyFeePercent();
      if (percent === null) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Mobile money withdrawals are not available right now.');
      const network = await momo.network(this.encryption().decrypt(account.accountNumberEncrypted), country.code, currency).catch(() => {
        throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'provider_error', 'The mobile money service could not be reached. Try again shortly.');
      });
      if (!network || network.code !== account.bankCode) {
        throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'mobile_money_unavailable', `Withdrawals to ${account.bankName} are not available right now.`, 'bank_account_id');
      }
      const split = mobileMoneySplit(amount, percent, network.wholeUnits);
      if (!split) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'amount_too_small', 'This amount is too small to send after the mobile money fee.', 'amount');
      fee = split.fee;
    }
    const tremendous = account.kind === 'tremendous' ? this.providers.tremendous(mode) : null;
    if (tremendous && !tremendousCurrencies.has(currency)) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'tremendous_unavailable', `Payouts through Tremendous are not available in ${currency}.`, 'bank_account_id');
    }
    const provider = momo ?? tremendous ?? this.providers.transfers(mode, country.code);
    const id = randomUUID();
    const entry = await this.ledger.prepare({
      mode,
      type: 'payout',
      reference: `payout:${id}`,
      resellerId,
      description: `Withdrawal to ${payoutDestinationShort(account)}`,
      metadata: { payout_id: id, ...(fee > 0n ? { fee: fee.toString() } : {}) },
      lines: [
        { account: { kind: 'reseller_earnings', currency, resellerId }, debit: amount },
        { account: { kind: 'reseller_payouts_pending', currency, resellerId }, credit: amount },
      ],
    });
    const payout = await this.prisma.$transaction(async tx => {
      const created = await tx.payout.create({
        data: { id, resellerId, mode, bankAccountId: account.id, amountMinor: amount, feeMinor: fee, currency, reference: `bc_po_${id.replaceAll('-', '')}`, provider: provider.name, requestedById: userId },
      });
      await this.ledger.write(tx, entry);
      return created;
    });

    try {
      const result = tremendous
        ? await tremendous.send({
            reference: payout.reference,
            recipient: { email: this.encryption().decrypt(account.accountNumberEncrypted), name: account.accountName },
            amount,
            currency,
          })
        : momo
        ? await momo.send({ reference: payout.reference, phone: this.encryption().decrypt(account.accountNumberEncrypted), network: account.bankCode, amount: amount - fee, currency })
        : await this.providers.transfers(mode, country.code).transfer({
            reference: payout.reference,
            bankCode: account.bankCode,
            accountNumber: this.encryption().decrypt(account.accountNumberEncrypted),
            amount,
            currency,
            narration: `${reseller.name} BitoCard earnings`,
          });
      return presentPayout({ ...(await this.apply(payout, result)), bankAccount: account });
    } catch (error) {
      if (error instanceof ProviderError && error.definite) {
        return presentPayout({ ...(await this.apply(payout, { status: 'failed', providerTransferId: '', fee: 0n, failureReason: tremendous ? 'Tremendous refused the payout.' : mobile ? 'The mobile money payout was refused.' : 'The bank transfer was refused.' })), bankAccount: account });
      }
      // Unclear: the transfer may still happen. The payout stays pending for the exception queue; money stays set aside.
      this.logger.error({ err: error, payoutId: payout.id }, 'Payout transfer outcome unclear; needs review');
      return presentPayout({ ...payout, bankAccount: account });
    }
  }

  /** Applies a transfer result. Paid and failed are final; repeating them does nothing. */
  async apply(payout: Payout, result: TransferResult) {
    const transferId = result.providerTransferId || payout.providerTransferId;
    if (result.status === 'pending') {
      await this.prisma.payout.updateMany({ where: { id: payout.id, status: 'pending' }, data: { status: 'processing', providerTransferId: transferId, ...rewardOf(result) } });
      return this.prisma.payout.findUniqueOrThrow({ where: { id: payout.id } });
    }
    const resellerAccount = (kind: 'reseller_payouts_pending' | 'reseller_earnings') => ({ kind, currency: payout.currency, resellerId: payout.resellerId });
    const providerAccount = { kind: 'provider_balance' as const, currency: payout.currency, provider: payout.provider };
    const fee = result.fee > 0n ? result.fee : 0n;
    const entry = await this.ledger.prepare(
      result.status === 'paid'
        ? {
            mode: payout.mode,
            type: 'payout',
            reference: `payout_paid:${payout.id}`,
            resellerId: payout.resellerId,
            description: 'Withdrawal paid',
            metadata: { payout_id: payout.id, provider_transfer_id: transferId },
            lines: [
              { account: resellerAccount('reseller_payouts_pending'), debit: payout.amountMinor },
              ...(fee > 0n ? [{ account: { kind: 'processing_fees' as const, currency: payout.currency, provider: payout.provider }, debit: fee }] : []),
              { account: providerAccount, credit: payout.amountMinor + fee },
            ],
          }
        : {
            mode: payout.mode,
            type: 'payout_reversal',
            reference: `payout_failed:${payout.id}`,
            resellerId: payout.resellerId,
            description: 'Withdrawal failed: returned to earnings',
            metadata: { payout_id: payout.id, reason: result.failureReason },
            lines: [
              { account: resellerAccount('reseller_payouts_pending'), debit: payout.amountMinor },
              { account: resellerAccount('reseller_earnings'), credit: payout.amountMinor },
            ],
          },
    );
    const changed = await this.prisma.$transaction(async tx => {
      const claimed = await tx.payout.updateMany({
        where: { id: payout.id, status: { in: ['pending', 'processing'] } },
        data: {
          status: result.status,
          providerTransferId: transferId || null,
          failureReason: result.status === 'failed' ? (result.failureReason ?? 'The transfer failed.') : null,
          completedAt: new Date(),
          ...rewardOf(result),
        },
      });
      if (claimed.count === 1) {
        await this.ledger.write(tx, entry);
        const settled = await tx.payout.findUniqueOrThrow({ where: { id: payout.id } });
        await this.events.record(tx, { resellerId: settled.resellerId, mode: settled.mode, type: settled.status === 'paid' ? 'payout.paid' : 'payout.failed', object: presentPayout(settled) });
      }
      return claimed.count === 1;
    });
    if (changed) this.events.committed();
    const updated = await this.prisma.payout.findUniqueOrThrow({ where: { id: payout.id }, include: { bankAccount: true } });
    if (changed) {
      const amount = formatMoney(updated.amountMinor, updated.currency);
      const paid = updated.status === 'paid';
      await this.inbox.reseller(updated.resellerId, paid ? 'payout.paid' : 'payout.failed', {
        subject: updated.id,
        title: paid ? `${amount} withdrawal paid` : `${amount} withdrawal failed`,
        body: paid
          ? `Your withdrawal was paid to your ${payoutDestination(updated.bankAccount)}.${updated.bankAccount.kind === 'tremendous' ? ` ${tremendousNextStep}` : ''}`
          : `Your withdrawal to your ${payoutDestination(updated.bankAccount)} failed: ${(updated.failureReason ?? 'it was refused').replace(/\.+$/, '')}. The money is back in your earnings.`,
        link: '/wallet/payouts',
        mode: updated.mode,
      });
      if (!paid && updated.mode === 'live') {
        await this.inbox.admins('admin.payout.failed', {
          subject: updated.id,
          title: `${amount} withdrawal failed`,
          body: `A reseller withdrawal failed: ${(updated.failureReason ?? 'the bank refused it').replace(/\.+$/, '')}.`,
          link: `/resellers/${updated.resellerId}`,
        });
      }
    }
    if (changed && updated.mode === 'live') {
      const amount = formatMoney(updated.amountMinor, updated.currency);
      this.notify(updated.resellerId, to =>
        updated.status === 'paid'
          ? payoutPaidEmail(to, amount, payoutDestination(updated.bankAccount), updated.bankAccount.kind === 'tremendous' ? tremendousNextStep : undefined)
          : payoutFailedEmail(to, amount, updated.failureReason ?? 'the bank refused it'),
      );
    }
    return updated;
  }

  /** A provider notification about a transfer: re-read its status from the provider, then apply it. */
  async refreshByTransferId(providerName: string, transferId: string) {
    const provider = this.providers.transfersByName(providerName);
    if (!provider) return { handled: false };
    const result = await provider.transferStatus(transferId);
    const payout = await this.prisma.payout.findFirst({
      where: { provider: providerName, OR: [{ providerTransferId: transferId }, ...(result.reference ? [{ reference: result.reference }] : [])] },
    });
    if (!payout) {
      // Not a reseller's: perhaps a store customer's payout.
      const status = await this.customerPayouts.refreshByTransfer(providerName, transferId, result);
      if (status) return { handled: true, status };
      this.logger.warn({ providerName, transferId }, 'Transfer notification for an unknown payout');
      return { handled: false };
    }
    return { handled: true, status: (await this.apply(payout, result)).status };
  }

  /** A pawaPay payout callback naming one of our withdrawals: re-read from pawaPay, then applied. */
  async refreshMobileMoney(reference: string) {
    const payout = await this.prisma.payout.findUnique({ where: { reference } });
    const momo = payout ? this.providers.mobileMoneyByName(payout.provider) : null;
    if (!payout || !momo) return { handled: false };
    return { handled: true, status: (await this.apply(payout, await momo.status(reference))).status };
  }

  /**
   * A Tremendous notification: it only says something changed, so every live payout through Tremendous still in progress
   * (resellers' and customers') is read back from Tremendous by its reference and applied.
   */
  async refreshTremendous() {
    const tremendous = this.providers.tremendousByName('tremendous');
    if (!tremendous) return { handled: false };
    const payouts = await this.prisma.payout.findMany({ where: { provider: 'tremendous', mode: 'live', status: { in: ['pending', 'processing'] } }, take: 100 });
    let settled = 0;
    for (const payout of payouts) {
      try {
        if ((await this.apply(payout, await tremendous.status(payout.reference))).status !== 'processing') settled += 1;
      } catch (error) {
        this.logger.warn({ err: error, payoutId: payout.id }, 'Tremendous payout check failed; will retry');
      }
    }
    const customers = await this.walletPayouts.refresh(tremendous);
    // Delivery notices (an email delivered or bounced) change paid rewards too.
    const deliveries = await this.trackTremendousDeliveries(tremendous);
    return { handled: true, checked: payouts.length + customers.checked, settled: settled + customers.settled, deliveries };
  }

  /** Paid rewards' email delivery, resellers' and customers', read again (the payments job and Tremendous's webhook). */
  async trackTremendousDeliveries(client: TremendousPayouts | null = this.providers.tremendousByName('tremendous')) {
    if (!client) return { checked: 0 };
    const rows = await this.prisma.payout.findMany({
      where: {
        provider: 'tremendous',
        mode: 'live',
        status: 'paid',
        cancelledAt: null,
        completedAt: { gt: new Date(Date.now() - 30 * 86_400_000) },
        OR: [{ deliveryStatus: null }, { deliveryStatus: { in: ['SCHEDULED', 'PENDING'] } }],
        AND: [{ OR: [{ deliveryCheckedAt: null }, { deliveryCheckedAt: { lt: new Date(Date.now() - 10 * 60_000) } }] }],
      },
      take: 100,
    });
    for (const payout of rows) {
      await this.readTremendousDelivery(payout, client).catch(error => this.logger.warn({ err: error, payoutId: payout.id }, 'Reward delivery check failed; will retry'));
    }
    const customers = await this.walletPayouts.trackDeliveries(client);
    return { checked: rows.length + customers.checked };
  }

  /** Reads a paid reseller reward's delivery; a newly failed one tells the reseller and finance once. */
  async readTremendousDelivery(payout: Payout, client: TremendousPayouts) {
    let rewardId = payout.rewardId;
    if (!rewardId) {
      rewardId = (await client.status(payout.reference, payout.currency)).rewardId ?? null;
      if (!rewardId) return payout;
    }
    const reward = await client.reward(rewardId);
    const before = payout.deliveryStatus;
    const updated = await this.prisma.payout.update({
      where: { id: payout.id },
      data: { rewardId, deliveryStatus: reward.deliveryStatus ?? before, deliveryCheckedAt: new Date() },
      include: { bankAccount: true },
    });
    if (reward.deliveryStatus === 'FAILED' && before !== 'FAILED') {
      const amount = formatMoney(updated.amountMinor, updated.currency);
      await this.inbox.reseller(updated.resellerId, 'payout.failed', {
        subject: `${updated.id}:delivery`,
        title: `Your ${amount} Tremendous email was not delivered`,
        body: `The reward email to ${updated.bankAccount.accountNumberLast4} bounced. Contact BitoCard support to have it sent again or the money returned.`,
        link: '/wallet/payouts',
        mode: updated.mode,
      });
      await this.inbox.admins('admin.tremendous.delivery_failed', {
        subject: updated.id,
        title: `${amount} Tremendous reward not delivered`,
        body: `A reseller's reward email (${updated.reference}) bounced. Resend it or cancel it to return the money.`,
        link: `/orders/tremendous/reseller/${updated.id}`,
        mode: updated.mode,
      });
    }
    return updated;
  }

  /** Resends a paid reseller reward whose email bounced (admins). */
  async resendTremendousReward(id: string) {
    const payout = await this.prisma.payout.findUnique({ where: { id }, include: { bankAccount: true } });
    if (!payout || payout.bankAccount.kind !== 'tremendous') throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such payout.');
    if (payout.status !== 'paid' || payout.deliveryStatus !== 'FAILED' || payout.cancelledAt || !payout.rewardId) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'resend_unavailable', 'Only a reward whose email was not delivered can be sent again.');
    }
    const client = this.providers.tremendousByName(payout.provider);
    if (!client) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous is not available right now.');
    try {
      await client.resend(payout.rewardId);
    } catch (error) {
      if (error instanceof ProviderError && error.definite) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'resend_unavailable', 'Tremendous would not send this reward again.');
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous did not answer. Try again shortly.');
    }
    return this.prisma.payout.update({ where: { id }, data: { deliveryStatus: 'PENDING', deliveryCheckedAt: new Date() } });
  }

  /**
   * Cancels a paid reseller reward whose email bounced (admins): Tremendous takes it back and the money returns to the
   * reseller's earnings. Claimed first, so it is cancelled and returned once.
   */
  async cancelTremendousReward(id: string, reason: string) {
    let payout = await this.prisma.payout.findUnique({ where: { id }, include: { bankAccount: true } });
    if (!payout || payout.bankAccount.kind !== 'tremendous') throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such payout.');
    if (payout.status !== 'paid' || (!payout.cancelledAt && (payout.deliveryStatus !== 'FAILED' || !payout.rewardId))) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'cancel_unavailable', 'Only a paid reward whose email was not delivered can be cancelled.');
    }
    if (!payout.cancelledAt) {
      const client = this.providers.tremendousByName(payout.provider);
      if (!client) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous is not available right now.');
      const claimed = await this.prisma.payout.updateMany({ where: { id, status: 'paid', cancelledAt: null }, data: { cancelledAt: new Date() } });
      if (!claimed.count) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'cancel_unavailable', 'This reward is already being cancelled.');
      try {
        await client.cancel(payout.rewardId!);
      } catch (error) {
        await this.prisma.payout.update({ where: { id }, data: { cancelledAt: null } });
        if (error instanceof ProviderError && error.definite) {
          throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'reward_not_cancellable', 'Tremendous would not cancel this reward (it may have been redeemed).');
        }
        throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'provider_unavailable', 'Tremendous did not answer. Try again shortly.');
      }
      payout = await this.prisma.payout.findUniqueOrThrow({ where: { id }, include: { bankAccount: true } });
    }
    const entry = await this.ledger.prepare({
      mode: payout.mode,
      type: 'payout_reversal',
      reference: `payout_cancelled:${payout.id}`,
      resellerId: payout.resellerId,
      description: 'Withdrawal cancelled: returned to earnings',
      metadata: { payout_id: payout.id, reason },
      lines: [
        { account: { kind: 'provider_balance' as const, currency: payout.currency, provider: payout.provider }, debit: payout.amountMinor },
        { account: { kind: 'reseller_earnings' as const, currency: payout.currency, resellerId: payout.resellerId }, credit: payout.amountMinor },
      ],
    });
    const failureReason = 'The reward email could not be delivered, so it was cancelled and the money returned to your earnings.';
    const changed = await this.prisma.$transaction(async tx => {
      const settled = await tx.payout.updateMany({ where: { id, status: 'paid' }, data: { status: 'failed', deliveryStatus: 'CANCELED', failureReason } });
      if (settled.count) {
        await this.ledger.write(tx, entry);
        const row = await tx.payout.findUniqueOrThrow({ where: { id } });
        await this.events.record(tx, { resellerId: row.resellerId, mode: row.mode, type: 'payout.failed', object: presentPayout(row) });
      }
      return settled.count === 1;
    });
    if (changed) {
      this.events.committed();
      await this.inbox.reseller(payout.resellerId, 'payout.failed', {
        subject: `${payout.id}:cancelled`,
        title: `${formatMoney(payout.amountMinor, payout.currency)} returned to your earnings`,
        body: failureReason,
        link: '/wallet/payouts',
        mode: payout.mode,
      });
    }
    return this.prisma.payout.findUniqueOrThrow({ where: { id }, include: { bankAccount: true } });
  }

  /** Checks live payouts still in progress. Run on a schedule. */
  async refreshProcessing() {
    const payouts = await this.prisma.payout.findMany({
      where: { status: 'processing', mode: 'live', providerTransferId: { not: null }, createdAt: { lt: new Date(Date.now() - 60_000) } },
      take: 100,
    });
    let completed = 0;
    for (const payout of payouts) {
      const tremendous = payout.provider === 'tremendous' ? this.providers.tremendousByName(payout.provider) : null;
      const momo = tremendous ? null : this.providers.mobileMoneyByName(payout.provider);
      const provider = momo || tremendous ? null : this.providers.transfersByName(payout.provider);
      if ((!momo && !provider && !tremendous) || !payout.providerTransferId) continue;
      try {
        const result = tremendous
          ? await tremendous.status(payout.reference)
          : momo
            ? await momo.status(payout.reference)
            : await provider!.transferStatus(payout.providerTransferId);
        if ((await this.apply(payout, result)).status !== 'processing') completed += 1;
      } catch (error) {
        this.logger.warn({ err: error, payoutId: payout.id }, 'Payout status check failed; will retry');
      }
    }
    return { checked: payouts.length, completed };
  }

  async simulatePayout(resellerId: string, mode: LedgerMode, id: string, outcome: 'paid' | 'failed') {
    if (mode !== 'test') throw testModeOnly();
    const payout = await this.prisma.payout.findFirst({ where: { id, resellerId, mode: 'test' }, include: { bankAccount: true } });
    if (!payout) throw notFound('payout');
    const result: TransferResult = { status: outcome, providerTransferId: payout.providerTransferId ?? `sandbox_${payout.reference}`, fee: 0n, failureReason: outcome === 'failed' ? 'Simulated failure.' : undefined };
    return presentPayout({ ...(await this.apply(payout, result)), bankAccount: payout.bankAccount });
  }
}
