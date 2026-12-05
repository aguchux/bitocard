import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { PrismaService } from '../database/prisma.service.js';
import type { EmailDomain, Prisma } from '../generated/prisma/client.js';
import { blockedEmailHash } from './blocked-email.js';
import { popularDisposableDomains } from './popular.js';

const popular = new Set<string>(popularDisposableDomains);

const domainPattern = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/** The domain of an address (or of a typed domain, `@mail.com` too), lower case, without a trailing dot. */
export function emailDomain(raw: string) {
  const at = raw.lastIndexOf('@');
  return (at === -1 ? raw : raw.slice(at + 1)).trim().toLowerCase().replace(/\.+$/, '');
}

/** The domain and every parent with at least two labels: `a.b.mailinator.com` → itself, `b.mailinator.com`, `mailinator.com`. */
export function domainCandidates(domain: string) {
  const labels = domain.split('.').filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'));
  return out;
}

/** The domains a public list names: one a line, `#` comments and blanks ignored, anything not a domain left out. */
export function parseDomainList(text: string) {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const value = line.replace(/#.*/, '').trim().toLowerCase();
    if (value && domainPattern.test(value)) out.add(value);
  }
  return [...out];
}

export const emailDomainBlocked = (param = 'email') =>
  new ApiError(
    HttpStatus.BAD_REQUEST,
    'invalid_request_error',
    'email_domain_blocked',
    'We do not accept addresses from this email provider. Use a permanent address, such as your personal or work email.',
    param,
  );

const invalidDomain = () => new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'Enter a domain such as mailinator.com.', 'domain');
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such email domain.');

export type EmailDomainFilter = {
  q?: string;
  status?: 'blocked' | 'allowed';
  popular?: boolean;
  source?: 'list' | 'admin';
  limit?: number;
  offset?: number;
};

export type BulkInput = { blocked: boolean; domains?: string[]; all?: boolean; q?: string; status?: 'blocked' | 'allowed'; popular?: boolean; source?: 'list' | 'admin'; note?: string };

const present = (row: EmailDomain) => ({
  object: 'email_domain' as const,
  domain: row.domain,
  source: row.source as 'list' | 'admin',
  popular: row.popular,
  blocked: row.blocked,
  blocked_at: row.blockedAt?.toISOString() ?? null,
  note: row.note,
  created_at: row.createdAt.toISOString(),
  updated_at: row.updatedAt.toISOString(),
});

/**
 * The library of throwaway email domains (mailinator.com, yopmail.com, dropmail.me…): seeded from a public list and
 * refreshed from it weekly. The best-known providers are blocked by default, every other domain allowed until an admin
 * blocks it. A blocked domain, or any subdomain of it, cannot sign up for a reseller or customer account, or be added to an account.
 */
@Injectable()
export class EmailDomainsService {
  private readonly logger = new Logger('EmailDomains');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The blocked domain an address falls under, or null. */
  async blockedDomain(email: string) {
    const candidates = domainCandidates(emailDomain(email));
    if (!candidates.length) return null;
    const row = await this.prisma.emailDomain.findFirst({ where: { domain: { in: candidates }, blocked: true }, select: { domain: true } });
    return row?.domain ?? null;
  }

