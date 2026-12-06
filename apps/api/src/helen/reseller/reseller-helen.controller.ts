import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Equals, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';
import { type Caller, CurrentCaller, resellerOf, SessionOnly } from '../../auth/caller.js';
import type { LedgerMode } from '../../generated/prisma/client.js';
import { Mode } from '../../ledger/mode.js';
import { ProductOnly } from '../../products/product.js';
import { ResellerHelenService, type HelenMember } from './reseller-helen.service.js';

/** What went wrong when SHQ offered Helen's help: short fields only, never a request or response body. */
class ErrorContextDto {
  @Equals('error')
  kind: 'error';

  @IsOptional() @IsString() @Length(1, 10)
  method?: string;

  @IsOptional() @IsString() @Length(1, 300)
  path?: string;

  @IsOptional() @IsInt() @Min(0) @Max(999)
  status?: number;

  @IsOptional() @IsString() @Length(1, 80)
  code?: string;

  @IsOptional() @IsString() @Length(1, 600)
  message?: string;

  @IsOptional() @IsString() @Length(1, 80)
  request_id?: string;

  @IsOptional() @IsString() @Length(1, 300)
  page?: string;
}

class AskDto {
  @IsString() @Length(1, 4000)
  message: string;

  @IsOptional() @IsUUID()
  thread_id?: string;

  @IsOptional() @ValidateNested() @Type(() => ErrorContextDto)
  context?: ErrorContextDto;
}

class AttentionQuery {
  @IsOptional() @IsISO8601()
  since?: string;
}

const memberOf = (caller: Caller, mode: LedgerMode): HelenMember => ({
  userId: caller.kind === 'session' ? caller.userId : '',
  resellerId: resellerOf(caller),
  role: caller.kind === 'session' ? (caller.role ?? 'support') : 'support',
  mode,
});

/**
 * Helen in SHQ: each team member's own conversations about their account, and what just went wrong for SHQ to offer
 * her help. Every team member may ask her; she reads only this account (wallet records only for roles that see the
 * wallet) and BitoCard's public documentation. Dashboard sessions only, never API keys.
 */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@Controller('helen')
export class ResellerHelenController {
  constructor(private readonly helen: ResellerHelenService) {}

  @Get()
  status(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode) {
    return this.helen.status(memberOf(caller, mode));
  }

  @Get('threads')
  threads(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode) {
    return this.helen.threads(memberOf(caller, mode));
  }

  @Get('threads/:id')
  thread(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.helen.thread(memberOf(caller, mode), id);
  }

  @Delete('threads/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteThread(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    await this.helen.deleteThread(memberOf(caller, mode), id);
  }

  /** Asks Helen, in a new conversation or `thread_id`'s, optionally about what just went wrong; answers with the conversation. */
  @Post('messages')
  @HttpCode(HttpStatus.OK)
  ask(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Body() body: AskDto) {
    return this.helen.ask(memberOf(caller, mode), body);
  }

  /** New problems on the account (in the dashboard's mode) since `since`, for SHQ to offer Helen's help. */
  @Get('attention')
  attention(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() query: AttentionQuery) {
    return this.helen.attention(memberOf(caller, mode), query.since);
  }
}
