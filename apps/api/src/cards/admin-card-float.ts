import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp } from '../auth/caller.js';
import { AuditService } from '../audit/audit.service.js';
import { adminId } from '../countries/countries.controller.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { ProductOnly } from '../products/product.js';
import { CardMoneyService } from './card-money.js';

class FloatQueryDto {
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
}

class AddFloatDto {
  @IsIn(['live', 'test']) mode!: LedgerMode;
  @Matches(/^[a-z_]{2,30}$/, { message: 'issuer must be an issuer code' }) issuer!: string;
  /** US cents sent to the issuer. */
  @IsInt() @Min(1) @Max(100_000_000_00) amount!: number;
  @IsString() @Length(3, 300) reason!: string;
}

/**
 * Admin: BitoCard's float at each card issuer (money sent there, what is on cards, what is left) and the daily
 * reconciliations. Finance records money sent to an issuer after step-up; operations and finance can run the
 * reconciliation now.
 */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/cards')
@ProductOnly('bitocard')
export class AdminCardFloatController {
  constructor(
    private readonly money: CardMoneyService,
    private readonly audit: AuditService,
  ) {}

  @AdminRoles('finance', 'operations', 'support')
  @Get('float')
  float(@Query() query: FloatQueryDto) {
    return this.money.floatReport(query.mode ?? 'live');
  }

  @AdminRoles('finance')
  @StepUp()
  @Post('float')
  async addFloat(@CurrentCaller() caller: Caller, @Body() body: AddFloatDto) {
    const actor = adminId(caller);
    const added = await this.money.addFloat({ mode: body.mode, issuer: body.issuer, amount: BigInt(body.amount), reason: body.reason, actorId: actor });
    await this.audit.record({ actorId: actor, action: 'card.float_funded', targetType: 'card_float', targetId: added.id, before: null, after: { mode: body.mode, issuer: body.issuer, amount: body.amount, currency: 'USD', reason: body.reason } });
    return { object: 'card_float_funding' as const, ...added, mode: body.mode, issuer: body.issuer, amount: body.amount, currency: 'USD' };
  }

  @AdminRoles('finance', 'operations')
  @Post('reconcile')
  @HttpCode(HttpStatus.OK)
  reconcile() {
    return this.money.reconcile();
  }
}
