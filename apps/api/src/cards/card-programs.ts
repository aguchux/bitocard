import { Body, Controller, Get, HttpStatus, Injectable, Param, Put, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp } from '../auth/caller.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import type { CardProgram, LedgerMode } from '../generated/prisma/client.js';
import { ProductOnly } from '../products/product.js';

/**
 * Merchant categories cards never pay unless finance changes a programme: money transfer (4829), quasi-cash and crypto
 * (6051), stored-value loads (6540), lotteries and race betting (7800 to 7802) and gambling (7995).
 */
export const defaultBlockedMccs = ['4829', '6051', '6540', '7800', '7801', '7802', '7995'] as const;

/** What a programme gives when none is saved: BitoCard's sandbox issuer in test mode, so the whole flow can be tried. */
const defaults = {
  enabled: true,
  brand: 'visa',
  issuerProgram: null,
  maxCardsPerHolder: 3,
  minLoadCents: 500,
  maxBalanceCents: 250_000,
  dailyLoadCents: 250_000,
  monthlyLoadCents: 1_000_000,
  creationFeeCents: 300,
  fundingFeeBps: 150,
  fundingFeeMinCents: 100,
  monthlyFeeCents: 0,
  unloadFeeCents: 0,
  declineLimit: 3,
  newHolderDailyLoadCents: 50_000,
  newHolderMaxBalanceCents: 50_000,
  holderDailyLoads: 5,
  blockedMccs: [...defaultBlockedMccs],
};

export type ResolvedProgram = Omit<CardProgram, 'id' | 'createdAt' | 'updatedAt'> & { id: string | null };

/**
 * Card programmes: what each market offers, by which issuer and at what price (US cents). Finance sets them; live needs
 * a saved, enabled programme for the issuer, while test mode falls back to `defaults` (enabled) with the sandbox issuer.
 */
@Injectable()
export class CardProgramsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async resolve(issuer: string, country: string, mode: LedgerMode): Promise<ResolvedProgram | null> {
    const saved = await this.prisma.cardProgram.findUnique({ where: { issuer_country_mode: { issuer, country, mode } } });
    if (saved) return saved;
    // Test mode needs no saved programme with a sandbox issuer: BitoCard's own, or Bitnob's sandbox.
    if (mode === 'test' && (issuer === 'sandbox' || issuer === 'bitnob_sandbox' || issuer === 'kora_sandbox')) return { id: null, issuer, country, mode, ...defaults };
    return null;
  }

  async list(mode?: LedgerMode) {
    const rows = await this.prisma.cardProgram.findMany({ where: mode ? { mode } : {}, orderBy: [{ mode: 'asc' }, { country: 'asc' }, { issuer: 'asc' }] });
    return { object: 'list' as const, data: rows.map(presentProgram), defaults: presentProgram({ id: null, issuer: 'sandbox', country: '--', mode: 'test', ...defaults }) };
  }

  async save(actor: string | null, issuer: string, country: string, mode: LedgerMode, input: CardProgramDto) {
    const market = await this.prisma.country.findUnique({ where: { code: country }, select: { code: true } });
    if (!market) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such market.', 'country');
    const before = await this.prisma.cardProgram.findUnique({ where: { issuer_country_mode: { issuer, country, mode } } });
    const data = {
      enabled: input.enabled,
      brand: input.brand,
      issuerProgram: input.issuer_program === undefined ? undefined : input.issuer_program || null,
      maxCardsPerHolder: input.max_cards_per_holder,
      minLoadCents: input.min_load_cents,
      maxBalanceCents: input.max_balance_cents,
      dailyLoadCents: input.daily_load_cents,
      monthlyLoadCents: input.monthly_load_cents,
      creationFeeCents: input.creation_fee_cents,
      fundingFeeBps: input.funding_fee_bps,
      fundingFeeMinCents: input.funding_fee_min_cents,
      monthlyFeeCents: input.monthly_fee_cents,
      unloadFeeCents: input.unload_fee_cents,
      declineLimit: input.decline_limit,
      newHolderDailyLoadCents: input.new_holder_daily_load_cents,
      newHolderMaxBalanceCents: input.new_holder_max_balance_cents,
      holderDailyLoads: input.holder_daily_loads,
      blockedMccs: input.blocked_mccs === undefined ? undefined : [...new Set(input.blocked_mccs)].sort(),
    };
    const saved = await this.prisma.cardProgram.upsert({
      where: { issuer_country_mode: { issuer, country, mode } },
      create: { issuer, country, mode, ...defaults, enabled: false, ...stripUndefined(data) },
      update: stripUndefined(data),
    });
    if (saved.minLoadCents > saved.maxBalanceCents || saved.dailyLoadCents > saved.monthlyLoadCents || saved.newHolderDailyLoadCents > saved.dailyLoadCents || saved.newHolderMaxBalanceCents > saved.maxBalanceCents) {
      await this.prisma.cardProgram.update({ where: { id: saved.id }, data: before ? stripId(before) : { enabled: false } });
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'The least load must be below the most a card holds, the daily limit below the monthly one, and new holders’ limits within everyone’s.');
    }
    await this.audit.record({ actorId: actor, action: 'card_program.changed', targetType: 'card_program', targetId: saved.id, before: before ? presentProgram(before) : null, after: presentProgram(saved) });
    return presentProgram(saved);
  }
}

