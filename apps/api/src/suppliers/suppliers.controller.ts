import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp } from '../auth/caller.js';
import type { ConfirmMethod } from '../auth/confirm-methods.js';
import { adminId, ParseCategoryPipe } from '../countries/countries.controller.js';
import { productCategories } from '../countries/countries.service.js';
import type { GiftCardCategory, GiftCardRedemptionChannel, LedgerMode, ProductCategory, SupplierStatus } from '../generated/prisma/client.js';
import { giftCardCategories, giftCardRedemptionChannels } from '../catalogue/gift-card-taxonomy.js';
import { PageDto } from '../ledger/wallet.controller.js';
import { reportRange } from '../reports/range.js';
import { SupplierFundingService } from './supplier-funding.service.js';
import { SuppliersService } from './suppliers.service.js';
import { ProductOnly } from '../products/product.js';

const statuses = ['mvp_live', 'mvp_qualify', 'pilot', 'later', 'backup'] as const;
const nullable = (_dto: unknown, value: unknown) => value !== null;
const httpsUrl = /^https:\/\/\S+$/;

class UpdateSupplierDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsIn(statuses) status?: SupplierStatus;
  @IsOptional() @ValidateIf(nullable) @IsIn(['prepaid_wallet', 'per_order', 'credit_terms']) billing_model?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(/^[A-Za-z]{3}$/) funding_currency?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) min_first_deposit_minor?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) min_top_up_minor?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) fees?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) refunds?: string | null;
  @IsOptional() @IsBoolean() resale_approved?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsBoolean() requires_ip_allowlist?: boolean | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) notes?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(httpsUrl, { message: 'logo_url must be an https:// address' }) @Length(0, 1000) logo_url?: string | null;
  /** bitocard.com customers buying products routed here are asked for the identity check where the market requires it. */
  @IsOptional() @IsBoolean() customer_verification?: boolean;
}

class MarketDto {
  @IsBoolean() enabled: boolean;
}

const toBoolean = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

class ProductFilterFields {
  @IsOptional() @IsIn(productCategories) category?: ProductCategory;
  @IsOptional() @Matches(/^[A-Za-z]{2}$/) country?: string;
  @IsOptional() @IsIn(giftCardCategories) gift_category?: GiftCardCategory;
  @IsOptional() @IsIn(giftCardRedemptionChannels) redeemable?: GiftCardRedemptionChannel;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating_min?: number;
  @IsOptional() @IsString() @Length(1, 60) q?: string;
  /** Products with an offer from this supplier. */
  @IsOptional() @Matches(/^[a-z0-9_]{2,40}$/) supplier?: string;
  /** Listed on BitoCard's store, or not. */
  @IsOptional() @Transform(toBoolean) @IsBoolean() listed?: boolean;
  /** An enabled supplier offers it now, or none does. */
  @IsOptional() @Transform(toBoolean) @IsBoolean() supplied?: boolean;
}

class ProductFilterDto extends PageDto {
  @IsOptional() @IsIn(productCategories) category?: ProductCategory;
  @IsOptional() @Matches(/^[A-Za-z]{2}$/) country?: string;
  @IsOptional() @IsIn(giftCardCategories) gift_category?: GiftCardCategory;
  @IsOptional() @IsIn(giftCardRedemptionChannels) redeemable?: GiftCardRedemptionChannel;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating_min?: number;
  @IsOptional() @IsString() @Length(1, 60) q?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{2,40}$/) supplier?: string;
  @IsOptional() @Transform(toBoolean) @IsBoolean() listed?: boolean;
  @IsOptional() @Transform(toBoolean) @IsBoolean() supplied?: boolean;
}

class ListingDto {
  @IsBoolean() listed: boolean;
  /** These products (at most 500)… */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) product_ids?: string[];
  /** …or every product matching these filters. */
  @IsOptional() @ValidateNested() @Type(() => ProductFilterFields) filter?: ProductFilterFields;
}

class UpdateProductDto {
  @IsOptional() @IsBoolean() active?: boolean;
  /** Shown on BitoCard's own store. */
  @IsOptional() @IsBoolean() listed?: boolean;
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) description?: string | null;
  /** Shown instead of the supplier's logo; null goes back to it. */
  @IsOptional() @ValidateIf(nullable) @Matches(httpsUrl, { message: 'image_url must be an https:// address' }) @Length(0, 1000) image_url?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsIn(giftCardCategories) gift_card_primary_category?: GiftCardCategory | null;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(giftCardCategories, { each: true }) gift_card_categories?: GiftCardCategory[];
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(giftCardRedemptionChannels, { each: true }) gift_card_redemption_channels?: GiftCardRedemptionChannel[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(250) @Matches(/^[A-Za-z]{2}$/, { each: true }) gift_card_countries?: string[];
}

class UpdateOfferDto {
  @IsOptional() @IsInt() @Min(0) @Max(5000) discount_bps?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) priority?: number;
  @IsOptional() @IsBoolean() available?: boolean;
}

class FundingModeDto extends PageDto {
  @IsOptional() @IsIn(['test', 'live']) mode?: LedgerMode;
}

class FundingFilterDto extends FundingModeDto {
  @IsOptional() @Matches(/^[a-z0-9_]{2,40}$/) supplier_code?: string;
  @IsOptional() @IsIn(['awaiting_code', 'completed', 'cancelled']) status?: string;
}

class FloatTrackingDto {
  @IsIn(['test', 'live'])
  mode: LedgerMode;

  @IsDateString()
  from: string;

