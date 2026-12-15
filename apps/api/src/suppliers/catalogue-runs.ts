import { Controller, Get, HttpCode, HttpStatus, Injectable, Logger, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly } from '../auth/caller.js';
import { AuditService } from '../audit/audit.service.js';
import { adminId } from '../countries/countries.controller.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma, type CatalogueRun, type CatalogueRunSupplier } from '../generated/prisma/client.js';
import { InboxService } from '../notifications/inbox.service.js';
import { ProductOnly } from '../products/product.js';
import { OwnSuppliersService } from '../reseller-integrations/own-suppliers.service.js';
import { stockSupplier } from './stock.adapter.js';
import { SuppliersService } from './suppliers.service.js';

/** A worker holds a supplier's step this long; past it (a restart mid-sync), another takes it again. */
export const stepLeaseMs = 20 * 60 * 1000;
/** How long the nightly job, or an admin's Run now, keeps taking steps before leaving the rest to the supplier-sync job. */
const runBudgetMs = 12 * 60 * 1000;
/** How long one supplier-sync job run spends on catalogue runs. */
const jobBudgetMs = 3 * 60 * 1000;
/** Products named per kind of change in a run's record. */
const changesKept = 200;
/** Steps that will not move again. */
const ended = ['done', 'failed', 'skipped'];

type ProductRef = { id: string; key: string; name: string; listed: boolean };
type Changes = { went_off: ProductRef[]; came_back: ProductRef[]; new_unlisted: ProductRef[] };

/** Whether a product has an available offer from an enabled supplier (whatever its market's switches say). */
export const suppliedWhere: Prisma.ProductWhereInput = { supplierProducts: { some: { available: true, supplier: { enabled: true } } } };

const utcDay = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

function presentStep(step: CatalogueRunSupplier) {
  return {
    supplier: step.supplierCode,
    status: step.status,
    result: step.result ?? null,
    error: step.error,
    started_at: step.startedAt?.toISOString() ?? null,
    finished_at: step.finishedAt?.toISOString() ?? null,
  };
}

function presentRun(run: CatalogueRun & { steps: CatalogueRunSupplier[] }, detail = false) {
  const count = (status: string) => run.steps.filter(step => step.status === status).length;
  return {
    object: 'catalogue_run' as const,
    id: run.id,
    trigger: run.trigger,
    status: run.status,
    started_at: run.startedAt.toISOString(),
    finished_at: run.finishedAt?.toISOString() ?? null,
    suppliers: {
      total: run.steps.length,
      done: count('done'),
      failed: count('failed'),
      skipped: count('skipped'),
      waiting: run.steps.length - count('done') - count('failed') - count('skipped'),
    },
    summary: run.summary ?? null,
    own: run.own ?? null,
    steps: run.steps.sort((a, b) => a.supplierCode.localeCompare(b.supplierCode)).map(presentStep),
    ...(detail ? { changes: run.changes ?? null } : {}),
  };
}

/**
 * The nightly catalogue sync (`catalogue` job, 04:30 UTC): every enabled supplier's catalogue fetched again so prices,
 * values and availability are up to date, then each product's supply recorded, so a listed product the suppliers stopped
 * offering, one that came back and a new one nobody listed yet are tracked and operations told. Each supplier is a
 * leased step, so a restart, deploy or slow supplier never loses the run: the `supplier-sync` job carries on what is left.
 * Listings are never changed here: listing is an admin's decision.
 */
@Injectable()
export class CatalogueRunsService {
  private readonly logger = new Logger(CatalogueRunsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly suppliers: SuppliersService,
    private readonly own: OwnSuppliersService,
    private readonly inbox: InboxService,
    private readonly audit: AuditService,
  ) {}

  /** The nightly job: today's run (made once), then as many of its steps as fit. */
  async nightly(now = new Date()) {
    const run = await this.open('nightly', null, utcDay(now));
    await this.advance(Date.now() + runBudgetMs);
    return this.get(run.id);
  }