const stripUndefined = <T extends Record<string, unknown>>(value: T) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
/** A saved programme's settings, to put back as they were. */
const stripId = (program: CardProgram) => {
  const rest: Partial<CardProgram> = { ...program };
  delete rest.id;
  delete rest.createdAt;
  delete rest.updatedAt;
  return rest;
};

export function presentProgram(program: ResolvedProgram) {
  return {
    object: 'card_program' as const,
    id: program.id,
    issuer: program.issuer,
    country: program.country,
    mode: program.mode,
    enabled: program.enabled,
    brand: program.brand,
    issuer_program: program.issuerProgram,
    currency: 'USD',
    max_cards_per_holder: program.maxCardsPerHolder,
    min_load: program.minLoadCents,
    max_balance: program.maxBalanceCents,
    daily_load: program.dailyLoadCents,
    monthly_load: program.monthlyLoadCents,
    fees: {
      creation: program.creationFeeCents,
      funding_bps: program.fundingFeeBps,
      funding_min: program.fundingFeeMinCents,
      monthly: program.monthlyFeeCents,
      unload: program.unloadFeeCents,
    },
    decline_limit: program.declineLimit,
    new_holders: { daily_load: program.newHolderDailyLoadCents, max_balance: program.newHolderMaxBalanceCents },
    holder_daily_loads: program.holderDailyLoads,
    blocked_mccs: program.blockedMccs,
  };
}

/** A programme as cardholders see it: its fees and limits, never the issuer or BitoCard's programme with it. */
export function presentPublicProgram(program: ResolvedProgram) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out of what cardholders see
  const { issuer: _issuer, issuer_program: _issuerProgram, id: _id, ...shown } = presentProgram(program);
  return shown;
}

const cents = () => [IsOptional(), IsInt(), Min(0), Max(10_000_000)];
const apply = (decorators: PropertyDecorator[]): PropertyDecorator => (target, key) => decorators.forEach(decorator => decorator(target, key));

