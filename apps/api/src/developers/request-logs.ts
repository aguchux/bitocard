import { Injectable, Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { CallerRequest } from '../auth/caller.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { ApiRequestLog, LedgerMode, Prisma } from '../generated/prisma/client.js';
import { explainRequest } from './request-hints.js';

/** How long sandbox calls are kept. */
export const requestLogDays = 30;
const bodyLimit = 24_000;

/** Fields whose values are secrets wherever they appear (codes and PINs delivered, webhook secrets, passwords…). */
const secretKeys = /^(pin|pins|password|secret|signing_secret|token|access_token|refresh_token|bvn|cvv|cvc|card_number|serial|licence_key|license_key|transaction_pin|codes?|api_key|key_secret)$/i;
/** Strings that are credentials whatever field holds them. */
const secretValue = /\b(bc_(test|live)_[A-Za-z0-9]{8,}|bc_docs_[A-Za-z0-9._-]{8,}|whsec_[A-Za-z0-9]{8,}|bca_[A-Za-z0-9_-]{16,})/g;

/**
 * A copy of a request or response body safe to keep: secrets replaced, an error's own `code` kept (it is the error's
 * name), an order page link (`access.url`) kept out, and anything over ~24 KB cut to a preview.
 */
export function redactBody(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  const walk = (item: unknown, path: string[], depth: number): unknown => {
    if (depth > 12) return '[…]';
    if (typeof item === 'string') return item.replace(secretValue, '[redacted]');
    if (Array.isArray(item)) return item.slice(0, 200).map(entry => walk(entry, path, depth + 1));
    if (item && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item as Record<string, unknown>).map(([key, entry]) => {
          const parent = path.at(-1);
          if (key === 'code' && parent === 'error') return [key, entry];
          if (key === 'url' && parent === 'access') return [key, '[redacted]'];
          if (secretKeys.test(key) && entry !== null && entry !== undefined && typeof entry !== 'boolean') return [key, '[redacted]'];
          return [key, walk(entry, [...path, key], depth + 1)];
        }),
      );
    }
    return item;
  };
  const clean = walk(value, [], 0);
  const text = JSON.stringify(clean);
  if (text === undefined) return undefined;
  if (text.length <= bodyLimit) return clean as Prisma.InputJsonValue;
  return { _truncated: true, size: text.length, preview: text.slice(0, bodyLimit) };
}

type Captured = { body?: unknown; started: bigint };

/**
 * Records every sandbox call made with an API key or a docs "Try it" token: what was sent, what came back, how long it
 * took and, for an error, its code, so the reseller can see why it failed. Live calls are never recorded here (they carry
 * real customers' details). Recording never slows or fails the request: it is written after the response is sent.
 */
