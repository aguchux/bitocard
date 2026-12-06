import { Body, Controller, Get, HttpCode, HttpStatus, Module, Param, Post, Put } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsDefined, IsInt, IsObject, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, resellerOf, SessionOnly } from '../auth/caller.js';
import { adminId } from '../countries/countries.controller.js';
import { ProductOnly } from '../products/product.js';
import { GuidesService } from './guides.service.js';

class DraftDto {
  /** The whole guide: title, intro and steps (checked against the guide schema). */
  @IsDefined() @IsObject()
  content: Record<string, unknown>;

  @IsOptional() @IsString() @Length(0, 1000)
  note?: string | null;
}

class PublishDto {
  @IsOptional() @IsString() @Length(0, 1000)
  note?: string | null;
}

class RestoreDto {
  /** A published version, or 0 for BitoCard's default guide. */
  @IsInt() @Min(0) @Max(100_000)
  version: number;
}

/** SHQ's implementation guides (Guides in the rail): every team member reads them, with the account's own progress. */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@Controller('guides')
export class GuidesController {
  constructor(private readonly guides: GuidesService) {}

  @Get()
  list(@CurrentCaller() caller: Caller) {
    return this.guides.list(resellerOf(caller));
  }

  @Get(':key')
  get(@CurrentCaller() caller: Caller, @Param('key') key: string) {
    return this.guides.forReseller(resellerOf(caller), key);
  }
}

/** Helen > Implementation guides: every admin role reads; operations edit drafts (Helen's too) and publish them. */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@RealmOnly('admin')
@AdminRoles('operations', 'finance', 'support')
@Controller('admin/guides')
export class AdminGuidesController {
  constructor(private readonly guides: GuidesService) {}

  @Get()
  list() {
    return this.guides.adminList();
  }

  @Get(':key')
  get(@Param('key') key: string) {
    return this.guides.adminGet(key);
  }

  @Put(':key/draft')
  @AdminRoles('operations')
  saveDraft(@CurrentCaller() caller: Caller, @Param('key') key: string, @Body() body: DraftDto) {
    return this.guides.saveDraft(adminId(caller), key, body);
  }

  @Post(':key/draft/discard')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  discard(@CurrentCaller() caller: Caller, @Param('key') key: string) {
    return this.guides.discardDraft(adminId(caller), key);
  }

  @Post(':key/publish')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  publish(@CurrentCaller() caller: Caller, @Param('key') key: string, @Body() body: PublishDto) {
    return this.guides.publish(adminId(caller), key, body);
  }

  @Post(':key/restore')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  restore(@CurrentCaller() caller: Caller, @Param('key') key: string, @Body() body: RestoreDto) {
    return this.guides.restore(adminId(caller), key, body.version);
  }
}

@Module({ controllers: [GuidesController, AdminGuidesController], providers: [GuidesService], exports: [GuidesService] })
export class GuidesModule {}
