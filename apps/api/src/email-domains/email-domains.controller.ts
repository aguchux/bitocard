import { Body, Controller, Delete, Get, Global, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, SessionOnly } from '../auth/caller.js';
import { adminId } from '../countries/countries.controller.js';
import { ProductOnly } from '../products/product.js';
import { EmailDomainsService } from './email-domains.service.js';

class ListDto {
  @IsOptional() @IsString() @MaxLength(255)
  q?: string;

  @IsOptional() @IsIn(['blocked', 'allowed'])
  status?: 'blocked' | 'allowed';

  @IsOptional() @IsIn(['true', 'false'])
  popular?: 'true' | 'false';

  @IsOptional() @IsIn(['list', 'admin'])
  source?: 'list' | 'admin';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;
}

class AddDto {
  @IsString() @Length(3, 255)
  domain: string;

  @IsOptional() @IsBoolean()
  blocked?: boolean;

  @IsOptional() @IsString() @MaxLength(300)
  note?: string;
}

class UpdateDto {
  @IsOptional() @IsBoolean()
  blocked?: boolean;

  @IsOptional() @IsString() @MaxLength(300)
  note?: string | null;
}

class BulkDto {
  @IsBoolean()
  blocked: boolean;

  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) @MaxLength(255, { each: true })
  domains?: string[];

  @IsOptional() @IsBoolean()
  all?: boolean;

  @IsOptional() @IsString() @MaxLength(255)
  q?: string;

  @IsOptional() @IsIn(['blocked', 'allowed'])
  status?: 'blocked' | 'allowed';

  @IsOptional() @IsBoolean()
  popular?: boolean;

  @IsOptional() @IsIn(['list', 'admin'])
  source?: 'list' | 'admin';
}

/**
 * Admin Settings > Email domains: the library of throwaway email domains, each allowed until an admin blocks it.
 * Support, operations and finance read it; operations block, allow, add and refresh.
 */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@RealmOnly('admin')
@AdminRoles('operations', 'support', 'finance')
@Controller('admin/email-domains')
export class AdminEmailDomainsController {
  constructor(private readonly domains: EmailDomainsService) {}

  @Get()
  list(@Query() query: ListDto) {
    return this.domains.list({ ...query, popular: query.popular === 'true' });
  }

  @Post()
  @AdminRoles('operations')
  add(@CurrentCaller() caller: Caller, @Body() body: AddDto) {
    return this.domains.add(adminId(caller), body);
  }

  @Post('bulk')
  @AdminRoles('operations')
  bulk(@CurrentCaller() caller: Caller, @Body() body: BulkDto) {
    return this.domains.bulk(adminId(caller), body);
  }

  @Post('refresh')
  @AdminRoles('operations')
  refresh(@CurrentCaller() caller: Caller) {
    return this.domains.refresh(adminId(caller));
  }

  @Patch(':domain')
  @AdminRoles('operations')
  update(@CurrentCaller() caller: Caller, @Param('domain') domain: string, @Body() body: UpdateDto) {
    return this.domains.update(adminId(caller), domain, body);
  }

  @Delete(':domain')
  @AdminRoles('operations')
  remove(@CurrentCaller() caller: Caller, @Param('domain') domain: string) {
    return this.domains.remove(adminId(caller), domain);
  }
}

/** Global, so sign-up anywhere (resellers, customers, Google) can check an address without importing it. */
@Global()
@Module({ controllers: [AdminEmailDomainsController], providers: [EmailDomainsService], exports: [EmailDomainsService] })
export class EmailDomainsModule {}
