import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Module, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, Public, RealmOnly, StepUp } from '../auth/caller.js';
import { BankDepositsModule } from '../bank-deposits/bank-deposits.controller.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { adminId } from '../countries/countries.controller.js';
import { CurrentCustomer, type CustomerCaller, CustomerGuard } from '../customers/customer-session.js';
import { FxModule } from '../fx/fx.module.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { ProductOnly } from '../products/product.js';
import { channelOf } from './channel.js';
import { type PromotionKind, PromotionsService, referralCodePattern } from './promotions.service.js';


class OffersQueryDto {
  @IsOptional() @Matches(/^[A-Za-z]{2}$/, { message: 'country must be a 2-letter country code' })
  country?: string;
}

class VisitDto {
  @Matches(referralCodePattern, { message: 'code must be a referral code' })
  code: string;
}

class WelcomeDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  /** US cents, up to US$100. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) web?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) app?: number;
}

class TopUpDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  /** A share of each top-up, up to 50% (two decimal places). */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(50) percent?: number;
  /** The most one top-up earns, in US cents; null for no cap. */
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsInt() @Min(1) @Max(1_000_000) max_usd?: number | null;
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsDateString() starts_at?: string | null;
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsDateString() ends_at?: string | null;
}

class ReferralDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  /** US cents to the inviter, up to US$100. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) amount?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) daily_limit?: number;
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsInt() @Min(1) @Max(1_000_000) total_limit?: number | null;
}

class UpdatePromotionsDto {
  @IsOptional() @ValidateNested() @Type(() => WelcomeDto) welcome?: WelcomeDto;
  @IsOptional() @ValidateNested() @Type(() => TopUpDto) top_up?: TopUpDto;
  @IsOptional() @ValidateNested() @Type(() => ReferralDto) referral?: ReferralDto;
  /** Markets the promotions run in; empty for every market. */
  @IsOptional() @ArrayMaxSize(100) @IsString({ each: true }) @Matches(/^[A-Za-z]{2}$/, { each: true, message: 'countries must be 2-letter codes' })
  countries?: string[];
}

class GrantsQueryDto {
  @IsOptional() @IsIn(['welcome', 'top_up', 'referral']) kind?: PromotionKind;
  @IsOptional() @IsUUID() customer_id?: string;
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsUUID() starting_after?: string;
}

@ApiExcludeController()
/** What BitoCard's promotions offer now (bitocard.com and the app show it). Public and cached briefly. */
@Public()
@Controller('store/promotions')
@ProductOnly('bitocard')
export class PublicPromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  offers(@Query() query: OffersQueryDto) {
    return this.promotions.offers(query.country);
  }

  /** A referral link was opened: the store's server (`web`) or the app (`app`, from its `BitoCard-App`) says so. */
  @SkipIdempotency()
  @Post('referral-visits')
  @HttpCode(HttpStatus.NO_CONTENT)
  async visit(@Body() body: VisitDto, @Headers('bitocard-app') app?: string) {
    await this.promotions.visit(body.code, channelOf(app));
  }
}

@ApiExcludeController()
/** A bitocard.com customer's referrals: their link, what it earns and who joined. */
@Public()
@UseGuards(CustomerGuard)
@Controller('store/account/referrals')
@ProductOnly('bitocard')
export class CustomerReferralsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  referrals(@CurrentCustomer() caller: CustomerCaller) {
    return this.promotions.referrals(caller.customer);
  }
}

@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/promotions')
@ProductOnly('bitocard')
export class AdminPromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @AdminRoles('finance', 'operations', 'support')
  @Get()
  overview() {
    return this.promotions.adminOverview();
  }

  /** Money rules: finance or operations, after step-up. Audited. */
  @AdminRoles('finance', 'operations')
  @StepUp()
  @Put()
  update(@CurrentCaller() caller: Caller, @Body() body: UpdatePromotionsDto) {
    return this.promotions.update(adminId(caller), body);
  }

  @AdminRoles('finance', 'operations', 'support')
  @Get('grants')
  grants(@Query() query: GrantsQueryDto) {
    return this.promotions.adminGrants(query);
  }
}

@Module({
  imports: [CheckoutModule, PaymentsModule, BankDepositsModule, FxModule],
  controllers: [PublicPromotionsController, CustomerReferralsController, AdminPromotionsController],
  providers: [PromotionsService],
  exports: [PromotionsService],
})
export class PromotionsModule {}
