import { Body, Controller, Get, Header, HttpCode, HttpStatus, Inject, Module, Param, ParseUUIDPipe, Post, Put, Query, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Request } from 'express';
import { AdminRoles, type Caller, CurrentCaller, personOf, Public, RealmOnly, resellerOf, Roles, Scopes, StepUp, storeScopeOf } from '../auth/caller.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { Mode } from '../ledger/mode.js';
import { modeHeader } from '../ledger/wallet.controller.js';
import { OrdersModule } from '../orders/orders.module.js';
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
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { MediaStorage } from '../media/storage.js';
import { type BackgroundUpload, GiftBackgroundsService, giftBackgroundMaxBytes } from './backgrounds.js';
import { giftTokenPattern, GiftsService } from './gifts.service.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const maxMinor = 100_000_000;

class BackgroundUploadDto {
  @IsIn(['image/jpeg', 'image/png'])
  content_type: 'image/jpeg' | 'image/png';

  @IsInt() @Min(1) @Max(giftBackgroundMaxBytes)
  size: number;
}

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
  /** Who the gift is from, in place of the sender's own name: a name or a brand (2 to 40 characters). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) from_name?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) expires_in_days?: number;
  @IsOptional() @Transform(trim) @IsEmail() @Length(3, 254) recipient_email?: string;
  @IsOptional() preview?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) expected_amount?: number;
  @IsOptional() @IsString() @MaxLength(20) terms_version?: string;
  /** A giveaway: how many people may claim it (2 up to the market's limit; each number, email and account once). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) claims?: number;
  /** A banner the sender uploaded (`POST /v1/store/gifts/backgrounds`), drawn behind the gift's card. */
  @IsOptional() @IsUUID() background_id?: string;
}

class ClaimGiftDto {
  /** Airtime and data: the number to send it to. */
  @IsOptional() @IsString() @MinLength(6) @MaxLength(25) phone?: string;
  /** Gift cards: where the code is emailed (a private gift's claimer may leave it out for their account's). */
  @IsOptional() @Transform(trim) @IsEmail() @Length(3, 254) email?: string;
  /** Any-network gifts whose number's network could not be told: the network chosen. */
  @IsOptional() @Matches(/^[a-z0-9-]{2,30}$/, { message: 'network must be a network key' }) network?: string;
  /** A gift card giveaway: the code texted to the claimer's number (`phone`), which claims it once. */
  @IsOptional() @IsString() @MaxLength(10) code?: string;
}

class ClaimCodeDto {
  /** The claimer's mobile number, from the giveaway's market. */
  @IsString() @MinLength(6) @MaxLength(25) phone!: string;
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
  /** Giveaways: the most claims one may allow. */
  @IsOptional() @IsInt() @Min(2) @Max(10_000) max_giveaway_claims?: number;
}

class ResellerCreateGiftDto {
  @ApiProperty({ enum: ['airtime', 'data', 'gift_card'], description: 'What to give.' })
  @IsIn(['airtime', 'data', 'gift_card'])
  kind: 'airtime' | 'data' | 'gift_card';

  @ApiPropertyOptional({ enum: ['public'], description: 'Gifts made through the API are public: whoever has the link claims them, with no account.' })
  @IsOptional() @IsIn(['public'])
  visibility?: 'public';

  @ApiProperty({ description: 'Your own reference for the customer giving it (the market’s gift limits apply to each).', minLength: 1, maxLength: 100, example: 'cust_8842' })
  @Transform(trim) @IsString() @Length(1, 100)
  customer_reference: string;

  @ApiProperty({ description: 'Who it is from, as the claimer sees it (shortened to a first name and initial).', minLength: 1, maxLength: 80, example: 'Chidi Okafor' })
  @Transform(trim) @IsString() @Length(1, 80)
  sender_name: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The product: a one-network airtime top-up, a data plan or a gift card. Leave it out for airtime on any network (then send `country`).' })
  @IsOptional() @IsUUID()
  product_id?: string;

  @ApiPropertyOptional({ description: 'Airtime on any network: the country it is for (the claimer’s number decides the network).', example: 'NG' })
  @IsOptional() @Transform(upper) @Matches(/^[A-Z]{2}$/, { message: 'country must be a 2-letter code' })
  country?: string;

