import { Body, Controller, Get, Global, HttpCode, HttpStatus, Inject, Injectable, Module, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { AdminRoles, type Caller, CurrentCaller, Public, RealmOnly, SessionOnly } from '../auth/caller.js';
import { randomToken, sha256 } from '../common/crypto.js';
import { ApiError } from '../common/errors/api-error.js';
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { clientHeader, signedClientIp } from '../common/rate-limit/client-ip.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import type { HumanCheckSettings } from '../generated/prisma/client.js';
import { makePuzzle, puzzle, traceProblem, type TracePoint } from './puzzle.js';

export const surfaces = ['customer_signin', 'customer_signup', 'reseller_signin', 'reseller_signup'] as const;
export type Surface = (typeof surfaces)[number];

const challengeLifetimeMs = 3 * 60 * 1000;
const tokenLifetimeMs = 5 * 60 * 1000;
const maxAttempts = 3;
/** How far from the gap a drop still fits, in pixels. */
const tolerance = 6;

const settingKey: Record<Surface, keyof Pick<HumanCheckSettings, 'customerSignin' | 'customerSignup' | 'resellerSignin' | 'resellerSignup'>> = {
  customer_signin: 'customerSignin',
  customer_signup: 'customerSignup',
  reseller_signin: 'resellerSignin',
  reseller_signup: 'resellerSignup',
};

export const humanCheckRequired = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'human_check_required', 'Show you are human first: slide the piece into the gap.', 'human_token');

const presentSettings = (row: HumanCheckSettings) => ({
  object: 'human_check_settings' as const,
  customer_signin: row.customerSignin,
  customer_signup: row.customerSignup,
  reseller_signin: row.resellerSignin,
  reseller_signup: row.resellerSignup,
  app_exempt: row.appExempt,
  updated_at: row.updatedAt.toISOString(),
});

type Who = { ip: string | null; userAgent: string | null };

/**
 * BitoCard's own human check (instead of a third-party CAPTCHA): a sliding puzzle drawn by the API as a picture, so where
 * its gap is never appears as text. Solving it (the piece dropped on the gap, by a drag that looks like a person's)
 * gives a one-time token, needed to sign in and sign up wherever admins require it. Every puzzle, answer, use and
 * refusal is recorded for admins (Settings > Bot protection).
 */
