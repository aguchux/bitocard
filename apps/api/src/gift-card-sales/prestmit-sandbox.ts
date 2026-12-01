import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { AdminRoles, type Caller, CurrentCaller, personOf, RealmOnly } from '../auth/caller.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { PrestmitSandboxTest, Prisma } from '../generated/prisma/client.js';
import { inSandbox, urlsFor } from '../integrations/endpoints.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { ProviderError } from '../payments/provider-error.js';
import { ProductOnly } from '../products/product.js';
import { Prestmit } from './prestmit.js';

export const sandboxTestKinds = ['sell_approved', 'sell_rejected', 'buy', 'withdrawal'] as const;
export type SandboxTestKind = (typeof sandboxTestKinds)[number];

/** What each test shows Prestmit, in its words. */
const kindLabels: Record<SandboxTestKind, string> = {
  sell_approved: 'Sell gift card: approved',
  sell_rejected: 'Sell gift card: rejected',
  buy: 'Buy gift card',
  withdrawal: 'Withdrawal (Naira)',
};

type Webhook = { event: string; status: string | null; received_at: string };

const conflict = (code: string, message: string, param?: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message, param);

/** `bc_pt_` and 32 hex digits: what Prestmit's `uniqueIdentifier` carries for a sandbox test. */
const testReference = () => `bc_pt_${randomUUID().replace(/-/g, '')}`;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});

/**
 * Runs BitoCard's Prestmit flows against Prestmit's sandbox, for real: sell trades (one Prestmit is asked to approve and
 * one to reject; Prestmit's team decides them), a buy, a Naira withdrawal, with every reference Prestmit gives and every
 * webhook it sends recorded, so the runs can be shown to Prestmit before going live. Refused unless Prestmit's Sandbox
 * switch is on, so it never touches live money. BitoCard's customers' own sales are untouched (they are never sent to
 * Prestmit from BitoCard's sandbox).
 */
