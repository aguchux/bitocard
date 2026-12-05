import { Body, Controller, Get, HttpStatus, Param, Patch, type PipeTransform, Post, Put } from '@nestjs/common';
import { ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, Public, RealmOnly, StepUp } from '../auth/caller.js';
import { ApiError } from '../common/errors/api-error.js';
import type { ProductCategory } from '../generated/prisma/client.js';
import { CountriesService, presentCountry, presentCountryAdmin, productCategories } from './countries.service.js';

const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

class CreateCountryDto {
  @Transform(upper)
  @Matches(/^[A-Z]{2}$/, { message: 'code must be a 2-letter country code' })
  code: string;

  @IsString()
  @Length(2, 80)
  name: string;

  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter currency code' })
  currency: string;

  @IsInt()
  @Min(0)
  min_withdrawal_minor: number;
}

class UpdateCountryDto {
  @IsOptional() @IsString() @Length(2, 80) name?: string;
  @IsOptional() @IsBoolean() reseller_signup?: boolean;
  @IsOptional() @IsBoolean() reserved_accounts?: boolean;
  @ValidateIf((_object, value) => value !== undefined) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2) @ArrayUnique() @IsIn(['paystack', 'flutterwave'], { each: true })
  dva_gateway_priority?: Array<'paystack' | 'flutterwave'>;
  @IsOptional() @IsIn(['bitocard', 'didit']) identity_provider?: 'bitocard' | 'didit';
  @ValidateIf((_object, value) => value !== null) @IsOptional() @IsIn(['termii', 'africas_talking']) sms_provider?: 'termii' | 'africas_talking' | null;
  /** The SMS providers for phone codes, first choice first; [] switches phone codes off here. */
  @IsOptional() @IsArray() @ArrayMaxSize(2) @ArrayUnique() @IsIn(['termii', 'africas_talking'], { each: true }) sms_providers?: Array<'termii' | 'africas_talking'>;
  @IsOptional() @IsInt() @Min(0) @Max(100) markup_cap_percent?: number;
  @IsOptional() @IsInt() @Min(0) @Max(90) payout_hold_days?: number;
  /** Spin and win: spins per customer per day in this market. */
  @IsOptional() @IsInt() @Min(1) @Max(10) spin_daily_limit?: number;
  /** Spin and win: the wheel's 10 slots, each a win in the market's currency (minor units, at least 1), or [] to clear them. */
  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(1, { each: true }) @Max(1_000_000_000, { each: true }) spin_slots?: number[];
  /** Spin and win: what each customer can win in all (minor units), or null to clear it. */
  @ValidateIf((_object, value) => value !== null) @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) spin_total_minor?: number | null;
  /** Customer Catcher public landing page and its signed-out allowance. */
  @IsOptional() @IsBoolean() public_spins_enabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(10) public_spin_limit?: number;
  @IsOptional() @IsInt() @Min(0) min_withdrawal_minor?: number;
  /** The market’s reseller WhatsApp group invite link, or null to remove it. */
  @ValidateIf((_object, value) => value !== null)
  @IsOptional()
  @Matches(/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/, { message: 'whatsapp_group_url must be a WhatsApp group invite link (https://chat.whatsapp.com/…)' })
  whatsapp_group_url?: string | null;
  /** Two-step sign-in: the methods resellers based here may choose (at least one). */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn(['authenticator', 'email', 'sms'], { each: true }) reseller_two_step_methods?: Array<'authenticator' | 'email' | 'sms'>;
}

class UpdateCategoryDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() customer_verification?: boolean;
  /** BitoCard collects tax on this category here; set only after tax advice. */
  @IsOptional() @IsBoolean() taxable?: boolean;
}

/** The signed-in admin, for the audit log. */
export function adminId(caller: Caller) {
  return caller.kind === 'session' ? caller.userId : null;
}

export class ParseCategoryPipe implements PipeTransform<string, ProductCategory> {
  transform(value: string) {
    if (!(productCategories as string[]).includes(value)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', `category must be one of: ${productCategories.join(', ')}`, 'category');
    }
    return value as ProductCategory;
  }
}

/** Markets open to resellers. Public, so sign-up forms and storefronts can show them. */
@ApiTags('Countries')
@Public()
@Controller('countries')
export class CountriesController {
  constructor(private readonly countries: CountriesService) {}

  @ApiOperation({ summary: 'List countries open to resellers', description: 'Each with its currency and the product categories sold there.' })
  @Get()
  async list() {
    return { object: 'list' as const, data: (await this.countries.list(true)).map(presentCountry) };
  }

  @ApiOperation({ summary: 'Retrieve a country' })
  @Get(':code')
  async get(@Param('code') code: string) {
    return presentCountry(await this.countries.get(code));
  }
}

/** Admin: manage markets. Every change is recorded in the audit log. */
@ApiExcludeController()
@RealmOnly('admin')
@AdminRoles('operations')
@Controller('admin/countries')
export class AdminCountriesController {
  constructor(private readonly countries: CountriesService) {}

  @Get()
  async list() {
    return { object: 'list' as const, data: (await this.countries.list(false)).map(presentCountryAdmin) };
  }

  @StepUp()
  @Post()
  async create(@CurrentCaller() caller: Caller, @Body() body: CreateCountryDto) {
    return presentCountryAdmin(await this.countries.create(adminId(caller), body));
  }

  @StepUp()
  @Patch(':code')
  async update(@CurrentCaller() caller: Caller, @Param('code') code: string, @Body() body: UpdateCountryDto) {
    return presentCountryAdmin(await this.countries.update(adminId(caller), code, body));
  }

  @StepUp()
  @Put(':code/categories/:category')
  async updateCategory(
    @CurrentCaller() caller: Caller,
    @Param('code') code: string,
    @Param('category', new ParseCategoryPipe()) category: ProductCategory,
    @Body() body: UpdateCategoryDto,
  ) {
    return presentCountryAdmin(await this.countries.updateCategory(adminId(caller), code, category, body));
  }
}