export class CardProgramDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsIn(['visa', 'mastercard']) brand?: string;
  @IsOptional() @IsString() @Length(0, 60) issuer_program?: string;
  @IsOptional() @IsInt() @Min(1) @Max(10) max_cards_per_holder?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000_000) min_load_cents?: number;
  @apply(cents()) max_balance_cents?: number;
  @apply(cents()) daily_load_cents?: number;
  @apply(cents()) monthly_load_cents?: number;
  @apply(cents()) creation_fee_cents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2000) funding_fee_bps?: number;
  @apply(cents()) funding_fee_min_cents?: number;
  @apply(cents()) monthly_fee_cents?: number;
  @apply(cents()) unload_fee_cents?: number;
  @IsOptional() @IsInt() @Min(2) @Max(11) decline_limit?: number;
  @apply(cents()) new_holder_daily_load_cents?: number;
  @apply(cents()) new_holder_max_balance_cents?: number;
  @IsOptional() @IsInt() @Min(1) @Max(50) holder_daily_loads?: number;
  /** Four-digit merchant category codes the cards never pay. */
  @IsOptional() @IsArray() @ArrayMaxSize(60) @Matches(/^\d{4}$/, { each: true, message: 'blocked_mccs must be four-digit merchant category codes' }) blocked_mccs?: string[];
}

class ProgramListDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
}

/** Admin: card programmes per issuer, market and mode. Everyone with money roles reads; finance changes them, after step-up. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/cards/programs')
@ProductOnly('bitocard')
export class AdminCardProgramsController {
  constructor(private readonly programs: CardProgramsService) {}

  @AdminRoles('finance', 'operations', 'support')
  @Get()
  list(@Query() query: ProgramListDto) {
    return this.programs.list(query.mode);
  }

  @AdminRoles('finance')
  @StepUp()
  @Put(':issuer/:country/:mode')
  save(@CurrentCaller() caller: Caller, @Param('issuer') issuer: string, @Param('country') country: string, @Param('mode') mode: string, @Body() body: CardProgramDto) {
    if (!/^[a-z_]{2,30}$/.test(issuer)) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'Unknown issuer.', 'issuer');
    if (!/^[A-Z]{2}$/.test(country.toUpperCase())) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'Give a market’s two-letter code.', 'country');
    if (mode !== 'live' && mode !== 'test') throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'The mode is live or test.', 'mode');
    return this.programs.save(adminId(caller), issuer, country.toUpperCase(), mode, body);
  }
}

/** Markups above this are never allowed on card fees, whatever the market's cap (the Markup Protection Scheme's most). */
export const maxCardFeeMarkupBps = 10_000;

/**
 * A reseller's markup on card fees as it applies now: their setting held to their market's markup cap (and 100%).
 * BitoCard's own stores (house accounts) add none.
 */
export async function cardFeeMarkup(prisma: Pick<PrismaService, 'country'>, reseller: { house: boolean; country: string | null; cardFeeMarkupBps: number }) {
  if (reseller.house) return { markup_bps: 0, cap_bps: 0, effective_bps: 0 };
  const country = reseller.country ? await prisma.country.findUnique({ where: { code: reseller.country }, select: { markupCapPercent: true } }) : null;
  const cap = Math.min((country?.markupCapPercent ?? 100) * 100, maxCardFeeMarkupBps);
  return { markup_bps: reseller.cardFeeMarkupBps, cap_bps: cap, effective_bps: Math.min(reseller.cardFeeMarkupBps, cap) };
}

/** One of BitoCard's fees with a markup on it (rounded up, as charged). */
const markedUp = (fee: number, bps: number) => (fee > 0 && bps > 0 ? fee + Math.ceil((fee * bps) / 10_000) : fee);

/**
 * The programme as a reseller's store's customer sees it: every fee with the reseller's markup on it. The funding fee's
 * share is shown marked up too; the exact fee on each load is quoted (BitoCard's fee, then the markup on it).
 */
export function markedUpProgram(program: ResolvedProgram, bps: number): ResolvedProgram {
  if (bps <= 0) return program;
  return {
    ...program,
    creationFeeCents: markedUp(program.creationFeeCents, bps),
    fundingFeeBps: markedUp(program.fundingFeeBps, bps),
    fundingFeeMinCents: markedUp(program.fundingFeeMinCents, bps),
    monthlyFeeCents: markedUp(program.monthlyFeeCents, bps),
    unloadFeeCents: markedUp(program.unloadFeeCents, bps),
  };
}