@Injectable()
export class HumanCheckService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Who is asking: the shopper's address a store's server signed, else the caller's own. */
  who(req: Request): Who {
    const ip = signedClientIp(req.get(clientHeader), this.config.STORE_SERVER_SECRET) ?? req.ip ?? null;
    const userAgent = req.get('bitocard-client-agent') ?? req.get('user-agent') ?? null;
    return { ip, userAgent: userAgent?.slice(0, 300) ?? null };
  }

  async settings() {
    return (await this.prisma.humanCheckSettings.findUnique({ where: { id: 1 } })) ?? this.prisma.humanCheckSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  }

  private event(kind: string, surface: string, who: Who, extra: { challengeId?: string; email?: string | null; detail?: string | null } = {}) {
    return this.prisma.humanCheckEvent.create({
      data: { kind, surface, ip: who.ip, userAgent: who.userAgent, challengeId: extra.challengeId ?? null, email: extra.email ?? null, detail: extra.detail ?? null },
    });
  }

  /** Whether a surface asks for the puzzle now (for the sign-in and sign-up pages). */
  async required(surface: Surface) {
    return (await this.settings())[settingKey[surface]];
  }

  async start(surface: Surface, req: Request) {
    const who = this.who(req);
    const made = makePuzzle();
    const challenge = await this.prisma.humanChallenge.create({
      data: { surface, answerX: made.x, pieceY: made.y, expiresAt: new Date(Date.now() + challengeLifetimeMs), ip: who.ip, userAgent: who.userAgent },
    });
    await this.event('issued', surface, who, { challengeId: challenge.id });
    return {
      object: 'human_challenge' as const,
      id: challenge.id,
      width: puzzle.width,
      height: puzzle.height,
      piece_size: puzzle.piece,
      piece_y: made.y,
      image: `data:image/png;base64,${made.image.toString('base64')}`,
      piece: `data:image/png;base64,${made.piece.toString('base64')}`,
      expires_at: challenge.expiresAt.toISOString(),
      attempts_left: maxAttempts,
    };
  }

  /** Checks a drop: on the gap, by a person-like drag. Three tries; then the puzzle is spent and a new one is needed. */
  async verify(id: string, input: { x: number; trace: TracePoint[] }, req: Request) {
    const who = this.who(req);
    const challenge = await this.prisma.humanChallenge.findUnique({ where: { id } });
    if (!challenge || challenge.passedAt || challenge.failedAt || challenge.expiresAt <= new Date()) {
      return { object: 'human_check_result' as const, passed: false, retry: false, attempts_left: 0 };
    }
    // Each try is claimed before it is judged, so parallel guesses never get more than three.
    const claimed = await this.prisma.humanChallenge.updateMany({ where: { id, attempts: { lt: maxAttempts }, passedAt: null, failedAt: null }, data: { attempts: { increment: 1 } } });
    if (claimed.count === 0) return { object: 'human_check_result' as const, passed: false, retry: false, attempts_left: 0 };
    const attempts = challenge.attempts + 1;
    const trace = input.trace.filter(point => Array.isArray(point) && point.length >= 2).map(point => [Number(point[0]), Number(point[1])] as TracePoint);
    const problem = Math.abs(input.x - challenge.answerX) > tolerance ? 'missed_gap' : traceProblem(trace, input.x);
    const duration = trace.length ? Math.round(trace.at(-1)![0] - trace[0]![0]) : null;
    if (problem) {
      const spent = attempts >= maxAttempts;
      if (spent) await this.prisma.humanChallenge.update({ where: { id }, data: { failedAt: new Date(), durationMs: duration } });
      await this.event(spent ? 'locked' : 'failed', challenge.surface, who, { challengeId: id, detail: problem });
      return { object: 'human_check_result' as const, passed: false, retry: !spent, attempts_left: maxAttempts - attempts };
    }
    const token = `bch_${randomToken(24)}`;
    await this.prisma.humanChallenge.update({
      where: { id },
      data: { passedAt: new Date(), durationMs: duration, tokenHash: sha256(token), tokenExpiresAt: new Date(Date.now() + tokenLifetimeMs) },
    });
    await this.event('passed', challenge.surface, who, { challengeId: id, detail: duration !== null ? `${duration} ms` : null });
    return { object: 'human_check_result' as const, passed: true, token, expires_in: tokenLifetimeMs / 1000 };
  }

  /**
   * At sign-in or sign-up: passes when the surface does not ask for the puzzle, else needs a fresh, unused token from a
   * puzzle solved for that surface, used once (`human_check_required` otherwise). BitoCard's app passes while exempt.
   */
  async require(surface: Surface, token: string | undefined, req: Request, email: string | null) {
    const settings = await this.settings();
    if (!settings[settingKey[surface]]) return;
    const who = this.who(req);
    if (!token && settings.appExempt && req.get('bitocard-app')) {
      await this.event('app_exempt', surface, who, { email, detail: req.get('bitocard-app')?.slice(0, 60) ?? null });
      return;
    }
    if (!token) {
      await this.event('missing', surface, who, { email });
      throw humanCheckRequired();
    }
    const challenge = await this.prisma.humanChallenge.findUnique({ where: { tokenHash: sha256(token) } });
    const valid = challenge && challenge.surface === surface && challenge.tokenExpiresAt && challenge.tokenExpiresAt > new Date();
    // Used once: claimed in one statement, so a token never opens two sign-ins.
    const used = valid ? await this.prisma.humanChallenge.updateMany({ where: { id: challenge.id, usedAt: null }, data: { usedAt: new Date() } }) : { count: 0 };
    if (!used.count) {
      await this.event('invalid', surface, who, { email, challengeId: challenge?.id, detail: !challenge ? 'unknown' : challenge.usedAt ? 'used' : challenge.surface !== surface ? 'other_surface' : 'expired' });
      throw humanCheckRequired();
    }
    await this.event('used', surface, who, { email, challengeId: challenge!.id });
  }

  // ---- Admins ----

  async adminSettings() {
    return presentSettings(await this.settings());
  }

  async updateSettings(actorId: string | null, input: Partial<Record<Surface | 'app_exempt', boolean>>) {
    const before = await this.settings();
    const after = await this.prisma.humanCheckSettings.update({
      where: { id: 1 },
      data: {
        ...(input.customer_signin !== undefined ? { customerSignin: input.customer_signin } : {}),
        ...(input.customer_signup !== undefined ? { customerSignup: input.customer_signup } : {}),
        ...(input.reseller_signin !== undefined ? { resellerSignin: input.reseller_signin } : {}),
        ...(input.reseller_signup !== undefined ? { resellerSignup: input.reseller_signup } : {}),
        ...(input.app_exempt !== undefined ? { appExempt: input.app_exempt } : {}),
        updatedById: actorId,
      },
    });
    await this.audit.record({ actorId, action: 'human_check.settings_changed', targetType: 'human_check_settings', targetId: '1', before: presentSettings(before), after: presentSettings(after) });
    return presentSettings(after);
  }

  /**
   * What the check saw in the last `hours`: counts by kind and surface, the pass rate, the addresses failing or skipping
   * it most, and the latest events (filtered by kind, surface or address).
   */
  async report(filter: { hours?: number; kind?: string; surface?: string; ip?: string; limit?: number }) {
    const hours = filter.hours ?? 24;
    const since = new Date(Date.now() - hours * 3600 * 1000);
    const where = { createdAt: { gte: since } };
    const [byKind, bySurface, suspicious, events, settings] = await Promise.all([
      this.prisma.humanCheckEvent.groupBy({ by: ['kind'], where, _count: { _all: true } }),
      this.prisma.humanCheckEvent.groupBy({ by: ['surface', 'kind'], where, _count: { _all: true } }),
      this.prisma.humanCheckEvent.groupBy({
        by: ['ip'],
        where: { ...where, kind: { in: ['failed', 'locked', 'missing', 'invalid'] }, ip: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { ip: 'desc' } },
        take: 10,
      }),
      this.prisma.humanCheckEvent.findMany({
        where: { ...where, ...(filter.kind ? { kind: filter.kind } : {}), ...(filter.surface ? { surface: filter.surface } : {}), ...(filter.ip ? { ip: filter.ip } : {}) },
        orderBy: { createdAt: 'desc' },
        take: Math.min(filter.limit ?? 100, 500),
      }),
      this.settings(),
    ]);
    const count = (kind: string) => byKind.find(row => row.kind === kind)?._count._all ?? 0;
    const solved = count('passed');
    const tried = solved + count('failed') + count('locked');
    return {
      object: 'human_check_report' as const,
      hours,
      settings: presentSettings(settings),
      counts: {
        issued: count('issued'),
        passed: solved,
        failed: count('failed'),
        locked: count('locked'),
        used: count('used'),
        missing: count('missing'),
        invalid: count('invalid'),
        app_exempt: count('app_exempt'),
        pass_rate: tried ? Math.round((solved / tried) * 1000) / 10 : null,
      },
      surfaces: surfaces.map(surface => {
        const of = (kind: string) => bySurface.find(row => row.surface === surface && row.kind === kind)?._count._all ?? 0;
        return { surface, issued: of('issued'), passed: of('passed'), failed: of('failed') + of('locked'), refused: of('missing') + of('invalid'), used: of('used') };
      }),
      suspicious_addresses: suspicious.map(row => ({ ip: row.ip, events: row._count._all })),
      events: events.map(row => ({
        id: row.id,
        kind: row.kind,
        surface: row.surface,
        ip: row.ip,
        user_agent: row.userAgent,
        email: row.email,
        detail: row.detail,
        created_at: row.createdAt.toISOString(),
      })),
    };
  }

  /** Old puzzles and events go after 90 days (the `human-check` job). */
  async cleanup() {
    const before = new Date(Date.now() - 90 * 24 * 3600 * 1000);
    const [challenges, events] = await Promise.all([this.prisma.humanChallenge.deleteMany({ where: { createdAt: { lt: before } } }), this.prisma.humanCheckEvent.deleteMany({ where: { createdAt: { lt: before } } })]);
    return { challenges_deleted: challenges.count, events_deleted: events.count };
  }
}