  /** The supplier-sync job's share: carries on any run left part done. */
  async continueRuns() {
    const running = await this.prisma.catalogueRun.count({ where: { status: { in: ['running', 'finishing'] } } });
    if (!running) return { runs: 0 };
    await this.advance(Date.now() + jobBudgetMs);
    return { runs: running };
  }

  /** An admin's Run now: a new run (or the one already running), carried on after the reply. */
  async runNow(actorId: string | null) {
    const existing = await this.prisma.catalogueRun.findFirst({ where: { status: { in: ['running', 'finishing'] } }, orderBy: { startedAt: 'desc' } });
    const run = existing ?? (await this.open('admin', actorId, null));
    if (!existing) await this.audit.record({ actorId, action: 'catalogue.sync_started', targetType: 'catalogue_run', targetId: run.id, after: { trigger: 'admin' } });
    void this.advance(Date.now() + runBudgetMs).catch(error => this.logger.error({ err: error }, 'Catalogue run stopped'));
    return { ...(await this.get(run.id)), already_running: Boolean(existing) };
  }

  /** A run with one step per enabled supplier (BitoCard's own stock is never synced). */
  private async open(trigger: 'nightly' | 'admin', actorId: string | null, runDate: Date | null) {
    if (runDate) {
      const today = await this.prisma.catalogueRun.findUnique({ where: { runDate } });
      if (today) return today;
    }
    const suppliers = await this.prisma.supplier.findMany({ where: { enabled: true, code: { not: stockSupplier } }, select: { code: true }, orderBy: { code: 'asc' } });
    try {
      return await this.prisma.catalogueRun.create({
        data: { trigger, runDate, startedById: actorId, steps: { create: suppliers.map(supplier => ({ supplierCode: supplier.code })) } },
      });
    } catch (error) {
      // Tonight's run made by another worker at the same moment.
      if (runDate && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.prisma.catalogueRun.findUniqueOrThrow({ where: { runDate } });
      }
      throw error;
    }
  }

  /** Takes steps of every unfinished run, oldest first, until none is left or `until` passes. */
  async advance(until: number) {
    while (Date.now() < until) {
      const runs = await this.prisma.catalogueRun.findMany({ where: { status: { in: ['running', 'finishing'] } }, orderBy: { startedAt: 'asc' } });
      if (!runs.length) return;
      let moved = false;
      for (const run of runs) {
        if (Date.now() >= until) return;
        moved = (await this.step(run.id)) || moved;
      }
      // Only chunked syncs left, which the supplier-sync job drives: look again on its next run.
      if (!moved) return;
    }
  }

  /** One step of a run: a waiting chunked sync checked, the next supplier synced, or the run finished. */
  private async step(runId: string): Promise<boolean> {
    const steps = await this.prisma.catalogueRunSupplier.findMany({ where: { runId } });
    let moved = false;
    for (const waiting of steps.filter(step => step.status === 'waiting' && step.syncRunId)) {
      const outcome = await this.suppliers.chunkedOutcome(waiting.syncRunId!);
      if (outcome.status === 'running') continue;
      await this.prisma.catalogueRunSupplier.update({
        where: { id: waiting.id },
        data: outcome.status === 'done' ? { status: 'done', result: outcome.result as Prisma.InputJsonValue, finishedAt: new Date() } : { status: 'failed', error: outcome.error.slice(0, 500), finishedAt: new Date() },
      });
      moved = true;
    }
    const lease = new Date(Date.now() - stepLeaseMs);
    const next = steps.find(step => step.status === 'pending' || (step.status === 'running' && (!step.claimedAt || step.claimedAt < lease)));
    if (next) {
      const now = new Date();
      const claimed = await this.prisma.catalogueRunSupplier.updateMany({
        where: { id: next.id, OR: [{ status: 'pending' }, { status: 'running', OR: [{ claimedAt: null }, { claimedAt: { lt: lease } }] }] },
        data: { status: 'running', claimedAt: now, startedAt: next.startedAt ?? now },
      });
      if (claimed.count) await this.runStep(next.id, next.supplierCode);
      return true;
    }
    const fresh = await this.prisma.catalogueRunSupplier.findMany({ where: { runId }, select: { status: true } });
    if (fresh.every(step => ended.includes(step.status))) return this.finish(runId);
    return moved;
  }

