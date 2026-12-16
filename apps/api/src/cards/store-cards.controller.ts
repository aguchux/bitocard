import { ResellerCardsController, ResellerCardsService } from './reseller-cards.js';
import { BusinessCardsController, BusinessCardsService } from './business-cards.js';
import { createHash } from 'node:crypto';
import { Body, Controller, Get, HttpCode, HttpStatus, Module, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import type { Request } from 'express';
import { Public } from '../auth/caller.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { CurrentCustomer, type CustomerCaller, CustomerGuard } from '../customers/customer-session.js';
import { TransactionPinGuard } from '../customers/transaction-pin.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductOnly } from '../products/product.js';
import { FxModule } from '../fx/fx.module.js';
import { PayoutsModule } from '../payouts/payouts.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { AdminCardFloatController } from './admin-card-float.js';
import { AdminCardIssuerKeyController, CardIssuerKeyService } from './card-issuer-key.js';
import { CardMoneyService } from './card-money.js';
import { AdminCardsController, AdminCardsService } from './admin-cards.js';
import { AdminCardProgramsController, CardProgramsService } from './card-programs.js';
import { AdminCardDisputesController, CardDisputesService, cardDisputeReasons } from './card-disputes.js';
import { CardRiskService } from './card-risk.js';
import { CardsService } from './cards.service.js';
import { DisputesModule } from '../disputes/disputes.module.js';

class EnrolDto {
  @IsBoolean() consent!: boolean;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date_of_birth must be YYYY-MM-DD' }) date_of_birth?: string;
  @IsIn(['bvn', 'nin', 'passport', 'national_id', 'drivers_licence', 'voters_card']) id_type!: 'bvn' | 'nin' | 'passport' | 'national_id' | 'drivers_licence' | 'voters_card';
  @Matches(/^[A-Za-z0-9-]{5,30}$/, { message: 'id_number must be the ID number: letters, digits and hyphens' }) id_number!: string;
  @IsString() @Length(3, 120) address_line1!: string;
  @IsString() @Length(2, 60) city!: string;
  @IsOptional() @IsString() @Length(2, 60) state?: string;
  @IsOptional() @IsString() @Length(2, 12) postal_code?: string;
  @IsOptional() @IsString() @Length(2, 50) occupation?: string;
  @IsOptional() @IsIn(['employed', 'self_employed', 'unemployed', 'retired', 'student']) employment_status?: 'employed' | 'self_employed' | 'unemployed' | 'retired' | 'student';
  @IsOptional() @IsString() @Length(2, 100) account_purpose?: string;
  @IsOptional() @Matches(/^\d{1,12}$/, { message: 'annual_income must be a whole number' }) annual_income?: string;
  @IsOptional() @Matches(/^\d{1,12}$/, { message: 'expected_monthly_volume must be a whole number' }) expected_monthly_volume?: string;
}

class CreateCardDto {
  @IsOptional() @IsString() @Length(1, 30) label?: string;
  /** The wallet the creation fee is paid from (default US dollars). */
  @IsOptional() @Matches(/^[A-Za-z]{3}$/) currency?: string;
  @IsOptional() @IsBoolean() preview?: boolean;
  /** The wallet amount shown for the fee: more is refused (rate_changed). */
  @IsOptional() @IsInt() @Min(0) expected_amount?: number;
}

class MoveMoneyDto {
  /** US cents onto (load) or off (unload) the card. */
  @IsInt() @Min(1) @Max(100_000_000) amount!: number;
  /** The wallet paying (load) or receiving (unload); default US dollars. */
  @IsOptional() @Matches(/^[A-Za-z]{3}$/) currency?: string;
  @IsOptional() @IsBoolean() preview?: boolean;
  /** What the quote showed for the wallet: a load costing more, or an unload giving less, is refused (rate_changed). */
  @IsOptional() @IsInt() @Min(0) expected_amount?: number;
}

class SimulateCardDto {
  @IsIn(['authorisation', 'settlement', 'purchase', 'reversal', 'refund', 'decline', 'fee', 'issuer_terminated'])
  kind!: 'authorisation' | 'settlement' | 'purchase' | 'reversal' | 'refund' | 'decline' | 'fee' | 'issuer_terminated';
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) amount?: number;
  @IsOptional() @IsUUID() authorisation_id?: string;
  @IsOptional() @IsString() @Length(1, 60) merchant?: string;
  /** The merchant category code (default 5734, software); a programme's blocked ones are declined. */
  @IsOptional() @Matches(/^\d{4}$/) mcc?: string;
}

class DisputeCardPaymentDto {
  @IsIn(cardDisputeReasons) reason!: (typeof cardDisputeReasons)[number];
  /** What happened, in the holder's words. */
  @IsString() @Length(10, 2000) message!: string;
}

class RenameCardDto {
  @IsOptional() @IsString() @Length(0, 30) label?: string | null;
}

class ArchiveCardDto {
  @IsBoolean() archived!: boolean;
}

class CardListDto {
  @IsOptional() @IsIn(['true', 'false']) archived?: string;
}