class StartDto {
  @IsIn(surfaces) surface: Surface;
}

class VerifyDto {
  @Type(() => Number) @IsNumber() @Min(-50) @Max(400) x: number;
  @IsArray() @ArrayMaxSize(600) trace: TracePoint[];
}

class SettingsDto {
  @IsOptional() @IsBoolean() customer_signin?: boolean;
  @IsOptional() @IsBoolean() customer_signup?: boolean;
  @IsOptional() @IsBoolean() reseller_signin?: boolean;
  @IsOptional() @IsBoolean() reseller_signup?: boolean;
  @IsOptional() @IsBoolean() app_exempt?: boolean;
}

class ReportDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(24 * 90) hours?: number;
  @IsOptional() @IsIn(['issued', 'passed', 'failed', 'locked', 'used', 'missing', 'invalid', 'app_exempt']) kind?: string;
  @IsOptional() @IsIn(surfaces) surface?: string;
  @IsOptional() @IsString() @Length(2, 45) ip?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
}

/** The puzzle, for sign-in and sign-up pages (public; left out of the OpenAPI document). */
@ApiExcludeController()
@Public()
@Controller('human')
export class HumanCheckController {
  constructor(private readonly human: HumanCheckService) {}

  /** Whether each surface asks for the puzzle now. */
  @Get()
  async state() {
    const settings = await this.human.settings();
    return { object: 'human_check', ...Object.fromEntries(surfaces.map(surface => [surface, settings[settingKey[surface]]])) };
  }