  private async runStep(id: string, code: string) {
    try {
      const outcome = await this.suppliers.catalogueStep(code);
      const data: Prisma.CatalogueRunSupplierUpdateInput =
        outcome.status === 'done'
          ? { status: 'done', result: outcome.result as Prisma.InputJsonValue, finishedAt: new Date() }
          : outcome.status === 'waiting'
            ? { status: 'waiting', syncRunId: outcome.syncRunId }
            : { status: 'skipped', error: outcome.reason.slice(0, 500), finishedAt: new Date() };
      await this.prisma.catalogueRunSupplier.update({ where: { id }, data });
    } catch (error) {
      // The supplier's own record has the details (lastSyncError); one supplier failing never stops the others.
      this.logger.warn({ err: error, supplier: code }, 'Catalogue run: supplier sync failed');
      const message = error instanceof ApiError ? error.message : (error as Error).message;
      await this.prisma.catalogueRunSupplier.update({ where: { id }, data: { status: 'failed', error: message.slice(0, 500), finishedAt: new Date() } });
    }
  }

  /** Every supplier done: resellers' own catalogues (nightly), each product's supply recorded, operations told. */
  private async finish(runId: string): Promise<boolean> {
    const lease = new Date(Date.now() - stepLeaseMs);
    const claimed = await this.prisma.catalogueRun.updateMany({
      where: { id: runId, OR: [{ status: 'running' }, { status: 'finishing', OR: [{ claimedAt: null }, { claimedAt: { lt: lease } }] }] },
      data: { status: 'finishing', claimedAt: new Date() },
    });
    if (!claimed.count) return false;
    const run = await this.prisma.catalogueRun.findUniqueOrThrow({ where: { id: runId }, include: { steps: true } });
    const own = run.trigger === 'nightly' ? await this.own.syncAll().catch((error: Error) => ({ error: error.message })) : null;
    const { summary, changes } = await this.trackSupply(run.startedAt);
    await this.prisma.catalogueRun.update({
      where: { id: runId },
      data: { status: 'done', finishedAt: new Date(), own: own ?? Prisma.DbNull, summary, changes: changes as unknown as Prisma.InputJsonValue },
    });
    await this.tell(run, summary, changes);
    return true;
  }