/**
 * Store customers' virtual cards (bitocard.com, the app and resellers' hosted stores), at `/v1/store/cards`. Making a
 * card, closing it and showing its details need the customer's transaction PIN. Left out of the public OpenAPI
 * document: resellers' own systems will use `/v1/cards` (phase 7).
 */
@ApiExcludeController()
@Public()
@UseGuards(CustomerGuard)
@Controller('store/cards')
@ProductOnly('bitocard')
export class StoreCardsController {
  constructor(
    private readonly cards: CardsService,
    private readonly cardDisputes: CardDisputesService,
  ) {}

  /** The holder disputes a payment on the card ("I don't recognise this" also freezes the card). */
  @Post(':id/transactions/:transaction/dispute')
  async dispute(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Param('transaction', ParseUUIDPipe) transaction: string, @Body() body: DisputeCardPaymentDto) {
    return this.cardDisputes.open(await this.cards.context(caller.customer), id, transaction, body);
  }

  @Get()
  async summary(@CurrentCustomer() caller: CustomerCaller, @Query() query: CardListDto) {
    return this.cards.summary(await this.cards.context(caller.customer), { archived: query.archived === 'true' });
  }

  /** The cardholder's details for the issuer (passed on, never kept). */
  @Post('cardholder')
  @HttpCode(HttpStatus.OK)
  async enrol(@CurrentCustomer() caller: CustomerCaller, @Body() body: EnrolDto) {
    return this.cards.enrol(await this.cards.context(caller.customer), body);
  }

  @Post()
  @UseGuards(TransactionPinGuard)
  async create(@CurrentCustomer() caller: CustomerCaller, @Body() body: CreateCardDto) {
    return this.cards.create(await this.cards.context(caller.customer), body);
  }

  @Get(':id')
  async get(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.get(await this.cards.context(caller.customer), id);
  }

  @Patch(':id')
  async rename(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Body() body: RenameCardDto) {
    return this.cards.rename(await this.cards.context(caller.customer), id, body.label ?? null);
  }

  @Post(':id/freeze')
  @HttpCode(HttpStatus.OK)
  async freeze(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.freeze(await this.cards.context(caller.customer), id);
  }

  @Post(':id/unfreeze')
  @HttpCode(HttpStatus.OK)
  async unfreeze(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.unfreeze(await this.cards.context(caller.customer), id);
  }

  @Post(':id/terminate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TransactionPinGuard)
  async terminate(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.terminate(await this.cards.context(caller.customer), id);
  }

  /** Loads the card from a wallet (withdrawable money only); `preview` quotes it without the PIN. */
  @Post(':id/fund')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TransactionPinGuard)
  async fund(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Body() body: MoveMoneyDto) {
    return this.cards.fund(await this.cards.context(caller.customer), id, body);
  }

  /** Moves money off the card into a wallet; `preview` quotes it without the PIN. */
  @Post(':id/unload')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TransactionPinGuard)
  async unload(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Body() body: MoveMoneyDto) {
    return this.cards.unload(await this.cards.context(caller.customer), id, body);
  }

  @Get(':id/activity')
  async activity(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.activity(await this.cards.context(caller.customer), id);
  }

  /** Test mode only: spending on the card as the issuer would report it. */
  @Post(':id/simulate')
  @HttpCode(HttpStatus.OK)
  async simulate(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Body() body: SimulateCardDto) {
    return this.cards.simulate(await this.cards.context(caller.customer), id, body);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  async archive(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ArchiveCardDto) {
    return this.cards.archive(await this.cards.context(caller.customer), id, body.archived);
  }

  /** Card details for the holder's own device; never stored for replay (no idempotency record). */
  @Post(':id/reveal')
  @HttpCode(HttpStatus.OK)
  @SkipIdempotency()
  @UseGuards(TransactionPinGuard)
  async reveal(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    const ip = req.ip ? createHash('sha256').update(req.ip).digest('hex').slice(0, 32) : null;
    const channel = req.get('bitocard-app') ? 'app' : 'web';
    return this.cards.reveal(await this.cards.context(caller.customer), id, { ipHash: ip, channel });
  }
}

/** Cardholders and cards for store customers, and the card programmes admins set. */
@Module({
  imports: [CheckoutModule, DisputesModule, FxModule, IdentityModule, PayoutsModule, SettingsModule],
  // AdminCardsController last: its `:id` routes come after the named ones (`float`, `programs`, `reconcile`, `issuer-key`, `disputes`).
  controllers: [StoreCardsController, ResellerCardsController, AdminCardProgramsController, AdminCardFloatController, AdminCardIssuerKeyController, AdminCardDisputesController, AdminCardsController, BusinessCardsController],
  providers: [CardsService, CardProgramsService, CardMoneyService, CardIssuerKeyService, AdminCardsService, CardDisputesService, CardRiskService, ResellerCardsService, BusinessCardsService],
  exports: [CardsService, CardProgramsService, CardMoneyService, CardDisputesService, CardRiskService],
})
export class CardLifecycleModule {}