  @ApiPropertyOptional({ description: 'The value, in minor units of the product’s face currency (a gift card’s own). A data plan with one value may leave it out.', minimum: 1, example: 200000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(maxMinor)
  amount?: number;

  @ApiPropertyOptional({ description: 'A message shown with the gift (no links, phone numbers or codes).', maxLength: 140 })
  @IsOptional() @Transform(trim) @IsString() @Length(1, 140)
  message?: string;

  @ApiPropertyOptional({ description: 'Days it can be claimed in (default and longest set per market: 30 and 90).', minimum: 1, maximum: 365 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365)
  expires_in_days?: number;

  @ApiPropertyOptional({ description: 'Only say what would be held from your wallet; nothing is made.' })
  @IsOptional() @IsBoolean()
  preview?: boolean;

  @ApiPropertyOptional({ description: 'The amount a preview gave: refused with `price_changed` if it moved.' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  expected_amount?: number;

  @ApiPropertyOptional({ enum: ['completed', 'failed', 'pending'], description: 'Sandbox only: the outcome a claim’s order simulates (default completed).' })
  @IsOptional() @IsIn(['completed', 'failed', 'pending'])
  simulate?: 'completed' | 'failed' | 'pending';
}

class ResellerGiftFilterDto {
  @ApiPropertyOptional({ enum: ['open', 'claiming', 'claimed', 'failed', 'expired', 'cancelled'] })
  @IsOptional() @IsIn(['open', 'claiming', 'claimed', 'failed', 'expired', 'cancelled'])
  status?: string;

  @ApiPropertyOptional({ enum: ['api', 'store'], description: '`api`: yours; `store`: your store customers’.' })
  @IsOptional() @IsIn(['api', 'store'])
  source?: string;

  @ApiPropertyOptional({ description: 'Only this customer’s gifts.' })
  @IsOptional() @IsString() @Length(1, 100)
  customer_reference?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @ApiPropertyOptional({ format: 'uuid', description: 'A gift ID from the previous page: the next page starts after it.' })
  @IsOptional() @IsUUID()
  starting_after?: string;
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
    private readonly backgrounds: GiftBackgroundsService,
  ) {}

  /** A banner for a gift's card (JPEG or PNG, at most 1 MB and 1600 pixels on its longest side, at least 315 × 315, best a 630 × 630 square; its metadata removed). */
  @UseGuards(CustomerGuard)
  @Post('backgrounds')
  @SkipIdempotency()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: giftBackgroundMaxBytes + 1, files: 1, fields: 1 } }))
  background(@CurrentCustomer() caller: CustomerCaller, @UploadedFile() file?: BackgroundUpload) {
    return this.backgrounds.upload(caller.customer, file);
  }

  /** A signed upload link for a banner (the app): PUT the file to `upload.url` with `upload.headers`, then complete it. */
  @UseGuards(CustomerGuard)
  @Post('backgrounds/uploads')
  @SkipIdempotency()
  startBackgroundUpload(@CurrentCustomer() caller: CustomerCaller, @Body() body: BackgroundUploadDto) {
    return this.backgrounds.startUpload(caller.customer, body);
  }

  /** The signed upload arrived: checked as a sent file would be, stored, and returned as the banner. */
  @UseGuards(CustomerGuard)
  @Post('backgrounds/uploads/:id/complete')
  @SkipIdempotency()
  completeBackgroundUpload(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.backgrounds.completeUpload(caller.customer, id);
  }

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

  /** A gift card giveaway: texts a code to the claimer's number, which they send with their claim (each number once). */
  @Post('claim/:token/code')
  @HttpCode(HttpStatus.OK)
  async claimCode(@Req() req: Request, @Param('token') token: string, @Body() body: ClaimCodeDto) {
    const session = await customerFor(this.customers, req);
    const address = signedClientIp(req.get(clientHeader), this.config.STORE_SERVER_SECRET) ?? req.ip ?? null;
    return this.gifts.sendClaimCode(session?.customer ?? null, tokenParam(token), body, { address, storeKey: storeKey(req) });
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

/**
 * Resellers: gifts their own systems make for their customers (paid from the wallet), and every gift sold through them
 * (their store customers' without the link). API keys with `gifts:read` and `gifts:write`, and SHQ.
 */
@ApiTags('Gifts')
@ApiBearerAuth()
@modeHeader
@Controller('gifts')
@ProductOnly('bitocard')
export class ResellerGiftsController {
  constructor(private readonly gifts: GiftsService) {}

  @ApiOperation({
    summary: 'Make a gift',
    description:
      'A gift of airtime, data or a gift card your customer gives someone, by its link (`url`): whoever has the link claims it, with no account, by typing their number (airtime and data) or email address (gift cards). What its order will cost you (wholesale and tax, plus the market’s cushion for gift cards) is held from your wallet until it is claimed or ends; the claim is then an ordinary order on your account. Send `preview: true` first to see what will be held, then the same request with `expected_amount`. The link is on your published store (`url`), or on bitocard.com under your store’s name until it is published. Treat it like a code: it is the gift’s value.',
  })
  @Roles('admin', 'developer')
  @Scopes('gifts:write')
  @Post()
  create(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Body() body: ResellerCreateGiftDto) {
    return this.gifts.resellerCreate(resellerOf(caller), mode, { ...body, visibility: 'public' }, storeScopeOf(caller));
  }

  @ApiOperation({ summary: 'List gifts', description: 'Newest first: your own gifts (`source: api`) and those your store customers sent (`source: store`, without the link).' })
  @Scopes('gifts:read')
  @Get()
  list(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() filter: ResellerGiftFilterDto) {
    return this.gifts.resellerList(resellerOf(caller), mode, filter, storeScopeOf(caller));
  }

  @ApiOperation({ summary: 'Get a gift', description: 'With its link (`url`) for your own gifts, and once claimed, who claimed it and its order.' })
  @Scopes('gifts:read')
  @Get(':id')
  get(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.gifts.resellerGet(resellerOf(caller), mode, id, storeScopeOf(caller));
  }

  @ApiOperation({ summary: 'Cancel a gift', description: 'One of your own gifts, while nobody has claimed it: its hold goes back to your wallet and its link stops working.' })
  @Roles('admin', 'developer')
  @Scopes('gifts:write')
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.gifts.resellerCancel(resellerOf(caller), mode, id, storeScopeOf(caller));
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
  imports: [CheckoutModule, CatalogueModule, IdentityModule, OrdersModule, SettingsModule],
  controllers: [CustomerGiftsController, ResellerGiftsController, AdminGiftsController],
  providers: [GiftsService, GiftBackgroundsService, MediaStorage, NetworkDetectionService],
  exports: [GiftsService],
})
export class GiftsModule {}