@Injectable()
export class PrestmitSandboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly audit: AuditService,
  ) {}

  private sandboxOn() {
    return inSandbox(this.integrations.config, 'prestmit');
  }

  /** Prestmit's sandbox with BitoCard's saved (sandbox) keys; refused while the Sandbox switch is off. */
  private client() {
    const config = this.integrations.config;
    if (!this.sandboxOn()) throw conflict('prestmit_not_in_sandbox', 'Switch Prestmit to its sandbox (Settings > Integrations > Prestmit) first: these tests never run against live.');
    const prestmit = new Prestmit({ apiKey: config.PRESTMIT_API_KEY, apiSecret: config.PRESTMIT_API_SECRET, accountPin: config.PRESTMIT_ACCOUNT_PIN, baseUrl: urlsFor(config, 'sandbox').PRESTMIT_API_URL });
    if (!prestmit.configured()) throw conflict('prestmit_not_configured', 'Save Prestmit’s sandbox API key and secret first (Settings > Integrations > Prestmit).');
    return prestmit;
  }

  /** What can be tested now: the switches, the sandbox account, cards to sell and buy, bank accounts, and every run so far. */
  async overview() {
    const config = this.integrations.config;
    const tests = await this.prisma.prestmitSandboxTest.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    const base = {
      object: 'prestmit_sandbox' as const,
      sandbox: this.sandboxOn(),
      configured: Boolean(config.PRESTMIT_API_KEY && config.PRESTMIT_API_SECRET),
      webhook_secret: Boolean(config.PRESTMIT_WEBHOOK_SECRET),
      account_pin: Boolean(config.PRESTMIT_ACCOUNT_PIN),
      webhook_url: `${String(config.API_PUBLIC_URL).replace(/\/+$/, '')}/v1/webhooks/prestmit`,
      tests: tests.map(test => this.present(test)),
    };
    if (!base.sandbox || !base.configured) return { ...base, account: null, sell_cards: [], buy_cards: [], bank_accounts: [], banks: [], errors: [] };
    const prestmit = this.client();
    const errors: string[] = [];
    const attempt = async <T>(label: string, run: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        errors.push(`${label}: ${error instanceof Error ? error.message.replace(/^prestmit: /, '') : 'unknown error'}`);
        return fallback;
      }
    };
    const [account, sellCards, buyCards, bankAccounts, banks] = await Promise.all([
      attempt('Account', () => prestmit.account(), null),
      attempt('Cards to sell', () => prestmit.sellableCards(), []),
      attempt('Cards to buy', () => prestmit.buyableCards(2), []),
      attempt('Bank accounts', () => prestmit.bankAccounts(), []),
      attempt('Banks', () => prestmit.nigerianBanks(), []),
    ]);
    return {
      ...base,
      account: account && { naira_balance: account.nairaBalance, has_account_pin: account.hasAccountPin, withdrawal_2fa: account.withdrawal2fa, frozen: account.frozen },
      sell_cards: sellCards
        .filter(card => card.form !== 'physical')
        .slice(0, 50)
        .map(card => ({ id: card.id, name: card.name, rate: card.rate, minimum: card.minimum, country: card.country })),
      buy_cards: buyCards
        .filter(card => !card.preOrder)
        .slice(0, 50)
        .map(card => ({ sku: card.sku, title: card.title, min_price: card.minPrice, max_price: card.maxPrice, currency: card.currency })),
      bank_accounts: bankAccounts.map(item => ({ id: item.id, bank: item.bank, account_name: item.accountName, last4: item.last4, status: item.status })),
      banks,
      errors,
    };
  }

  /** A sell trade with an e-code, for Prestmit to approve or reject as `kind` says. */
  async sell(adminId: string, input: { kind: 'sell_approved' | 'sell_rejected'; card_id: string; amount: number; code: string }) {
    const prestmit = this.client();
    const card = (await prestmit.sellableCards()).find(item => item.id === input.card_id);
    if (!card) throw conflict('card_unavailable', 'Prestmit’s sandbox does not buy that card now. Choose another.', 'card_id');
    if (input.amount < card.minimum) throw conflict('amount_too_small', `Prestmit takes at least ${card.minimum} for ${card.name}.`, 'amount');
    return this.run(adminId, input.kind, { card: card.name, card_id: card.id, amount: input.amount, rate: card.rate, code_last4: input.code.slice(-4) }, async reference => {
      const trade = await prestmit.createTrade({ cardId: card.id, amount: input.amount, uniqueIdentifier: reference, code: input.code, photos: [] });
      return { providerReference: trade.reference || null, status: trade.status };
    });
  }

  /** One card bought from the sandbox's Naira wallet (its codes are never kept, only how many came). */
  async buy(adminId: string, input: { sku: string; price: number }) {
    const prestmit = this.client();
    const card = (await prestmit.buyableCards(4)).find(item => item.sku === input.sku);
    if (!card) throw conflict('card_unavailable', 'Prestmit’s sandbox does not sell that card now. Choose another.', 'sku');
    if (input.price < card.minPrice || input.price > card.maxPrice) throw conflict('price_out_of_range', `${card.title} sells from ${card.minPrice} to ${card.maxPrice} ${card.currency}.`, 'price');
    const cost = await prestmit.buyCost(card.sku, input.price, 1);
    return this.run(adminId, 'buy', { card: card.title, sku: card.sku, price: input.price, currency: card.currency, naira_cost: cost.naira }, async reference => {
      const trade = await prestmit.buy({ sku: card.sku, price: input.price, quantity: 1, uniqueIdentifier: reference });
      return { providerReference: trade.reference || null, status: trade.status, details: { codes_delivered: trade.cards.length, paid_naira: trade.paidNaira } };
    });
  }

  /** Adds a Naira bank account to the sandbox account, to withdraw to. */
  async addBankAccount(adminId: string, input: { bank_id: string; account_number: string }) {
    const prestmit = this.client();
    try {
      const account = await prestmit.addBankAccount({ bankId: input.bank_id, accountNumber: input.account_number, uniqueIdentifier: testReference() });
      await this.audit.record({ actorId: adminId, action: 'prestmit_sandbox.bank_account_added', targetType: 'integration', targetId: 'prestmit', before: null, after: { bank: account.bank, last4: account.last4 } });
      return { object: 'prestmit_bank_account' as const, id: account.id, bank: account.bank, account_name: account.accountName, last4: account.last4, status: account.status };
    } catch (error) {
      throw conflict('prestmit_refused', `Prestmit’s sandbox refused the bank account (${message(error)}).`);
    }
  }

  /** A Naira withdrawal from the sandbox wallet to one of its bank accounts (at least ₦1,000). */
  async withdraw(adminId: string, input: { bank_account_id: string; amount: number }) {
    if (!this.integrations.config.PRESTMIT_ACCOUNT_PIN) throw conflict('account_pin_missing', 'Save the Prestmit account PIN first (Settings > Integrations > Prestmit): withdrawals need it.');
    const prestmit = this.client();
    const account = (await prestmit.bankAccounts()).find(item => item.id === input.bank_account_id);
    if (!account) throw conflict('bank_account_unknown', 'That bank account is not on Prestmit’s sandbox account.', 'bank_account_id');
    return this.run(adminId, 'withdrawal', { amount: input.amount, wallet: 'NAIRA', bank: account.bank, last4: account.last4 }, async reference => {
      const withdrawal = await prestmit.withdraw({ bankAccountId: account.id, amount: input.amount, uniqueIdentifier: reference, narration: 'BitoCard sandbox test' });
      return { providerReference: withdrawal.id || withdrawal.reference || null, status: withdrawal.status };
    });
  }

  /** Reads a test's state back from Prestmit (its trade or withdrawal, found by BitoCard's reference or Prestmit's). */
  async refresh(id: string) {
    const test = await this.prisma.prestmitSandboxTest.findUnique({ where: { id } });
    if (!test) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such test.');
    const prestmit = this.client();
    let found: { status: string; reference: string | null; note: string | null } | null = null;
    try {
      if (test.kind === 'sell_approved' || test.kind === 'sell_rejected') {
        const trade = await prestmit.findTrade(test.uniqueIdentifier);
        found = trade && { status: trade.status, reference: trade.reference || null, note: trade.rejectionReason };
      } else if (test.kind === 'buy') {
        const trade = await prestmit.findBuy({ uniqueIdentifier: test.uniqueIdentifier, reference: test.providerReference ?? undefined });
        found = trade && { status: trade.status, reference: trade.reference || null, note: null };
      } else {
        const withdrawal = await prestmit.findWithdrawal({ uniqueIdentifier: test.uniqueIdentifier, id: test.providerReference ?? undefined });
        found = withdrawal && { status: withdrawal.status, reference: withdrawal.id || null, note: withdrawal.rejectReason };
      }
    } catch (error) {
      const updated = await this.prisma.prestmitSandboxTest.update({ where: { id }, data: { lastError: `Could not read it back: ${message(error)}`, checkedAt: new Date() } });
      return this.present(updated);
    }
    const updated = await this.prisma.prestmitSandboxTest.update({
      where: { id },
      data: found
        ? { status: found.status, providerReference: test.providerReference ?? found.reference, lastError: found.note, checkedAt: new Date() }
        : { lastError: 'Prestmit’s history does not show it yet.', checkedAt: new Date() },
    });
    return this.present(updated);
  }

  /**
   * A webhook from Prestmit about one of these tests (named by `bc_pt_` in `uniqueIdentifier` or
   * `partnersApiIdentifier`, or by Prestmit's reference or id): recorded on the test, with its status. False when it is
   * about something else, which goes on to the usual handling.
   */
  async recordWebhook(payload: unknown): Promise<boolean> {
    const body = record(payload);
    const data = record(body.data);
    const event = typeof body.event === 'string' ? body.event : 'unknown';
    const named = [data.uniqueIdentifier, data.partnersApiIdentifier, data.unique_identifier].filter((value): value is string => typeof value === 'string' && value.startsWith('bc_pt_'));
    const references = [data.reference, data.id].filter(value => typeof value === 'string' || typeof value === 'number').map(String);
    if (!named.length && !references.length) return false;
    const test = await this.prisma.prestmitSandboxTest.findFirst({
      where: { OR: [...(named.length ? [{ uniqueIdentifier: { in: named } }] : []), ...(references.length ? [{ providerReference: { in: references } }] : [])] },
    });
    if (!test) return false;
    const status = typeof data.status === 'string' ? data.status.toUpperCase() : null;
    const webhooks = [...(Array.isArray(test.webhooks) ? (test.webhooks as Webhook[]) : []), { event, status, received_at: new Date().toISOString() }].slice(-20);
    const note = typeof data.rejectReason === 'string' ? data.rejectReason : typeof data.rejectionReason === 'string' ? data.rejectionReason : null;
    await this.prisma.prestmitSandboxTest.update({
      where: { id: test.id },
      data: { webhooks: webhooks as unknown as Prisma.InputJsonValue, ...(status ? { status } : {}), ...(note ? { lastError: note } : {}) },
    });
    return true;
  }

  /** One request to Prestmit, recorded before it is sent (so a lost reply still leaves the reference) and after. */
  private async run(adminId: string, kind: SandboxTestKind, details: Record<string, unknown>, send: (reference: string) => Promise<{ providerReference: string | null; status: string; details?: Record<string, unknown> }>) {
    const test = await this.prisma.prestmitSandboxTest.create({ data: { kind, uniqueIdentifier: testReference(), status: 'SENDING', details: details as Prisma.InputJsonValue, createdById: adminId || null } });
    let updated: PrestmitSandboxTest;
    try {
      const result = await send(test.uniqueIdentifier);
      updated = await this.prisma.prestmitSandboxTest.update({
        where: { id: test.id },
        data: { providerReference: result.providerReference, status: result.status, details: { ...details, ...result.details } as Prisma.InputJsonValue },
      });
    } catch (error) {
      // An unclear failure (a timeout) may still have reached Prestmit: Check with Prestmit finds it by reference.
      const unclear = error instanceof ProviderError && !error.definite;
      updated = await this.prisma.prestmitSandboxTest.update({ where: { id: test.id }, data: { status: unclear ? 'UNCLEAR' : 'ERROR', lastError: message(error) } });
    }
    await this.audit.record({ actorId: adminId || null, action: `prestmit_sandbox.${kind}`, targetType: 'integration', targetId: 'prestmit', before: null, after: { test: test.id, status: updated.status, reference: updated.providerReference } });
    return this.present(updated);
  }

  present(test: PrestmitSandboxTest) {
    return {
      object: 'prestmit_sandbox_test' as const,
      id: test.id,
      kind: test.kind as SandboxTestKind,
      label: kindLabels[test.kind as SandboxTestKind] ?? test.kind,
      unique_identifier: test.uniqueIdentifier,
      provider_reference: test.providerReference,
      status: test.status,
      details: record(test.details),
      note: test.lastError,
      webhooks: Array.isArray(test.webhooks) ? (test.webhooks as Webhook[]) : [],
      created_at: test.createdAt.toISOString(),
      checked_at: test.checkedAt?.toISOString() ?? null,
    };
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message.replace(/^prestmit: /, '') : 'unknown error';
}