  @IsDateString()
  to: string;
}

class RequestFundingDto {
  @IsIn(['test', 'live'])
  mode: LedgerMode;

  @Matches(/^[a-z0-9_]{2,40}$/, { message: 'supplier_code must be a supplier code' })
  supplier_code: string;

  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value)) @Matches(/^[A-Z]{3}$/)
  currency?: string;

  /** Minor units of the funding currency. */
  @IsInt() @Min(1) @Max(1_000_000_000_00)
  amount: number;

  @IsString() @Length(5, 300)
  reason: string;
}

class ConfirmFundingDto {
  @Matches(/^\d{6}$/, { message: 'code must be the 6-digit code from your authenticator app or the email' })
  code: string;

  @IsOptional() @IsIn(['authenticator', 'email'])
  method?: ConfirmMethod;
}

/** Supplier registry, markets, catalogue sync and product mapping. Admin only; never in the public API description. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin')
@ProductOnly('bitocard')
export class AdminSuppliersController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly funding: SupplierFundingService,
  ) {}

  @AdminRoles('operations', 'finance')
  @Get('suppliers')
  list() {
    return this.suppliers.list();
  }

  // Static paths under `suppliers/` must be registered before `suppliers/:code`, or that route would catch them.
  /** Funded, drawn down (`cost_of_sales` over the period) and remaining, per supplier and currency. */
  @AdminRoles('finance', 'operations')
  @Get('suppliers/float')
  float(@Query() query: FloatTrackingDto) {
    return this.funding.floatTracking({ mode: query.mode, ...reportRange(query.from, query.to) });
  }

  @AdminRoles('finance', 'operations')
  @Get('suppliers/funding')
  listFunding(@Query() query: FundingFilterDto) {
    return this.funding.list(query);
  }

  @AdminRoles('finance', 'operations')
  @Get('suppliers/funding/:id')
  getFunding(@Param('id', ParseUUIDPipe) id: string) {
    return this.funding.get(id);
  }

  @AdminRoles('operations', 'finance')
  @Get('suppliers/:code')
  get(@Param('code') code: string) {
    return this.suppliers.get(code);
  }

  @AdminRoles('operations')
  @Patch('suppliers/:code')
  update(@CurrentCaller() caller: Caller, @Param('code') code: string, @Body() body: UpdateSupplierDto) {
    return this.suppliers.update(adminId(caller), code, body);
  }

  @AdminRoles('operations')
  @Put('suppliers/:code/markets/:country/:category')
  setMarket(
    @CurrentCaller() caller: Caller,
    @Param('code') code: string,
    @Param('country') country: string,
    @Param('category', new ParseCategoryPipe()) category: ProductCategory,
    @Body() body: MarketDto,
  ) {
    return this.suppliers.setMarket(adminId(caller), code, country.toUpperCase(), category, body.enabled);
  }

  @AdminRoles('operations')
  @Post('suppliers/:code/sync')
  @HttpCode(HttpStatus.OK)
  sync(@Param('code') code: string) {
    return this.suppliers.syncFromAdmin(code);
  }

  @AdminRoles('operations', 'finance', 'support')
  @Get('products/gift-card-countries')
  giftCardCountries() {
    return this.suppliers.giftCardCountries();
  }

  @AdminRoles('operations', 'finance', 'support')
  @Get('products/gift-card-facets')
  giftCardFacets() {
    return this.suppliers.giftCardFacets();
  }

  @AdminRoles('operations', 'finance', 'support')
  @Get('products')
  products(@Query() filter: ProductFilterDto) {
    return this.suppliers.products(filter);
  }

  @AdminRoles('operations')
  @Patch('products/:id')
  updateProduct(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateProductDto) {
    return this.suppliers.updateProduct(adminId(caller), id, body);
  }

  /** List or unlist products on BitoCard's store: by ID, or everything matching filters. Audited. */
  @AdminRoles('operations')
  @Post('products/listing')
  @HttpCode(HttpStatus.OK)
  setListing(@CurrentCaller() caller: Caller, @Body() body: ListingDto) {
    return this.suppliers.setListing(adminId(caller), body);
  }

  /** Agreed commission (discount), routing priority and availability of one supplier offer. */
  @AdminRoles('finance', 'operations')
  @StepUp()
  @Patch('supplier-products/:id')
  updateOffer(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateOfferDto) {
    return this.suppliers.updateOffer(adminId(caller), id, body);
  }

  /** Emails a code to the signed-in admin; nothing is recorded until it is confirmed. */
  @AdminRoles('finance')
  @Post('suppliers/funding')
  requestFunding(@CurrentCaller() caller: Caller, @Body() body: RequestFundingDto) {
    return this.funding.request(adminId(caller)!, { mode: body.mode, supplierCode: body.supplier_code, currency: body.currency, amount: body.amount, reason: body.reason });
  }

  @AdminRoles('finance')
  @Post('suppliers/funding/:id/confirm')
  @HttpCode(HttpStatus.OK)
  confirmFunding(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ConfirmFundingDto) {
    return this.funding.confirm(adminId(caller)!, id, body.code, body.method);
  }

  @AdminRoles('finance')
  @Post('suppliers/funding/:id/resend-code')
  @HttpCode(HttpStatus.OK)
  resendFundingCode(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.funding.resendCode(adminId(caller)!, id);
  }

  @AdminRoles('finance')
  @Post('suppliers/funding/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelFunding(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.funding.cancel(adminId(caller)!, id);
  }
}