@Injectable()
export class RequestLogsService {
  private readonly logger = new Logger(RequestLogsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Express middleware: keeps the JSON body sent back, then records the call once the response has finished. */
  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      if (!req.originalUrl.startsWith('/v1/')) return next();
      const captured: Captured = { started: process.hrtime.bigint() };
      const json = res.json.bind(res);
      res.json = (body: unknown) => {
        captured.body = body;
        return json(body);
      };
      res.on('finish', () => void this.record(req as CallerRequest, res, captured));
      next();
    };
  }

  private async record(req: CallerRequest, res: Response, captured: Captured) {
    const caller = req.caller;
    if (!caller || caller.kind !== 'api_key' || caller.mode !== 'test') return;
    try {
      const body = captured.body as { object?: unknown; id?: unknown; error?: { type?: string; code?: string; message?: string; param?: string } } | undefined;
      const error = body?.error && typeof body.error === 'object' ? body.error : undefined;
      const objectType = !error && typeof body?.object === 'string' && body.object !== 'list' ? body.object : null;
      const objectId = objectType && typeof body?.id === 'string' ? body.id : null;
      const route = req.route?.path ? `${req.baseUrl ?? ''}${String(req.route.path)}` : null;
      const header = (name: string) => {
        const value = req.headers[name];
        return typeof value === 'string' ? value.slice(0, 255) : null;
      };
      await this.prisma.apiRequestLog.create({
        data: {
          resellerId: caller.resellerId,
          storeId: caller.storeId,
          mode: caller.mode as LedgerMode,
          apiKeyId: caller.apiKeyId,
          via: caller.apiKeyId ? 'api_key' : 'docs_token',
          requestId: String(req.id ?? res.getHeader('request-id') ?? ''),
          method: req.method,
          path: req.originalUrl.slice(0, 1000),
          route,
          status: res.statusCode,
          durationMs: Math.min(2_147_483_647, Number((process.hrtime.bigint() - captured.started) / 1_000_000n)),
          idempotencyKey: header('idempotency-key'),
          replayed: String(res.getHeader('idempotent-replayed') ?? '') === 'true',
          errorType: error?.type ?? null,
          errorCode: error?.code ?? null,
          errorMessage: error?.message?.slice(0, 1000) ?? null,
          errorParam: error?.param ?? null,
          objectType,
          objectId,
          requestBody: req.method === 'GET' || req.method === 'HEAD' ? undefined : redactBody(req.body),
          responseBody: redactBody(captured.body),
          userAgent: header('user-agent'),
        },
      });
    } catch (failure) {
      this.logger.warn({ err: failure }, 'Could not record an API call');
    }
  }

  /** Deletes calls older than the retention period (the daily `webhooks-cleanup` job). */
  async purge(now = new Date()) {
    const { count } = await this.prisma.apiRequestLog.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - requestLogDays * 86_400_000) } } });
    return { request_logs_deleted: count };
  }

  async list(
    resellerId: string,
    mode: LedgerMode,
    query: { outcome?: 'succeeded' | 'failed'; method?: string; q?: string; api_key_id?: string; object_id?: string; limit?: number; starting_after?: string },
  ) {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const and: Prisma.ApiRequestLogWhereInput[] = [{ resellerId, mode }];
    if (query.outcome === 'succeeded') and.push({ status: { lt: 400 } });
    if (query.outcome === 'failed') and.push({ status: { gte: 400 } });
    if (query.method) and.push({ method: query.method.toUpperCase() });
    if (query.api_key_id) and.push({ apiKeyId: query.api_key_id });
    if (query.object_id) and.push({ OR: [{ objectId: query.object_id }, { path: { contains: query.object_id } }] });
    const q = query.q?.trim();
    if (q) {
      and.push({
        OR: [
          { path: { contains: q, mode: 'insensitive' } },
          { requestId: q },
          { idempotencyKey: q },
          { objectId: q },
          { errorCode: { contains: q, mode: 'insensitive' } },
          { errorMessage: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (query.starting_after) {
      const after = await this.prisma.apiRequestLog.findFirst({ where: { id: query.starting_after, resellerId, mode }, select: { createdAt: true, id: true } });
      if (after) and.push({ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] });
    }
    const where: Prisma.ApiRequestLogWhereInput = { AND: and };
    const rows = await this.prisma.apiRequestLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1 });
    return { object: 'list' as const, logging: 'sandbox_only' as const, retention_days: requestLogDays, data: rows.slice(0, limit).map(row => this.summary(row)), has_more: rows.length > limit };
  }

  async get(resellerId: string, mode: LedgerMode, id: string) {
    const log = await this.prisma.apiRequestLog.findFirst({ where: { id, resellerId, mode } });
    if (!log) throw new ApiError(404, 'not_found_error', 'resource_missing', 'No such API call.', 'id');
    const keyName = log.apiKeyId ? (await this.prisma.apiKey.findFirst({ where: { id: log.apiKeyId, resellerId }, select: { name: true, prefix: true } })) : null;

    const sameKey = log.idempotencyKey
      ? await this.prisma.apiRequestLog.findMany({ where: { resellerId, mode, idempotencyKey: log.idempotencyKey, id: { not: log.id } }, orderBy: { createdAt: 'asc' }, take: 20 })
      : [];
    const objectId = log.objectId ?? this.idInPath(log.path);
    const sameObject = objectId
      ? await this.prisma.apiRequestLog.findMany({
          where: { resellerId, mode, id: { not: log.id }, OR: [{ objectId }, { path: { contains: objectId } }] },
          orderBy: { createdAt: 'asc' },
          take: 30,
        })
      : [];

    return {
      ...this.summary(log),
      api_key: log.apiKeyId ? { id: log.apiKeyId, name: keyName?.name ?? null, prefix: keyName?.prefix ?? null } : null,
      user_agent: log.userAgent,
      idempotency_key: log.idempotencyKey,
      request_body: log.requestBody,
      response_body: log.responseBody,
      explanation: explainRequest(log),
      retries: sameKey.map(row => this.summary(row)),
      related: sameObject.map(row => this.summary(row)),
      trace: objectId ? await this.trace(resellerId, mode, objectId, log.objectType) : null,
    };
  }

  /** What happened to the object the call created or read: an order's steps, and the events and webhooks it caused. */
  private async trace(resellerId: string, mode: LedgerMode, objectId: string, objectType: string | null) {
    if (!/^[0-9a-f-]{36}$/i.test(objectId)) return null;
    const order =
      !objectType || objectType === 'order' ? await this.prisma.order.findFirst({ where: { id: objectId, resellerId, mode }, include: { attempts: { orderBy: { createdAt: 'asc' } }, product: { select: { name: true } } } }) : null;
    const events = await this.prisma.event.findMany({
      where: { resellerId, mode, endpointId: null, payload: { contains: objectId } },
      orderBy: { createdAt: 'asc' },
      take: 30,
      include: { deliveries: { include: { endpoint: { select: { id: true, url: true } } } } },
    });
    return {
      object_id: objectId,
      order: order
        ? {
            id: order.id,
            product: order.product.name,
            status: order.status,
            simulate: order.simulate,
            failure_reason: order.failureReason,
            created_at: order.createdAt.toISOString(),
            completed_at: order.completedAt?.toISOString() ?? null,
            // The steps, never the supplier: in the sandbox nothing reaches one.
            steps: order.attempts.map(attempt => ({ action: attempt.action, outcome: attempt.outcome, at: attempt.createdAt.toISOString() })),
          }
        : null,
      events: events.map(event => ({
        id: event.id,
        type: event.type,
        created_at: event.createdAt.toISOString(),
        deliveries: event.deliveries.map(delivery => ({
          endpoint_id: delivery.endpoint.id,
          url: delivery.endpoint.url,
          status: delivery.status,
          attempts: delivery.attempts,
          last_response_status: delivery.lastResponseStatus,
          last_error: delivery.lastError,
          last_attempt_at: delivery.lastAttemptAt?.toISOString() ?? null,
        })),
      })),
    };
  }

  private idInPath(path: string) {
    return path.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? null;
  }

  summary(log: ApiRequestLog) {
    return {
      object: 'api_request' as const,
      id: log.id,
      request_id: log.requestId,
      created_at: log.createdAt.toISOString(),
      method: log.method,
      path: log.path,
      route: log.route,
      status: log.status,
      outcome: log.status < 400 ? ('succeeded' as const) : ('failed' as const),
      duration_ms: log.durationMs,
      via: log.via as 'api_key' | 'docs_token',
      api_key_id: log.apiKeyId,
      store_id: log.storeId,
      replayed: log.replayed,
      error: log.errorCode ? { type: log.errorType, code: log.errorCode, message: log.errorMessage, param: log.errorParam } : null,
      object_type: log.objectType,
      object_id: log.objectId,
    };
  }

  /** The figures the Developers overview and the home dashboard show: sandbox calls in the period, by day and error. */
  async stats(resellerId: string, since: Date, days: number) {
    const where = { resellerId, mode: 'test' as LedgerMode, createdAt: { gte: since } };
    const [total, failed, errors, durations, perDay, routes, last] = await Promise.all([
      this.prisma.apiRequestLog.count({ where }),
      this.prisma.apiRequestLog.count({ where: { ...where, status: { gte: 400 } } }),
      this.prisma.apiRequestLog.groupBy({ by: ['errorCode'], where: { ...where, status: { gte: 400 } }, _count: { _all: true }, orderBy: { _count: { errorCode: 'desc' } }, take: 6 }),
      this.prisma.$queryRaw<Array<{ avg: number | null; p95: number | null }>>`
        SELECT avg(duration_ms)::float AS avg, percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)::float AS p95
        FROM api_request_logs WHERE reseller_id = ${resellerId}::uuid AND mode = 'test' AND created_at >= ${since}`,
      this.prisma.$queryRaw<Array<{ day: Date; total: bigint; failed: bigint }>>`
        SELECT date_trunc('day', created_at AT TIME ZONE 'UTC') AS day, count(*)::bigint AS total, count(*) FILTER (WHERE status >= 400)::bigint AS failed
        FROM api_request_logs WHERE reseller_id = ${resellerId}::uuid AND mode = 'test' AND created_at >= ${since} GROUP BY 1`,
      this.prisma.$queryRaw<Array<{ route: string; total: bigint; failed: bigint }>>`
        SELECT method || ' ' || coalesce(route, path) AS route, count(*)::bigint AS total, count(*) FILTER (WHERE status >= 400)::bigint AS failed
        FROM api_request_logs WHERE reseller_id = ${resellerId}::uuid AND mode = 'test' AND created_at >= ${since}
        GROUP BY 1 ORDER BY 2 DESC LIMIT 6`,
      this.prisma.apiRequestLog.findFirst({ where: { resellerId, mode: 'test' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, status: true } }),
    ]);
    const dayKey = (value: Date) => new Date(value).toISOString().slice(0, 10);
    return {
      total,
      succeeded: total - failed,
      failed,
      success_rate: total ? Math.round(((total - failed) / total) * 1000) / 10 : null,
      avg_ms: durations[0]?.avg === null || durations[0]?.avg === undefined ? null : Math.round(durations[0].avg),
      p95_ms: durations[0]?.p95 === null || durations[0]?.p95 === undefined ? null : Math.round(durations[0].p95),
      last_at: last?.createdAt.toISOString() ?? null,
      last_status: last?.status ?? null,
      top_errors: errors.filter(row => row.errorCode).map(row => ({ code: row.errorCode as string, count: row._count._all })),
      top_routes: routes.map(row => ({ route: row.route, total: Number(row.total), failed: Number(row.failed) })),
      series: Array.from({ length: days }, (_, index) => {
        const day = new Date(since.getTime() + index * 86_400_000).toISOString().slice(0, 10);
        const row = perDay.find(item => dayKey(item.day) === day);
        return { day, total: Number(row?.total ?? 0), failed: Number(row?.failed ?? 0) };
      }),
    };
  }
}
