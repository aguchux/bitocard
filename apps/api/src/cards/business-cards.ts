import { createHash, randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Logger, type OnModuleInit, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { Equals, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import type { Request } from 'express';
import { type Caller, CurrentCaller, personOf, resellerOf, Roles, Scopes, SessionOnly } from '../auth/caller.js';
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Card, CardMovement, Cardholder, CardStatus, CardTransaction, LedgerMode, Reseller } from '../generated/prisma/client.js';
import { minor } from '../ledger/mode.js';
import { Mode } from '../ledger/mode.js';
import { modeHeader } from '../ledger/wallet.controller.js';
import { InboxService } from '../notifications/inbox.service.js';
import { testModeOnly } from '../payments/payments.service.js';
import { ProductOnly } from '../products/product.js';
import { SettingsService } from '../settings/settings.service.js';
import { EventsService } from '../webhooks/events.service.js';
import type { EventType } from '../webhooks/events.js';
import { CardIssuers } from './card-issuers.js';
import { CardMoneyService, presentMovement, presentTransaction } from './card-money.js';
import { CardProgramsService, presentPublicProgram, type ResolvedProgram } from './card-programs.js';
import { CardsService } from './cards.service.js';
import { cardReference, type CardIssuer, IssuerError } from './issuers/issuer.js';

const usd = 'USD';
const openStatuses: CardStatus[] = ['creating', 'active', 'frozen', 'terminating'];

/** Why a reseller cannot get business cards now. */
export type BusinessCardsUnavailable = 'not_enabled' | 'country_required' | 'kyb_required' | 'account_not_active' | 'cards_not_offered' | 'issuer_not_configured' | 'issuer_in_sandbox' | 'issuer_adapter_not_built';

const unavailableText: Record<BusinessCardsUnavailable, string> = {
  not_enabled: 'Business cards are not switched on for your account. Ask BitoCard to switch them on.',
  country_required: 'Choose your business country first.',
  kyb_required: 'Business cards are for business accounts whose business has passed its check (KYB). Finish your business check in Settings.',
  account_not_active: 'Live cards need an active, verified account.',
  cards_not_offered: 'Business cards are not offered in your country yet.',
  issuer_not_configured: 'Business cards are not available right now. Try again later.',
  issuer_in_sandbox: 'Business cards are not available right now. Try again later.',
  issuer_adapter_not_built: 'Business cards are not available right now. Try again later.',
};

const unavailable = (reason: BusinessCardsUnavailable) => new ApiError(HttpStatus.FORBIDDEN, 'permission_error', reason === 'not_enabled' ? 'business_cards_not_enabled' : reason, unavailableText[reason]);
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such card.');
const conflict = (code: string, message: string, param?: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message, param);

class EnrolDto {
  @ApiProperty({ description: 'You agree to the business’s details (its verified name, registration number, address, email and phone) being shared with our card partner to set it up for cards. Must be `true`.' })
  @Equals(true)
  consent!: boolean;
}

class CreateCardDto {
  @ApiPropertyOptional({ description: 'A name for the card, to tell your cards apart (for example `Ads`). Only you see it.', maxLength: 40 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(40)
  label?: string;

  @ApiPropertyOptional({ description: 'Which earnings pay the creation fee: your country’s currency (the default) or `USD`.', example: 'NGN' })
  @IsOptional()
  @Matches(/^[A-Za-z]{3}$/)
  currency?: string;

  @ApiPropertyOptional({ description: 'Quote the fee only: nothing is made or taken.' })
  @IsOptional()
  @IsBoolean()
  preview?: boolean;

  @ApiPropertyOptional({ description: 'The most you agree to pay, in minor units of `currency`, from the preview. A higher fee is refused with `rate_changed`.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expected_amount?: number;
}

class MoveDto {
  @ApiProperty({ description: 'US cents to load onto the card (or move off it).', example: 5000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  amount!: number;

  @ApiPropertyOptional({ description: 'Which earnings to take it from (or pay it into): your country’s currency (the default) or `USD`.', example: 'NGN' })
  @IsOptional()
  @Matches(/^[A-Za-z]{3}$/)
  currency?: string;

  @ApiPropertyOptional({ description: 'Quote only: nothing moves.' })
  @IsOptional()
  @IsBoolean()
  preview?: boolean;

  @ApiPropertyOptional({ description: 'From the preview: loads refuse costing more than this (minor units of `currency`), unloads paying less, with `rate_changed`.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expected_amount?: number;
}

class ListCardsDto {
  @ApiPropertyOptional({ enum: ['open', 'active', 'frozen', 'terminated', 'failed'], description: '`open` is being made, active, frozen or closing.' })
  @IsOptional()
  @IsIn(['open', 'active', 'frozen', 'terminated', 'failed'])
  status?: string;
}

class SimulateDto {
  @ApiProperty({ enum: ['authorisation', 'settlement', 'purchase', 'reversal', 'refund', 'decline', 'fee', 'issuer_terminated'], description: 'What the card partner would report.' })
  @IsIn(['authorisation', 'settlement', 'purchase', 'reversal', 'refund', 'decline', 'fee', 'issuer_terminated'])
  kind!: 'authorisation' | 'settlement' | 'purchase' | 'reversal' | 'refund' | 'decline' | 'fee' | 'issuer_terminated';

  @ApiPropertyOptional({ description: 'US cents.', example: 1200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  amount?: number;

  @ApiPropertyOptional({ description: 'A settlement or reversal: the authorisation it finishes (its `id`).', format: 'uuid' })
  @IsOptional()
  @IsString()
  authorisation_id?: string;

  @ApiPropertyOptional({ description: 'The merchant’s name.', maxLength: 60 })
  @IsOptional()
  @IsString()
  @Length(1, 60)
  merchant?: string;

  @ApiPropertyOptional({ description: 'The merchant category code (4 digits).', example: '5734' })
  @IsOptional()
  @Matches(/^\d{4}$/)
  mcc?: string;
}

/** A business card as the API shows it: never the card number, CVV or expiry date. Money in US cents. */
export function presentBusinessCard(card: Card, money: { balance: bigint; pending: bigint; loading: bigint } = { balance: 0n, pending: 0n, loading: 0n }) {
  return {
    object: 'card' as const,
    id: card.id,
    mode: card.mode,
    status: card.status,
    status_reason: card.statusReason,
    frozen_by: card.status === 'frozen' ? (card.frozenBy === 'holder' ? ('you' as const) : ('bitocard' as const)) : null,
    brand: card.brand,
    last4: card.last4,
    label: card.label,
    currency: usd,
    balance: minor(money.balance),
    pending: minor(money.pending),
    loading: minor(money.loading),
    created_at: card.createdAt.toISOString(),
    updated_at: card.updatedAt.toISOString(),
    terminated_at: card.terminatedAt?.toISOString() ?? null,
  };
}

export function presentBusinessCardholder(holder: Cardholder, businessName: string) {
  return {
    object: 'cardholder' as const,
    id: holder.id,
    mode: holder.mode,
    status: holder.status,
    status_reason: holder.statusReason,
    business_name: businessName,
    created_at: holder.createdAt.toISOString(),
    updated_at: holder.updatedAt.toISOString(),
  };
}

export const presentCardMovement = (movement: CardMovement) => ({ ...presentMovement(movement), card_id: movement.cardId });
export const presentCardTransaction = (row: CardTransaction) => ({ ...presentTransaction(row), card_id: row.cardId });

/** The name printed on a business card: the business's verified name (else its trading name). */
const businessNameOf = (reseller: Reseller) => reseller.registeredName ?? reseller.legalName ?? reseller.name;

/**
 * Resellers' business cards (phase 7b of docs/BITOCARD_VIRTUAL_CARDS_PLAN.md): cards in the reseller business's name
 * for its own spending, loaded from its withdrawable earnings and unloaded back to them, with BitoCard's fees. Gated by
 * `reseller_business_cards` (the market and the reseller both); live needs a business account whose KYB passed. In SHQ
 * and through the API on the reseller's own keys; card details are shown only in SHQ, never through the API. Never cards
 * for the reseller's customers. Webhook events: `cardholder.updated`, `card.created`, `card.updated`, `card.terminated`,
 * `card.funded`, `card.unloaded`, `card_transaction.created`.
 */
@Injectable()
export class BusinessCardsService implements OnModuleInit {
  private readonly logger = new Logger('BusinessCards');

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly issuers: CardIssuers,
    private readonly programs: CardProgramsService,
    private readonly cards: CardsService,
    private readonly cash: CardMoneyService,
    private readonly events: EventsService,
    private readonly inbox: InboxService,
  ) {}

  onModuleInit() {
    this.cards.onChanged((before, after) => this.cardChanged(before, after));
    this.cards.onHolderChanged((_before, after) => this.holderChanged(after));
    this.cash.onMovement((card, movement) => this.movementSettled(card, movement));
    this.cash.onApplied((card, row) => this.transactionPosted(card, row));
  }

  /** Whether the reseller can have business cards now, with the issuer and programme; else the first reason why not. */
  async availability(reseller: Reseller, mode: LedgerMode): Promise<{ issuer: CardIssuer; program: ResolvedProgram; reason: null } | { issuer: null; program: ResolvedProgram | null; reason: BusinessCardsUnavailable }> {
    const no = (reason: BusinessCardsUnavailable, program: ResolvedProgram | null = null) => ({ issuer: null, program, reason }) as const;
    if (!reseller.country) return no('country_required');
    if (!(await this.settings.isOn('reseller_business_cards', reseller.id))) return no('not_enabled');
    if (mode === 'live') {
      if (reseller.accountType !== 'business' || !reseller.kybVerifiedAt) return no('kyb_required');
      if (reseller.status !== 'active' || !reseller.verifiedAt) return no('account_not_active');
    }
    const chosen = this.issuers.forNew(mode, { business: true });
    if (!chosen.issuer) return no(chosen.unavailable);
    const program = await this.programs.resolve(chosen.issuer.code, reseller.country, mode);
    if (!program?.enabled) return no('cards_not_offered', program);
    return { issuer: chosen.issuer, program, reason: null };
  }

  private async ready(reseller: Reseller, mode: LedgerMode) {
    const offered = await this.availability(reseller, mode);
    if (!offered.issuer) throw unavailable(offered.reason);
    return offered;
  }

  private reseller(resellerId: string) {
    return this.prisma.reseller.findUniqueOrThrow({ where: { id: resellerId } });
  }

  private holderOf(resellerId: string, mode: LedgerMode) {
    return this.prisma.cardholder.findFirst({ where: { ownerKind: 'reseller', resellerId, mode }, orderBy: { createdAt: 'desc' } });
  }

  /** The wallet currency asked for: the reseller's country's (the default) or US dollars. */
  private async currencyOf(reseller: Reseller, asked: string | undefined) {
    const local = reseller.country ? ((await this.prisma.country.findUnique({ where: { code: reseller.country }, select: { currency: true } }))?.currency ?? usd) : usd;
    const chosen = (asked ?? local).toUpperCase();
    if (chosen !== local && chosen !== usd) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'currency_not_held', `Use ${local === usd ? 'USD' : `${local} or USD`}.`, 'currency');
    return chosen;
  }

  private owner(reseller: Reseller, mode: LedgerMode) {
    return { kind: 'reseller' as const, resellerId: reseller.id, country: reseller.country ?? '', mode };
  }

  /** Whether cards are offered, BitoCard's fees and limits, the business's enrolment and how many cards it may still make. */
  async program(resellerId: string, mode: LedgerMode) {
    const reseller = await this.reseller(resellerId);
    const offered = await this.availability(reseller, mode);
    const holder = await this.holderOf(resellerId, mode);
    const open = holder ? await this.prisma.card.count({ where: { cardholderId: holder.id, status: { in: openStatuses } } }) : 0;
    return {
      object: 'business_card_program' as const,
      mode,
      available: offered.reason === null,
      reason: offered.reason,
      reason_text: offered.reason ? unavailableText[offered.reason] : null,
      program: offered.program ? presentPublicProgram(offered.program) : null,
      cardholder: holder ? presentBusinessCardholder(holder, businessNameOf(reseller)) : null,
      cards_left: offered.program ? Math.max(0, offered.program.maxCardsPerHolder - open) : 0,
    };
  }

  async cardholder(resellerId: string, mode: LedgerMode) {
    const reseller = await this.reseller(resellerId);
    let holder = await this.holderOf(resellerId, mode);
    if (!holder) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'Your business is not set up for cards yet.');
    if (holder.status === 'pending' && holder.issuerCardholderId) holder = await this.cards.refreshHolder(holder);
    return presentBusinessCardholder(holder, businessNameOf(reseller));
  }

  /**
   * Sets the business up with the card partner, from its verified details (never a person's documents). Asking again
   * returns an approved or pending business as it is; a refused one can try again once its details are corrected.
   */
  async enrol(resellerId: string, mode: LedgerMode) {
    const reseller = await this.reseller(resellerId);
    const { issuer } = await this.ready(reseller, mode);
    let holder = await this.holderOf(resellerId, mode);
    if (holder && holder.issuer === issuer.code && holder.status === 'pending' && holder.issuerCardholderId) holder = await this.cards.refreshHolder(holder);
    if (holder && holder.issuer === issuer.code && (holder.status === 'approved' || (holder.status === 'pending' && holder.issuerCardholderId))) return presentBusinessCardholder(holder, businessNameOf(reseller));
    if (holder?.status === 'suspended') throw conflict('cardholder_suspended', 'Cards are paused on your account. Contact BitoCard support.');
    const owner = await this.prisma.resellerMember.findFirst({ where: { resellerId, role: 'owner' }, include: { user: { select: { email: true } } } });
    const id = randomUUID();
    const reference = cardReference('bc_vch', id);
    const row = holder
      ? await this.prisma.cardholder.update({ where: { id: holder.id }, data: { issuer: issuer.code, reference, status: 'pending', statusReason: null, issuerCardholderId: null, consentedAt: new Date() } })
      : await this.prisma.cardholder.create({ data: { id, ownerKind: 'reseller', resellerId, issuer: issuer.code, mode, status: 'pending', reference, consentedAt: new Date() } });
    try {
      const answer = await issuer.enrolBusiness({
        reference,
        businessName: businessNameOf(reseller),
        registrationNumber: reseller.registrationNumber,
        email: owner?.user.email ?? '',
        phone: reseller.businessPhone ?? reseller.signupPhone ?? null,
        country: reseller.country!,
        address: reseller.addressLine && reseller.city ? { line1: reseller.addressLine, city: reseller.city, state: reseller.state, postalCode: reseller.postalCode, country: reseller.country! } : null,
      });
      return presentBusinessCardholder(await this.cards.applyHolder(row, answer), businessNameOf(reseller));
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      const reason = error.definite ? `Our card partner could not check the business: ${error.message.replace(/^\w+: (\d+ )?/, '')}` : 'We could not reach our card partner. Try again in a moment.';
      const updated = await this.prisma.cardholder.update({ where: { id: row.id }, data: { status: error.definite ? 'rejected' : 'pending', statusReason: reason.slice(0, 300) } });
      if (error.definite) await this.holderChanged(updated);
      return presentBusinessCardholder(updated, businessNameOf(reseller));
    }
  }

  /** A new card, quoted first (`preview`), its fee from the business's withdrawable earnings. */
  async create(resellerId: string, mode: LedgerMode, input: CreateCardDto) {
    const reseller = await this.reseller(resellerId);
    const { issuer, program } = await this.ready(reseller, mode);
    let holder = await this.holderOf(resellerId, mode);
    if (holder?.status === 'pending' && holder.issuerCardholderId) holder = await this.cards.refreshHolder(holder);
    if (!holder || holder.issuer !== issuer.code || holder.status !== 'approved' || !holder.issuerCardholderId) {
      throw conflict(holder?.status === 'pending' ? 'cardholder_pending' : 'cardholder_required', holder?.status === 'pending' ? 'Your business is still being checked by our card partner. Try again shortly.' : 'Set your business up for cards first (POST /v1/cards/cardholder).');
    }
    const open = await this.prisma.card.count({ where: { cardholderId: holder.id, status: { in: openStatuses } } });
    if (open >= program.maxCardsPerHolder) throw conflict('card_limit_reached', `You can have ${program.maxCardsPerHolder} cards at a time. Close one first.`);
    const currency = await this.currencyOf(reseller, input.currency);
    const fee = await this.cash.creationQuote(program, currency);
    if (input.preview) return { object: 'card_quote' as const, fee: minor(fee.fee), currency: usd, wallet: { amount: minor(fee.cost), currency }, rate: fee.rate };
    if (input.expected_amount !== undefined && fee.cost > BigInt(input.expected_amount)) throw conflict('rate_changed', 'The fee changed. Check the new amount and try again.', 'expected_amount');
    const card = await this.cards.issueCard({ owner: this.owner(reseller, mode), holder, issuer, program, resellerId, storeId: null, label: input.label, fee, name: businessNameOf(reseller) });
    return this.present(card);
  }

  async list(resellerId: string, mode: LedgerMode, filter: ListCardsDto) {
    const status = filter.status === 'open' ? { in: openStatuses } : filter.status ? (filter.status as CardStatus) : { not: 'failed' as CardStatus };
    const rows = await this.prisma.card.findMany({ where: { mode, resellerId, status, cardholder: { ownerKind: 'reseller' } }, orderBy: { createdAt: 'desc' }, take: 100 });
    const money = await this.cards.money(
      rows.map(card => card.id),
      mode,
    );
    return { object: 'list' as const, data: rows.map(card => presentBusinessCard(card, money.get(card.id))), has_more: false };
  }

  private async own(resellerId: string, mode: LedgerMode, id: string) {
    const card = await this.prisma.card.findFirst({ where: { id, mode, resellerId, cardholder: { ownerKind: 'reseller' } } });
    if (!card) throw notFound();
    return card;
  }

  private async present(card: Card) {
    return presentBusinessCard(card, (await this.cards.money([card.id], card.mode)).get(card.id));
  }

  async get(resellerId: string, mode: LedgerMode, id: string) {
    let card = await this.own(resellerId, mode, id);
    if (card.status === 'creating' || card.status === 'terminating') card = await this.cards.readBack(card);
    return this.present(card);
  }

  async freeze(resellerId: string, mode: LedgerMode, id: string) {
    return this.present(await this.cards.holderFreeze(await this.own(resellerId, mode, id)));
  }

  async unfreeze(resellerId: string, mode: LedgerMode, id: string) {
    return this.present(await this.cards.holderUnfreeze(await this.own(resellerId, mode, id)));
  }

  async terminate(resellerId: string, mode: LedgerMode, id: string) {
    return this.present(await this.cards.holderTerminate(await this.own(resellerId, mode, id)));
  }

  /** A load from withdrawable earnings, quoted first (`preview`). */
  async fund(resellerId: string, mode: LedgerMode, id: string, input: MoveDto) {
    const reseller = await this.reseller(resellerId);
    const { program } = await this.ready(reseller, mode);
    const card = await this.own(resellerId, mode, id);
    if (card.status !== 'active') throw conflict('card_not_active', card.status === 'frozen' ? 'Unfreeze the card to load it.' : 'Only an active card can be loaded.');
    const currency = await this.currencyOf(reseller, input.currency);
    const quote = await this.cash.fundQuote(card, program, { amount: input.amount, currency });
    const shown = { object: 'card_load_quote' as const, card_id: card.id, amount: minor(quote.amount), fee: minor(quote.fee), total: minor(quote.total), currency: usd, wallet: { amount: minor(quote.cost), currency }, rate: quote.rate };
    if (input.preview) return shown;
    if (input.expected_amount !== undefined && quote.cost > BigInt(input.expected_amount)) throw conflict('rate_changed', 'The rate changed. Check the new amount and try again.', 'expected_amount');
    const movement = await this.cash.fund(card, this.owner(reseller, mode), quote);
    return { object: 'card_load' as const, movement: presentCardMovement(movement), card: await this.present(await this.prisma.card.findUniqueOrThrow({ where: { id: card.id } })) };
  }

  /** Money off the card into withdrawable earnings, quoted first (`preview`). */
  async unload(resellerId: string, mode: LedgerMode, id: string, input: MoveDto) {
    const reseller = await this.reseller(resellerId);
    const card = await this.own(resellerId, mode, id);
    if (card.status !== 'active' && card.status !== 'frozen') throw conflict('card_not_active', 'Money can only be moved off an open card.');
    if (card.frozenBy && card.frozenBy !== 'holder') throw conflict('card_frozen_by_bitocard', 'We froze this card. Contact BitoCard support to move its money.');
    const program = await this.programs.resolve(card.issuer, reseller.country ?? '', mode);
    if (!program) throw unavailable('cards_not_offered');
    const currency = await this.currencyOf(reseller, input.currency);
    const quote = await this.cash.unloadQuote(card, program, { amount: input.amount, currency });
    const shown = { object: 'card_unload_quote' as const, card_id: card.id, amount: minor(quote.amount), fee: minor(quote.fee), currency: usd, wallet: { amount: minor(quote.gets), currency }, rate: quote.rate };
    if (input.preview) return shown;
    if (input.expected_amount !== undefined && quote.gets < BigInt(input.expected_amount)) throw conflict('rate_changed', 'The rate changed. Check the new amount and try again.', 'expected_amount');
    const movement = await this.cash.unload(card, quote);
    return { object: 'card_unload' as const, movement: presentCardMovement(movement), card: await this.present(await this.prisma.card.findUniqueOrThrow({ where: { id: card.id } })) };
  }

  /** The card's loads, unloads and payments, newest first. */
  async activity(resellerId: string, mode: LedgerMode, id: string) {
    const card = await this.own(resellerId, mode, id);
    const [movements, transactions] = await Promise.all([
      this.prisma.cardMovement.findMany({ where: { cardId: card.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.cardTransaction.findMany({ where: { cardId: card.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const data = [...movements.map(presentCardMovement), ...transactions.map(presentCardTransaction)].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100);
    return { object: 'list' as const, data, has_more: false };
  }

  async simulate(resellerId: string, mode: LedgerMode, id: string, input: SimulateDto) {
    if (mode !== 'test') throw testModeOnly();
    const reseller = await this.reseller(resellerId);
    const card = await this.own(resellerId, mode, id);
    const result = await this.cards.simulateOn(card, reseller.country ?? '', input);
    return { object: 'card_simulation' as const, transaction_id: 'transaction_id' in result ? result.transaction_id : null, card: await this.present(await this.prisma.card.findUniqueOrThrow({ where: { id: card.id } })) };
  }

  /** Shows the card's details to a team member in SHQ (the issuer's short-lived token); recorded, and the team told. */
  async reveal(resellerId: string, mode: LedgerMode, id: string, viewer: { userId: string; ipHash: string | null }) {
    const card = await this.own(resellerId, mode, id);
    const { reveal, shown } = await this.cards.revealCard(card, { kind: 'reseller_member', id: viewer.userId, ipHash: viewer.ipHash, channel: 'shq' });
    const who = await this.prisma.user.findUnique({ where: { id: viewer.userId }, select: { name: true } });
    await this.inbox.reseller(resellerId, 'card.revealed', {
      subject: reveal.id,
      title: `Business card •••• ${card.last4 ?? ''} details shown`,
      body: `${who?.name ?? 'A team member'} viewed the card’s details. If this was not expected, freeze the card.`,
      link: `/wallet/cards/${card.id}`,
      mode,
    });
    return shown;
  }

  // Webhook events: business cards only (never store customers' cards), recorded once each change is made.

  private async isBusiness(card: Card) {
    const holder = await this.prisma.cardholder.findUnique({ where: { id: card.cardholderId }, select: { ownerKind: true } });
    return holder?.ownerKind === 'reseller';
  }

  private async record(card: { resellerId: string; mode: LedgerMode }, type: EventType, object: object) {
    await this.prisma.$transaction(tx => this.events.record(tx, { resellerId: card.resellerId, storeId: null, mode: card.mode, type, object }));
    this.events.committed();
  }

  private async cardChanged(before: Card | null, after: Card) {
    if (!before || !(await this.isBusiness(after))) return;
    const object = await this.present(after);
    if (before.status === 'creating' && (after.status === 'active' || after.status === 'frozen')) await this.record(after, 'card.created', object);
    else if (after.status === 'terminated') await this.record(after, 'card.terminated', object);
    else await this.record(after, 'card.updated', object);
    if (after.status === 'frozen' && after.frozenBy && after.frozenBy !== 'holder') {
      await this.inbox.reseller(after.resellerId, 'card.frozen', {
        subject: `${after.id}:frozen:${after.updatedAt.toISOString()}`,
        title: `Business card •••• ${after.last4 ?? ''} frozen`,
        body: after.statusReason ?? 'BitoCard froze this card. Contact BitoCard support.',
        link: `/wallet/cards/${after.id}`,
        mode: after.mode,
      });
    }
  }

  private async holderChanged(holder: Cardholder) {
    if (holder.ownerKind !== 'reseller') return;
    const reseller = await this.reseller(holder.resellerId);
    await this.record(holder, 'cardholder.updated', presentBusinessCardholder(holder, businessNameOf(reseller)));
  }

  private async movementSettled(card: Card, movement: CardMovement) {
    if (!(await this.isBusiness(card))) return;
    if (movement.kind === 'fund') await this.record(card, 'card.funded', presentCardMovement(movement));
    else await this.record(card, 'card.unloaded', presentCardMovement(movement));
  }

  private async transactionPosted(card: Card, row: CardTransaction) {
    if (!(await this.isBusiness(card))) return;
    await this.record(card, 'card_transaction.created', presentCardTransaction(row));
  }
}

const read = ['admin', 'finance', 'developer', 'support'] as const;
const write = ['admin', 'finance'] as const;

/**
 * Your business's own virtual cards (`/v1/cards`): US dollar cards in your business's name for its own spending, loaded
 * from your withdrawable earnings. API keys with `cards:read` and `cards:write`, and SHQ.
 */
@ApiTags('Cards')
@ApiBearerAuth()
@modeHeader
@Controller('cards')
@ProductOnly('bitocard')
export class BusinessCardsController {
  constructor(private readonly cards: BusinessCardsService) {}

  @ApiOperation({ summary: 'Card programme', description: 'Whether your business can have cards now (and why not), BitoCard’s fees and limits, your business’s enrolment and how many more cards it can make.' })
  @Roles(...read)
  @Scopes('cards:read')
  @Get('program')
  program(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode) {
    return this.cards.program(resellerOf(caller), mode);
  }

  @ApiOperation({ summary: 'Get the cardholder', description: 'Your business as our card partner has it: `pending` while it is checked, then `approved` or `rejected` (with why).' })
  @Roles(...read)
  @Scopes('cards:read')
  @Get('cardholder')
  cardholder(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode) {
    return this.cards.cardholder(resellerOf(caller), mode);
  }

  @ApiOperation({
    summary: 'Set up your business for cards',
    description: 'Shares your business’s verified details with our card partner (with your `consent`) so it can hold cards. Usually approved at once; `pending` is decided shortly (`cardholder.updated`). Asking again returns it as it is.',
  })
  @Roles(...write)
  @Scopes('cards:write')
  @Post('cardholder')
  @HttpCode(HttpStatus.OK)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the body is read only to validate `consent`
  enrol(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Body() _body: EnrolDto) {
    return this.cards.enrol(resellerOf(caller), mode);
  }

  @ApiOperation({
    summary: 'Make a card',
    description: 'A new card in your business’s name. Send `preview: true` first to see the creation fee in your earnings’ currency, then the same request with `expected_amount`. The fee is taken from your withdrawable earnings with the card; it comes back if our card partner refuses the card. A card is ready once its status is `active` (`card.created`).',
  })
  @Roles(...write)
  @Scopes('cards:write')
  @Post()
  create(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Body() body: CreateCardDto) {
    return this.cards.create(resellerOf(caller), mode, body);
  }

  @ApiOperation({ summary: 'List cards', description: 'Your business’s cards, newest first (cards that were never made are left out unless asked for).' })
  @Roles(...read)
  @Scopes('cards:read')
  @Get()
  list(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() query: ListCardsDto) {
    return this.cards.list(resellerOf(caller), mode, query);
  }

  @ApiOperation({ summary: 'Get a card', description: 'Its status and balance. Never the card number, CVV or expiry date: those are shown only in Seller HQ.' })
  @Roles(...read)
  @Scopes('cards:read')
  @Get(':id')
  get(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.get(resellerOf(caller), mode, id);
  }

  @ApiOperation({
    summary: 'Load a card',
    description: 'Moves money from your withdrawable earnings onto the card, with BitoCard’s funding fee, at BitoCard’s rate when the earnings are not in US dollars. Send `preview: true` first, then `expected_amount`. The money is set aside before our card partner is asked; `movement.status` is `succeeded`, `failed` (the money is back) or `pending` (settled later, `card.funded`).',
  })
  @Roles(...write)
  @Scopes('cards:write')
  @Post(':id/fund')
  @HttpCode(HttpStatus.OK)
  fund(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: MoveDto) {
    return this.cards.fund(resellerOf(caller), mode, id, body);
  }

  @ApiOperation({ summary: 'Move money off a card', description: 'Back into your withdrawable earnings (less any unload fee), at BitoCard’s rate. Quote first with `preview`. Settled at once or later (`card.unloaded`).' })
  @Roles(...write)
  @Scopes('cards:write')
  @Post(':id/unload')
  @HttpCode(HttpStatus.OK)
  unload(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: MoveDto) {
    return this.cards.unload(resellerOf(caller), mode, id, body);
  }

  @ApiOperation({ summary: 'Freeze a card', description: 'Stops payments until you unfreeze it. A card BitoCard froze can only be unfrozen by BitoCard.' })
  @Roles(...write)
  @Scopes('cards:write')
  @Post(':id/freeze')
  @HttpCode(HttpStatus.OK)
  freeze(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.freeze(resellerOf(caller), mode, id);
  }

  @ApiOperation({ summary: 'Unfreeze a card', description: 'A card you froze.' })
  @Roles(...write)
  @Scopes('cards:write')
  @Post(':id/unfreeze')
  @HttpCode(HttpStatus.OK)
  unfreeze(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.unfreeze(resellerOf(caller), mode, id);
  }

  @ApiOperation({ summary: 'Close a card', description: 'For good, once no payment is waiting to settle. Its balance goes back to your US dollar earnings (`card.unloaded`).' })
  @Roles(...write)
  @Scopes('cards:write')
  @Post(':id/terminate')
  @HttpCode(HttpStatus.OK)
  terminate(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.terminate(resellerOf(caller), mode, id);
  }

  @ApiOperation({ summary: 'List a card’s activity', description: 'Its loads and unloads (`card_movement`) and payments (`card_transaction`: authorisations, settlements, reversals, refunds, declines with why, and the card partner’s fees), newest first.' })
  @Roles(...read)
  @Scopes('cards:read')
  @Get(':id/transactions')
  transactions(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.activity(resellerOf(caller), mode, id);
  }

  @ApiOperation({ summary: 'Simulate card activity (sandbox)', description: 'Test mode only: a payment, settlement, reversal, refund, decline or fee as our card partner would report it, or the card closed by the partner, through the same path as real activity (and its webhook events).' })
  @Roles(...write)
  @Scopes('cards:write')
  @Post(':id/simulate')
  @HttpCode(HttpStatus.OK)
  simulate(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: SimulateDto) {
    return this.cards.simulate(resellerOf(caller), mode, id, body);
  }

  @ApiOperation({ summary: 'Show card details (Seller HQ only)', description: 'The card partner’s short-lived token for the card’s details, for a team member signed in to Seller HQ. Never with an API key. Recorded, at most 10 a day per card, and your team is told.' })
  @SessionOnly()
  @Roles(...write)
  @Post(':id/reveal')
  @HttpCode(HttpStatus.OK)
  @SkipIdempotency()
  reveal(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    const ip = req.ip ? createHash('sha256').update(req.ip).digest('hex').slice(0, 32) : null;
    return this.cards.reveal(resellerOf(caller), mode, id, { userId: personOf(caller), ipHash: ip });
  }
}
