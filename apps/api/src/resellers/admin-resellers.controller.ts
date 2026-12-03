import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp, requireStepUp } from '../auth/caller.js';
import { adminId } from '../countries/countries.controller.js';
import type { LedgerMode, ResellerStatus } from '../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import { reportRange } from '../reports/range.js';
import { resellerReportPdf } from './reseller-report-pdf.js';
import { ResellerReportService } from './reseller-report.service.js';
import { AdminResellersService } from './admin-resellers.service.js';

const statuses = ['pending', 'active', 'suspended'] as const;

class UpdateResellerDto {
  @IsOptional() @IsIn(statuses) status?: ResellerStatus;
}

class ReasonDto {
  /** Why (kept in the audit log and shown on the reseller's page). */
  @IsString() @Length(5, 500) reason: string;
}

class TestAccountDto extends ReasonDto {
  /** Activate the reseller at once (when pending). */
  @IsOptional() @IsBoolean() activate?: boolean;
}

class ResellerFilterDto {
  @IsOptional() @IsIn(statuses) status?: ResellerStatus;
  @IsOptional() @IsString() country?: string;
  /** Words to find: the business name, its id, the owner's or a team member's name or email, or the sign-up phone. */
  @IsOptional() @IsString() @Length(0, 100) q?: string;
}

class StoreLimitDto {
  /** How many stores (1 to 1000), or null to follow everyone's ceiling. */
  @ValidateIf((_, value) => value !== null) @IsInt() @Min(1) @Max(1000) max_stores: number | null;
  /** Why (kept in the audit log). */
  @IsString() @Length(5, 500) reason: string;
}

class ReportDto {
  /** Live (the default) or the sandbox. */
  @IsOptional() @IsIn(['live', 'test']) mode?: LedgerMode;
  /** The period's start (inclusive); with neither, all time. */
  @IsOptional() @IsDateString() from?: string;
  /** The period's end: a plain date covers that whole day. */
  @IsOptional() @IsDateString() to?: string;
}

/** The report's period: both ends, one end, or all time. */
function reportPeriod(query: ReportDto) {
  if (query.from && query.to) return reportRange(query.from, query.to);
  if (query.from) return { from: new Date(query.from), to: undefined };
  if (query.to) return { from: undefined, to: reportRange('1970-01-01', query.to).to };
  return { from: undefined, to: undefined };
}

@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin')
export class AdminResellersController {
  constructor(
    private readonly resellers: AdminResellersService,
    private readonly reports: ResellerReportService,
    private readonly audit: AuditService,
  ) {}

  @AdminRoles('operations', 'support', 'finance')
  @Get('resellers')
  listResellers(@Query() query: ResellerFilterDto) {
    return this.resellers.listResellers(query);
  }

  @AdminRoles('operations', 'support', 'finance')
  @Get('resellers/:id')
  reseller(@Param('id', ParseUUIDPipe) id: string) {
    return this.resellers.resellerDetail(id);
  }

  @AdminRoles('operations')
  @Patch('resellers/:id')
  updateReseller(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateResellerDto) {
    if (body.status === 'active') requireStepUp(caller);
    return this.resellers.updateReseller(adminId(caller), id, body);
  }

  /** Marks a test account: activated without the identity check, never moving money out. Audited with the reason. */
  @AdminRoles('operations')
  @StepUp()
  @Post('resellers/:id/test-account')
  @HttpCode(HttpStatus.OK)
  markTestAccount(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: TestAccountDto) {
    return this.resellers.markTestAccount(adminId(caller), id, body);
  }

  /** Lifts a suspension: active again when verified (or a test account), else pending. Audited with the reason. */
  @AdminRoles('operations')
  @StepUp()
  @Post('resellers/:id/unsuspend')
  @HttpCode(HttpStatus.OK)
  unsuspend(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.resellers.unsuspend(adminId(caller), id, body);
  }

  /** No longer a test account; an unverified active one goes back to pending. Audited with the reason. */
  @AdminRoles('operations')
  @StepUp()
  @Post('resellers/:id/test-account/remove')
  @HttpCode(HttpStatus.OK)
  unmarkTestAccount(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.resellers.unmarkTestAccount(adminId(caller), id, body);
  }

  /** How many stores the reseller may run (null: everyone's ceiling). Audited with the reason. */
  @AdminRoles('operations')
  @StepUp()
  @Put('resellers/:id/store-limit')
  setStoreLimit(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: StoreLimitDto) {
    return this.resellers.setStoreLimit(adminId(caller), id, body);
  }

  @AdminRoles('operations', 'support', 'finance')
  @Get('resellers/:id/history')
  history(@Param('id', ParseUUIDPipe) id: string) {
    return this.resellers.history(id);
  }

  /** Everything about one reseller: account, team, checks, stores, wallets, fundings, orders, payouts and activity. */
  @AdminRoles('operations', 'support', 'finance')
  @Get('resellers/:id/report')
  report(@Param('id', ParseUUIDPipe) id: string, @Query() query: ReportDto) {
    return this.reports.build(id, { mode: query.mode ?? 'live', ...reportPeriod(query) });
  }

  /** The same report as a PDF; each download is audited, as the file leaves BitoCard's systems. */
  @AdminRoles('operations', 'support', 'finance')
  @Get('resellers/:id/report.pdf')
  async reportPdf(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Query() query: ReportDto, @Res() res: Response) {
    const report = await this.reports.build(id, { mode: query.mode ?? 'live', ...reportPeriod(query) });
    const pdf = await resellerReportPdf(report);
    await this.audit.record({ actorId: adminId(caller), action: 'reseller.report_exported', targetType: 'reseller', targetId: id, after: { mode: report.mode, from: report.period.from, to: report.period.to } });
    const slug = report.account.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'reseller';
    res.set({
      'content-type': 'application/pdf',
      'content-length': String(pdf.length),
      'cache-control': 'no-store, private',
      'content-disposition': `attachment; filename="bitocard-reseller-${slug}-${report.generated_at.slice(0, 10)}.pdf"`,
      'x-content-type-options': 'nosniff',
    });
    res.end(pdf);
  }
}
