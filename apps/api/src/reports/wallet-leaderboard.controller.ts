import { Controller, Get, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { AdminRoles, RealmOnly } from '../auth/caller.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { ProductOnly } from '../products/product.js';
import { type HolderType, WalletLeaderboardService } from './wallet-leaderboard.service.js';

class LeaderboardDto {
  @IsOptional() @IsIn(['test', 'live'])
  mode?: LedgerMode;

  @IsOptional() @IsIn(['all', 'customer', 'reseller'])
  holder?: HolderType | 'all';

  @IsOptional() @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional() @IsString() @MaxLength(100)
  q?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000)
  offset?: number;
}

/** Every customer's and reseller's wallets ranked by what they hold, per currency. Admin only. */
@ApiExcludeController()
@ProductOnly('bitocard')
@RealmOnly('admin')
@AdminRoles('finance', 'operations')
@Controller('admin/reports/wallets')
export class WalletLeaderboardController {
  constructor(private readonly leaderboard: WalletLeaderboardService) {}

  @Get()
  get(@Query() query: LeaderboardDto) {
    return this.leaderboard.leaderboard({
      mode: query.mode ?? 'live',
      holder: query.holder === 'all' ? undefined : query.holder,
      currency: query.currency,
      q: query.q,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
    });
  }
}