class SellTestDto {
  @IsIn(['sell_approved', 'sell_rejected']) kind: 'sell_approved' | 'sell_rejected';
  @IsString() @MaxLength(40) card_id: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(10_000) amount: number;
  /** The e-code sent to Prestmit's sandbox (a test code). */
  @IsString() @Matches(/^[A-Za-z0-9 -]{4,60}$/, { message: 'code must be 4 to 60 letters, digits, spaces or hyphens' }) code: string;
}

class BuyTestDto {
  @IsString() @MaxLength(80) sku: string;
  @Type(() => Number) @IsNumber() @Min(0.01) @Max(10_000) price: number;
}

class BankAccountDto {
  @IsString() @Matches(/^[0-9]{1,10}$/) bank_id: string;
  @IsString() @Matches(/^[0-9]{10}$/, { message: 'account_number must be a 10-digit NUBAN' }) account_number: string;
}

class WithdrawalTestDto {
  @IsString() @Matches(/^[0-9A-Za-z-]{1,40}$/) bank_account_id: string;
  @Type(() => Number) @IsInt() @Min(1000) @Max(1_000_000) amount: number;
}

/** Admins: runs against Prestmit's sandbox (operations and finance), to show Prestmit before going live. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/prestmit-sandbox')
@ProductOnly('bitocard')
export class AdminPrestmitSandboxController {
  constructor(private readonly sandbox: PrestmitSandboxService) {}

  @Get()
  @AdminRoles('operations', 'finance')
  overview() {
    return this.sandbox.overview();
  }

  @Post('sell')
  @AdminRoles('operations', 'finance')
  sell(@CurrentCaller() caller: Caller, @Body() body: SellTestDto) {
    return this.sandbox.sell(personOf(caller), body);
  }

  @Post('buy')
  @AdminRoles('operations', 'finance')
  buy(@CurrentCaller() caller: Caller, @Body() body: BuyTestDto) {
    return this.sandbox.buy(personOf(caller), body);
  }

  @Post('bank-accounts')
  @AdminRoles('operations', 'finance')
  bankAccount(@CurrentCaller() caller: Caller, @Body() body: BankAccountDto) {
    return this.sandbox.addBankAccount(personOf(caller), body);
  }

  @Post('withdrawal')
  @AdminRoles('operations', 'finance')
  withdraw(@CurrentCaller() caller: Caller, @Body() body: WithdrawalTestDto) {
    return this.sandbox.withdraw(personOf(caller), body);
  }

  @Post('tests/:id/refresh')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations', 'finance')
  refresh(@Param('id', ParseUUIDPipe) id: string) {
    return this.sandbox.refresh(id);
  }
}