  @Post('challenges')
  @SkipIdempotency()
  @HttpCode(HttpStatus.CREATED)
  start(@Body() body: StartDto, @Req() req: Request) {
    return this.human.start(body.surface, req);
  }

  @Post('challenges/:id/verify')
  @SkipIdempotency()
  @HttpCode(HttpStatus.OK)
  verify(@Param('id', ParseUUIDPipe) id: string, @Body() body: VerifyDto, @Req() req: Request) {
    return this.human.verify(id, body, req);
  }
}

/** Admin Settings > Bot protection: where the puzzle is asked, and everything it saw. */
@ApiExcludeController()
@SessionOnly()
@RealmOnly('admin')
@AdminRoles('operations', 'support', 'finance')
@Controller('admin/human-check')
export class AdminHumanCheckController {
  constructor(private readonly human: HumanCheckService) {}

  @Get('settings')
  settings() {
    return this.human.adminSettings();
  }

  @Put('settings')
  @AdminRoles('operations')
  update(@CurrentCaller() caller: Caller, @Body() body: SettingsDto) {
    return this.human.updateSettings(adminId(caller), body);
  }

  @Get('report')
  report(@Query() query: ReportDto) {
    return this.human.report(query);
  }
}

/** Global: sign-in and sign-up ask it without importing it. */
@Global()
@Module({ controllers: [HumanCheckController, AdminHumanCheckController], providers: [HumanCheckService], exports: [HumanCheckService] })
export class HumanCheckModule {}
