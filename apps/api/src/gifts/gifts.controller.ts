import { Body, Controller, Get, Header, HttpCode, HttpStatus, Inject, Module, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Request } from 'express';
import { AdminRoles, type Caller, CurrentCaller, personOf, Public, RealmOnly, StepUp } from '../auth/caller.js';
import { NetworkDetectionService } from '../catalogue/network-detection.service.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { CatalogueModule } from '../catalogue/catalogue.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { CurrentCustomer, type CustomerCaller, customerFor, CustomerGuard } from '../customers/customer-session.js';
import { CustomersService } from '../customers/customers.service.js';
import { storeKey } from '../customers/store-key.js';
import { clientHeader, signedClientIp } from '../common/rate-limit/client-ip.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { TransactionPinGuard } from '../customers/transaction-pin.js';
import { ProductOnly } from '../products/product.js';
import { SettingsModule } from '../settings/settings.module.js';
import { giftTokenPattern, GiftsService } from './gifts.service.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const maxMinor = 100_000_000;

class CreateGiftDto {
  @IsIn(['airtime', 'data', 'gift_card']) kind: 'airtime' | 'data' | 'gift_card';
  @IsIn(['public', 'private']) visibility: 'public' | 'private';
  /** A one-network airtime gift, a data plan or a gift card: the product. */
  @IsOptional() @IsUUID() product_id?: string;
  /** Any network: the country the airtime is for. */
  @IsOptional() @Transform(upper) @Matches(/^[A-Z]{2}$/, { message: 'country must be a 2-letter code' }) country?: string;
  /** Face value, minor units (a gift card's in its own currency). A data plan with one value may leave it out. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(maxMinor) amount?: number;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 140) message?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) expires_in_days?: number;
  @IsOptional() @Transform(trim) @IsEmail() @Length(3, 254) recipient_email?: string;
  @IsOptional() preview?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) expected_amount?: number;
  @IsOptional() @IsString() @MaxLength(20) terms_version?: string;
}

class ClaimGiftDto {
  /** Airtime and data: the number to send it to. */
  @IsOptional() @IsString() @MinLength(6) @MaxLength(25) phone?: string;
  /** Gift cards: where the code is emailed (a private gift's claimer may leave it out for their account's). */
  @IsOptional() @Transform(trim) @IsEmail() @Length(3, 254) email?: string;
  /** Any-network gifts whose number's network could not be told: the network chosen. */
  @IsOptional() @Matches(/^[a-z0-9-]{2,30}$/, { message: 'network must be a network key' }) network?: string;
}

class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsUUID() starting_after?: string;
}

class AdminListDto extends PageDto {
  @IsOptional() @IsIn(['open', 'claiming', 'claimed', 'failed', 'expired', 'cancelled']) status?: string;
  @IsOptional() @IsString() @MaxLength(40) q?: string;
}

class ReasonDto {
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
}

class SettingsDto {
  @IsOptional() @IsInt() @Min(1) @Max(1000) max_open_per_sender?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000_00) max_gift?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000_00) max_locked?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(1000) max_per_day?: number;
  @IsOptional() @IsInt() @Min(1) @Max(365) default_expiry_days?: number;
  @IsOptional() @IsInt() @Min(1) @Max(365) max_expiry_days?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) claims_per_phone_day?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) claims_per_address_day?: number;
  /** Gift cards: locked on top of the price now, in basis points (0 to 50%). */
  @IsOptional() @IsInt() @Min(0) @Max(5000) price_cushion_bps?: number;
}

class AddFundsDto {
  @IsOptional() preview?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) expected_amount?: number;
}

const tokenParam = (token: string) => (giftTokenPattern.test(token) ? token : '');

/** Customers sending gifts from a store (bitocard.com or a reseller's), and claiming them by link. */
@ApiExcludeController()
@Public()
@Controller('store/gifts')
@ProductOnly('bitocard')
export class CustomerGiftsController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly gifts: GiftsService,
    private readonly customers: CustomersService,
  ) {}

  @UseGuards(CustomerGuard)
  @Get('options')
  options(@CurrentCustomer() caller: CustomerCaller) {
    return this.gifts.options(caller.customer);
  }

  /** What the link shows (anyone with it); to the person who claimed it, also the number it went to. */
  @Get('claim/:token')
  @Header('Cache-Control', 'no-store')
  async view(@Req() req: Request, @Param('token') token: string) {
    const session = await customerFor(this.customers, req);
    return this.gifts.view(tokenParam(token), session?.customer ?? null);
  }

  /** A private gift needs the claimer signed in; a public one is claimed by anyone with the link. */
  @Post('claim/:token')
  @HttpCode(HttpStatus.OK)
  async claim(@Req() req: Request, @Param('token') token: string, @Body() body: ClaimGiftDto) {
    const session = await customerFor(this.customers, req);
    const address = signedClientIp(req.get(clientHeader), this.config.STORE_SERVER_SECRET) ?? req.ip ?? null;
    return this.gifts.claim(session?.customer ?? null, tokenParam(token), body, { address, storeKey: storeKey(req) });
  }

  @UseGuards(CustomerGuard)
  @Get()
  list(@CurrentCustomer() caller: CustomerCaller, @Query() query: PageDto) {
    return this.gifts.list(caller.customer, query);
  }

  @UseGuards(CustomerGuard, TransactionPinGuard)
  @Post()
  create(@CurrentCustomer() caller: CustomerCaller, @Body() body: CreateGiftDto) {
    return this.gifts.create(caller.customer, body);
  }

  @UseGuards(CustomerGuard)
  @Get(':id')
  get(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.gifts.get(caller.customer, id);
  }

  @UseGuards(CustomerGuard)
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.gifts.cancel(caller.customer, id);
  }

  /** The price went past what the gift locked: how much more (`preview`), then adding exactly that. */
  @UseGuards(CustomerGuard, TransactionPinGuard)
  @Post(':id/add-funds')
  @HttpCode(HttpStatus.OK)
  addFunds(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Body() body: AddFundsDto) {
    return this.gifts.addFunds(caller.customer, id, body);
  }
}

/** Admins: every gift (never its link), cancelling one with its money back, and each market's limits. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/gifts')
@ProductOnly('bitocard')
export class AdminGiftsController {
  constructor(private readonly gifts: GiftsService) {}

  @Get()
  @AdminRoles('operations', 'finance', 'support')
  list(@Query() query: AdminListDto) {
    return this.gifts.adminList(query);
  }

  @Get('settings/:country')
  @AdminRoles('operations', 'finance', 'support')
  settings(@Param('country') country: string) {
    return this.gifts.adminSettings(country);
  }

  @Put('settings/:country')
  @AdminRoles('finance')
  @StepUp()
  updateSettings(@CurrentCaller() caller: Caller, @Param('country') country: string, @Body() body: SettingsDto) {
    return this.gifts.updateSettings(personOf(caller), country, body);
  }

  @Get(':id')
  @AdminRoles('operations', 'finance', 'support')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.gifts.adminGet(id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  cancel(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.gifts.adminCancel(personOf(caller), id, body.reason);
  }
}

@Module({
  imports: [CheckoutModule, CatalogueModule, IdentityModule, SettingsModule],
  controllers: [CustomerGiftsController, AdminGiftsController],
  providers: [GiftsService, NetworkDetectionService],
  exports: [GiftsService],
})
export class GiftsModule {}
