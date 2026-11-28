import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, Public, RealmOnly, StepUp } from '../auth/caller.js';
import { adminId } from '../countries/countries.controller.js';
import { CurrentCustomer, type CustomerCaller, CustomerGuard } from '../customers/customer-session.js';
import { TransactionPinGuard } from '../customers/transaction-pin.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { SpinsService } from './spins.service.js';
import { StoreKey } from '../customers/store-key.js';
import { ProductOnly } from '../products/product.js';

const publicClaimHeader = 'bitocard-spin-claim';

class PublicSpinMarketDto {
  @IsOptional() @Matches(/^[A-Za-z]{2}$/, { message: 'country must be a 2-letter country code' })
  country?: string;
}

class PublicSpinClaimDto {
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a currency code' })
  currency: string;
}

class AdminSpinsQueryDto {
  @IsOptional() @IsIn(['live', 'test'])
  mode?: LedgerMode;

  @IsOptional() @IsUUID()
  customer_id?: string;
}

class AdminAllowancesQueryDto extends AdminSpinsQueryDto {
  /** true: those who have won their $1; false: those still spinning. */
  @IsOptional() @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value)) @IsBoolean()
  finished?: boolean;
}

class SpinResetDto {
  @IsString() @Length(3, 500)
  reason: string;
}

class SpinResetAllDto extends SpinResetDto {
  @IsIn(['live', 'test'])
  mode: LedgerMode;
}

class SpinExchangeDto {
  /** The wallet to credit: US dollars or the customer's country's currency (default). */
  @IsOptional() @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a currency code' })
  currency?: string;

  @IsOptional() @IsBoolean()
  preview?: boolean;

  /** The amount the preview showed (minor units): a lower amount is refused (`rate_changed`). */
  @IsOptional() @IsInt() @Min(1)
  expected_amount?: number;
}

/** Spin and win for store customers (sessions only; hosted stores, so left out of the public OpenAPI document). */
@ApiExcludeController()
@Public()
@UseGuards(CustomerGuard)
@Controller('store/spins')
@ProductOnly('bitocard')
export class CustomerSpinsController {
  constructor(private readonly spins: SpinsService) {}

  @Get()
  status(@CurrentCustomer() caller: CustomerCaller) {
    return this.spins.status(caller.customer);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  spin(@CurrentCustomer() caller: CustomerCaller) {
    return this.spins.spin(caller.customer);
  }

  /** Exchanges the customer's spin rewards into their store wallet (`preview: true` only quotes). */
  @Post('exchange')
  @UseGuards(TransactionPinGuard)
  @HttpCode(HttpStatus.OK)
  exchange(@CurrentCustomer() caller: CustomerCaller, @Body() body: SpinExchangeDto) {
    return this.spins.exchange(caller.customer, body);
  }

  /** A visitor's saved Customer Catcher win, checked on first login. */
  @Get('public-claim')
  publicClaimStatus(@CurrentCustomer() caller: CustomerCaller, @Headers(publicClaimHeader) token?: string) {
    return this.spins.publicClaimStatus(caller.customer, token);
  }

  @Post('public-claim')
  @HttpCode(HttpStatus.OK)
  claimPublic(@CurrentCustomer() caller: CustomerCaller, @Headers(publicClaimHeader) token: string | undefined, @Body() body: PublicSpinClaimDto) {
    return this.spins.claimPublic(caller.customer, token, body.currency);
  }
}

/** Customer Catcher: BitoCard's public wheel for signed-out visitors on root and country stores. */
@ApiExcludeController()
@Public()
@Controller('store/spins/public')
@ProductOnly('bitocard')
export class PublicSpinsController {
  constructor(private readonly spins: SpinsService) {}

  @Get()
  status(@StoreKey() store: string | null, @Query() query: PublicSpinMarketDto, @Headers(publicClaimHeader) token?: string) {
    return this.spins.publicStatus(store, query.country, token);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  spin(@StoreKey() store: string | null, @Body() body: PublicSpinMarketDto, @Headers(publicClaimHeader) token?: string) {
    return this.spins.publicSpin(store, body.country, token);
  }
}

/** Admin: every Spin and win, with what it won in all (BitoCard's promotion spend). */
@ApiExcludeController()
@RealmOnly('admin')
@AdminRoles('operations', 'finance', 'support')
@Controller('admin/spins')
@ProductOnly('bitocard')
export class AdminSpinsController {
  constructor(private readonly spins: SpinsService) {}

  @Get()
  list(@Query() query: AdminSpinsQueryDto) {
    return this.spins.adminList(query);
  }

  /** Customers' Spin and win: who is still spinning and who has won their $1. */
  @Get('allowances')
  allowances(@Query() query: AdminAllowancesQueryDto) {
    return this.spins.adminAllowances(query);
  }

  /** Opens a customer's spins again once they have won their $1: they can win another $1. */
  @StepUp()
  @AdminRoles('operations')
  @Post('allowances/:id/reset')
  @HttpCode(HttpStatus.OK)
  reset(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: SpinResetDto) {
    return this.spins.adminReset(adminId(caller), id, body.reason);
  }

  /** Opens the spins again of everyone in a mode who has won their $1. */
  @StepUp()
  @AdminRoles('operations')
  @Post('reset-finished')
  @HttpCode(HttpStatus.OK)
  resetFinished(@CurrentCaller() caller: Caller, @Body() body: SpinResetAllDto) {
    return this.spins.adminResetFinished(adminId(caller), body.mode, body.reason);
  }
}