  /** Refuses an address on a blocked domain (`email_domain_blocked`). */
  async assertAllowed(email: string, param = 'email') {
    if (await this.blockedDomain(email)) throw emailDomainBlocked(param);
    // An address an admin blocked (Helen > Suspicious accounts) can never sign up, sign in or be added again.
    if (await this.prisma.blockedEmail.findUnique({ where: { emailHash: blockedEmailHash(this.config, email) } })) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'email_blocked', 'This email address cannot be used. Contact support if you think this is a mistake.', param);
    }
  }

  private where(filter: Omit<EmailDomainFilter, 'limit' | 'offset'>): Prisma.EmailDomainWhereInput {
    const q = filter.q ? emailDomain(filter.q) : '';
    return {
      ...(q ? { domain: { contains: q } } : {}),
      ...(filter.status ? { blocked: filter.status === 'blocked' } : {}),
      ...(filter.popular ? { popular: true } : {}),
      ...(filter.source ? { source: filter.source } : {}),
    };
  }

  async list(filter: EmailDomainFilter) {
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
    const offset = Math.max(filter.offset ?? 0, 0);
    const where = this.where(filter);
    const [rows, matched, total, blocked, popular, admin] = await Promise.all([
      this.prisma.emailDomain.findMany({ where, orderBy: [{ blocked: 'desc' }, { popular: 'desc' }, { domain: 'asc' }], take: limit, skip: offset }),
      this.prisma.emailDomain.count({ where }),
      this.prisma.emailDomain.count(),
      this.prisma.emailDomain.count({ where: { blocked: true } }),
      this.prisma.emailDomain.count({ where: { popular: true } }),
      this.prisma.emailDomain.count({ where: { source: 'admin' } }),
    ]);
    return {
      object: 'list' as const,
      data: rows.map(present),
      matched,
      has_more: offset + rows.length < matched,
      counts: { total, blocked, allowed: total - blocked, popular, admin },
    };
  }

  /** Adds a domain by hand (blocked unless asked otherwise); one already in the library is updated instead. */
  async add(actorId: string | null, input: { domain: string; blocked?: boolean; note?: string }) {
    const domain = emailDomain(input.domain);
    if (!domainPattern.test(domain)) throw invalidDomain();
    const blocked = input.blocked ?? true;
    const existing = await this.prisma.emailDomain.findUnique({ where: { domain } });
    if (existing) return this.update(actorId, domain, { blocked, note: input.note });
    const row = await this.prisma.emailDomain.create({
      data: { domain, source: 'admin', blocked, blockedAt: blocked ? new Date() : null, blockedById: blocked ? actorId : null, note: input.note?.trim() || null },
    });
    await this.audit.record({ actorId, action: 'email_domain.added', targetType: 'email_domain', targetId: domain, before: null, after: { blocked, note: row.note } });
    return present(row);
  }

  async update(actorId: string | null, raw: string, input: { blocked?: boolean; note?: string | null }) {
    const domain = emailDomain(raw);
    const row = await this.prisma.emailDomain.findUnique({ where: { domain } });
    if (!row) throw notFound();
    const data: Prisma.EmailDomainUpdateInput = {};
    if (input.blocked !== undefined && input.blocked !== row.blocked) {
      data.blocked = input.blocked;
      data.blockedAt = input.blocked ? new Date() : null;
      data.blockedById = input.blocked ? actorId : null;
    }
    if (input.note !== undefined) data.note = input.note?.trim() || null;
    if (!Object.keys(data).length) return present(row);
    const saved = await this.prisma.emailDomain.update({ where: { domain }, data });
    const action = data.blocked === undefined ? 'email_domain.updated' : data.blocked ? 'email_domain.blocked' : 'email_domain.unblocked';
    await this.audit.record({ actorId, action, targetType: 'email_domain', targetId: domain, before: { blocked: row.blocked, note: row.note }, after: { blocked: saved.blocked, note: saved.note } });
    return present(saved);
  }

  /** Removes a domain an admin added; listed ones stay (unblock them instead), or the next refresh would bring them back. */
  async remove(actorId: string | null, raw: string) {
    const domain = emailDomain(raw);
    const row = await this.prisma.emailDomain.findUnique({ where: { domain } });
    if (!row) throw notFound();
    if (row.source !== 'admin') {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'listed_domain', 'Domains from the public list cannot be removed. Allow it instead.', 'domain');
    }
    await this.prisma.emailDomain.delete({ where: { domain } });
    await this.audit.record({ actorId, action: 'email_domain.removed', targetType: 'email_domain', targetId: domain, before: { blocked: row.blocked, note: row.note }, after: null });
    return { object: 'email_domain' as const, domain, deleted: true as const };
  }

  /** Blocks or allows many at once: the domains named (up to 500), or every domain matching a filter (`all` for every one). */
  async bulk(actorId: string | null, input: BulkInput) {
    let where: Prisma.EmailDomainWhereInput;
    if (input.domains?.length) {
      where = { domain: { in: [...new Set(input.domains.map(emailDomain))] } };
    } else if (input.all || input.q || input.status || input.popular || input.source) {
      where = this.where(input);
    } else {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Name the domains, a filter, or all.', 'domains');
    }
    const { count } = await this.prisma.emailDomain.updateMany({
      where: { AND: [where, { blocked: !input.blocked }] },
      data: { blocked: input.blocked, blockedAt: input.blocked ? new Date() : null, blockedById: input.blocked ? actorId : null },
    });
    await this.audit.record({
      actorId,
      action: input.blocked ? 'email_domains.bulk_blocked' : 'email_domains.bulk_unblocked',
      targetType: 'email_domain',
      targetId: 'bulk',
      before: null,
      after: { changed: count, domains: input.domains?.slice(0, 50) ?? null, all: input.all ?? false, q: input.q ?? null, status: input.status ?? null, popular: input.popular ?? false, source: input.source ?? null },
    });
    return { object: 'email_domain_bulk' as const, blocked: input.blocked, changed: count };
  }

  /**
   * Reads the public list again and adds the domains it names that the library does not have yet, allowed (the
   * popular ones blocked). Never
   * removes or unblocks anything, so a domain dropped from the list stays as the admins left it.
   */
  async refresh(actorId: string | null = null) {
    const url = this.config.DISPOSABLE_EMAIL_LIST_URL;
    let text: string;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'follow' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      text = await response.text();
    } catch (error) {
      this.logger.warn({ err: error }, 'Could not read the disposable email list');
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'list_unavailable', 'The list of disposable email domains could not be read. Try again later.');
    }
    const domains = parseDomainList(text);
    let added = 0;
    for (let i = 0; i < domains.length; i += 1000) {
      // The best-known throwaway providers arrive blocked, as they were seeded; the rest allowed.
      const now = new Date();
      const data = domains.slice(i, i + 1000).map(domain => (popular.has(domain) ? { domain, popular: true, blocked: true, blockedAt: now, note: 'Blocked by default: a well-known throwaway provider.' } : { domain }));
      const result = await this.prisma.emailDomain.createMany({ data, skipDuplicates: true });
      added += result.count;
    }
    if (actorId || added) {
      await this.audit.record({ actorId, action: 'email_domains.refreshed', targetType: 'email_domain', targetId: 'list', before: null, after: { listed: domains.length, added } });
    }
    return { object: 'email_domain_refresh' as const, listed: domains.length, added };
  }
}