  /** Each product's supply now, against what was recorded: the changes are stored on the products and returned. */
  async trackSupply(since: Date) {
    const now = new Date();
    const select = { id: true, key: true, name: true, listed: true } as const;
    const take = changesKept;
    const offWhere: Prisma.ProductWhereInput = { supplied: true, NOT: suppliedWhere };
    const backWhere: Prisma.ProductWhereInput = { supplied: false, ...suppliedWhere };
    const newWhere: Prisma.ProductWhereInput = { ...backWhere, suppliedChangedAt: null, createdAt: { gte: since } };
    // Supplied again (or for the first time), not counting products the run itself made.
    const returnedWhere: Prisma.ProductWhereInput = { ...backWhere, OR: [{ createdAt: { lt: since } }, { suppliedChangedAt: { not: null } }] };
    const [wentOff, cameBack, wentOffCount, cameBackCount, newUnlisted, newUnlistedCount] = await Promise.all([
      this.prisma.product.findMany({ where: offWhere, select, orderBy: [{ listed: 'desc' }, { key: 'asc' }], take }),
      this.prisma.product.findMany({ where: returnedWhere, select, orderBy: [{ listed: 'desc' }, { key: 'asc' }], take }),
      this.prisma.product.count({ where: offWhere }),
      this.prisma.product.count({ where: returnedWhere }),
      // New since the run started (made by its syncs) and supplied, but not on bitocard.com.
      this.prisma.product.findMany({ where: { ...newWhere, listed: false }, select, orderBy: { key: 'asc' }, take }),
      this.prisma.product.count({ where: { ...newWhere, listed: false } }),
    ]);
    const listedWentOff = await this.prisma.product.count({ where: { ...offWhere, listed: true } });
    await this.prisma.product.updateMany({ where: offWhere, data: { supplied: false, suppliedChangedAt: now } });
    await this.prisma.product.updateMany({ where: backWhere, data: { supplied: true, suppliedChangedAt: now } });
    const [listedSupplied, listedUnsupplied, unlistedSupplied, unlistedUnsupplied] = await Promise.all([
      this.prisma.product.count({ where: { listed: true, supplied: true } }),
      this.prisma.product.count({ where: { listed: true, supplied: false } }),
      this.prisma.product.count({ where: { listed: false, supplied: true } }),
      this.prisma.product.count({ where: { listed: false, supplied: false } }),
    ]);
    const summary = {
      listed_supplied: listedSupplied,
      listed_unsupplied: listedUnsupplied,
      unlisted_supplied: unlistedSupplied,
      unlisted_unsupplied: unlistedUnsupplied,
      went_off: wentOffCount,
      listed_went_off: listedWentOff,
      came_back: cameBackCount,
      new_unlisted: newUnlistedCount,
    };
    const changes: Changes = { went_off: wentOff, came_back: cameBack, new_unlisted: newUnlisted };
    return { summary, changes };
  }

  /** Operations told when a run needs them: suppliers that failed, listed products no supplier offers now, new products to list. */
  private async tell(run: CatalogueRun & { steps: CatalogueRunSupplier[] }, summary: Record<string, number>, changes: Changes) {
    const failed = run.steps.filter(step => step.status === 'failed').map(step => step.supplierCode);
    const parts: string[] = [];
    if (failed.length) parts.push(`${failed.length} supplier${failed.length === 1 ? '' : 's'} could not be synced (${failed.join(', ')}).`);
    if (summary.listed_went_off) parts.push(`${summary.listed_went_off} listed product${summary.listed_went_off === 1 ? ' is' : 's are'} no longer offered by any supplier (for example ${changes.went_off.filter(item => item.listed).slice(0, 3).map(item => item.name).join(', ')}).`);
    if (summary.new_unlisted) parts.push(`${summary.new_unlisted} new product${summary.new_unlisted === 1 ? ' is' : 's are'} available but not listed on bitocard.com.`);
    if (!parts.length) return;
    await this.inbox.admins('admin.catalogue.sync_attention', {
      subject: run.id,
      title: failed.length ? 'Catalogue sync: suppliers failed' : 'Catalogue sync: listings to check',
      body: parts.join(' '),
      link: '/catalog/suppliers',
    });
  }

  async list(limit = 20) {
    const runs = await this.prisma.catalogueRun.findMany({ orderBy: { startedAt: 'desc' }, take: limit, include: { steps: true } });
    return { object: 'list' as const, data: runs.map(run => presentRun(run)) };
  }

  async get(id: string) {
    const run = await this.prisma.catalogueRun.findUnique({ where: { id }, include: { steps: true } });
    if (!run) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such catalogue run.');
    return presentRun(run, true);
  }
}

class ListRunsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) limit?: number;
}

/** Admins: the nightly catalogue syncs (and Run now), with what each supplier did and what changed for listings. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/catalogue-runs')
@ProductOnly('bitocard')
export class AdminCatalogueRunsController {
  constructor(private readonly runs: CatalogueRunsService) {}

  @Get()
  @AdminRoles('operations', 'finance', 'support')
  list(@Query() query: ListRunsDto) {
    return this.runs.list(query.limit);
  }

  @Get(':id')
  @AdminRoles('operations', 'finance', 'support')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.runs.get(id);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  runNow(@CurrentCaller() caller: Caller) {
    return this.runs.runNow(adminId(caller));
  }
}
