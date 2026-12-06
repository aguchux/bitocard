import { HttpStatus, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { defaultGuides, type GuideCheck, type GuideContent, type GuideKey, guideChecks, guideKeys, guideSchema, guideStepSchema, type GuideStep } from './content.js';

export const apiUrl = 'https://api.bitocard.com';
export const docsUrl = 'https://docs.bitocard.com';

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such guide.');

export const isGuideKey = (key: string): key is GuideKey => (guideKeys as readonly string[]).includes(key);

/** The first problem zod found, as BitoCard's error with its field (`steps[2].title`). */
export function guideInvalid(error: z.ZodError) {
  const issue = error.issues[0];
  const param = issue.path.reduce<string>((path, part) => (typeof part === 'number' ? `${path}[${part}]` : path ? `${path}.${String(part)}` : String(part)), '');
  return new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'guide_invalid', `${param ? `${param}: ` : ''}${issue.message}`, param || undefined);
}

export type GuideEdit =
  | { action: 'update'; step_id: string; step: Partial<GuideStep> }
  | { action: 'add'; after_step_id?: string | null; step: GuideStep }
  | { action: 'remove'; step_id: string }
  | { action: 'intro'; title?: string; intro?: string };

/**
 * SHQ's implementation guides (`content.ts`): what each reseller sees, with their own progress, and the admins' and
 * Helen's editing. A guide has a published version (or BitoCard's default until one is published) and at most one
 * draft. Admins save and publish drafts; Helen only drafts (`helenEdit`), and an admin publishes or discards it.
 */
@Injectable()
export class GuidesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** What resellers see: the published version, else the default. */
  async content(key: GuideKey): Promise<{ content: GuideContent; version: number; updatedAt: Date | null }> {
    const row = await this.prisma.implementationGuide.findUnique({ where: { key } });
    const parsed = row?.published ? guideSchema.safeParse(row.published) : null;
    if (row && parsed?.success) return { content: parsed.data, version: row.version, updatedAt: row.publishedAt };
    return { content: defaultGuides[key], version: 0, updatedAt: null };
  }

  /** Both guides for SHQ's menu, each with how many of its checked steps the account has done. */
  async list(resellerId: string) {
    const checks = await this.checks(resellerId);
    const data = await Promise.all(
      guideKeys.map(async key => {
        const { content, version, updatedAt } = await this.content(key);
        const tracked = content.steps.filter(step => step.checks.length);
        return {
          object: 'implementation_guide' as const,
          key,
          title: content.title,
          intro: content.intro,
          version,
          updated_at: updatedAt?.toISOString() ?? null,
          steps: content.steps.length,
          tracked: tracked.length,
          done: tracked.filter(step => step.checks.every(check => checks[check])).length,
        };
      }),
    );
    return { object: 'list' as const, data };
  }

  /** One guide with the account's checks and the values SHQ fills its placeholders with. */
  async forReseller(resellerId: string, key: string) {
    if (!isGuideKey(key)) throw notFound();
    const [{ content, version, updatedAt }, checks, context] = await Promise.all([this.content(key), this.checks(resellerId), this.context(resellerId)]);
    return { object: 'implementation_guide' as const, key, version, updated_at: updatedAt?.toISOString() ?? null, ...content, checks, context };
  }

  /** Every check, true or false, from the account's own records (both modes where it matters). */
  async checks(resellerId: string): Promise<Record<GuideCheck, boolean>> {
    const p = this.prisma;
    const any = async (count: Promise<number>) => (await count) > 0;
    const funded = async (mode: 'test' | 'live') =>
      (await any(p.ledgerAccount.count({ where: { resellerId, mode, kind: { in: ['reseller_funding', 'reseller_earnings'] }, balanceMinor: { gt: 0 } } }))) ||
      (await any(p.order.count({ where: { resellerId, mode } })));
    const reseller = await p.reseller.findUnique({ where: { id: resellerId }, select: { verifiedAt: true, status: true } });
    const [testKey, liveKey, testCall, testOrder, endpoint, delivered, sandboxFunded, liveFunded, store, design, listed, priced, published, live, domain] = await Promise.all([
      any(p.apiKey.count({ where: { resellerId, mode: 'test', revokedAt: null } })),
      any(p.apiKey.count({ where: { resellerId, mode: 'live', revokedAt: null } })),
      (async () => (await any(p.apiRequestLog.count({ where: { resellerId, mode: 'test' } }))) || (await any(p.apiKey.count({ where: { resellerId, mode: 'test', lastUsedAt: { not: null } } }))))(),
      any(p.order.count({ where: { resellerId, mode: 'test' } })),
      any(p.webhookEndpoint.count({ where: { resellerId, mode: 'test', status: 'enabled' } })),
      any(p.webhookDelivery.count({ where: { status: 'succeeded', endpoint: { resellerId, mode: 'test' } } })),
      funded('test'),
      funded('live'),
      any(p.store.count({ where: { resellerId } })),
      any(p.store.count({ where: { resellerId, homePublishedAt: { not: null } } })),
      any(p.resellerListing.count({ where: { resellerId } })),
      any(p.resellerMarkup.count({ where: { resellerId } })),
      any(p.store.count({ where: { resellerId, status: 'published' } })),
      any(p.store.count({ where: { resellerId, status: 'published', checkoutMode: 'live' } })),
      any(p.storeDomain.count({ where: { resellerId, status: 'active' } })),
    ]);
    return {
      identity_verified: Boolean(reseller?.verifiedAt),
      test_key: testKey,
      test_call: testCall,
      sandbox_funded: sandboxFunded,
      test_order: testOrder,
      webhook_endpoint: endpoint,
      webhook_delivered: delivered,
      live_active: reseller?.status === 'active',
      live_key: liveKey,
      live_funded: liveFunded,
      store_created: store,
      design_published: design,
      products_listed: listed,
      prices_set: priced,
      store_published: published,
      checkout_live: live,
      domain_connected: domain,
    };
  }

  /** The reseller's own values for {{placeholders}}: their store's address, currency, country and name. */
  async context(resellerId: string) {
    const reseller = await this.prisma.reseller.findUnique({ where: { id: resellerId }, select: { name: true, country: true } });
    const stores = await this.prisma.store.findMany({
      where: { resellerId },
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      select: { subdomain: true, status: true, domains: { where: { status: 'active', primary: true }, select: { name: true }, take: 1 } },
    });
    const store = stores.find(item => item.status === 'published') ?? stores[0];
    const currency = reseller?.country ? (await this.prisma.country.findUnique({ where: { code: reseller.country }, select: { currency: true } }))?.currency : null;
    return {
      api_url: apiUrl,
      docs_url: docsUrl,
      store_url: store ? `https://${store.domains[0]?.name ?? `${store.subdomain}.bitocard.com`}` : 'https://yourname.bitocard.com',
      subdomain: store?.subdomain ?? 'yourname',
      currency: currency ?? 'USD',
      country: reseller?.country ?? 'NG',
      business: reseller?.name ?? 'Your business',
    };
  }

  // Admins (Helen > Implementation guides).

  async adminList() {
    const rows = await this.prisma.implementationGuide.findMany();
    return {
      object: 'list' as const,
      data: await Promise.all(
        guideKeys.map(async key => {
          const row = rows.find(item => item.key === key);
          const { content, version, updatedAt } = await this.content(key);
          return { object: 'implementation_guide' as const, key, title: content.title, version, published_at: updatedAt?.toISOString() ?? null, steps: content.steps.length, default: version === 0, draft: row?.draft ? { by: row.draftBy, updated_at: row.draftUpdatedAt?.toISOString() ?? null } : null };
        }),
      ),
    };
  }

  async adminGet(key: string) {
    if (!isGuideKey(key)) throw notFound();
    const [row, published, versions] = await Promise.all([
      this.prisma.implementationGuide.findUnique({ where: { key } }),
      this.content(key),
      this.prisma.implementationGuideVersion.findMany({ where: { key }, orderBy: { version: 'desc' }, take: 30, select: { version: true, publishedAt: true, publishedById: true, note: true } }),
    ]);
    const draft = row?.draft ? guideSchema.safeParse(row.draft) : null;
    return {
      object: 'implementation_guide' as const,
      key,
      version: published.version,
      published_at: published.updatedAt?.toISOString() ?? null,
      default: published.version === 0,
      published: published.content,
      draft: draft?.success ? { content: draft.data, by: row!.draftBy, by_id: row!.draftById, note: row!.draftNote, updated_at: row!.draftUpdatedAt?.toISOString() ?? null } : null,
      versions: versions.map(item => ({ version: item.version, published_at: item.publishedAt.toISOString(), published_by_id: item.publishedById, note: item.note })),
      checks: Object.entries(guideChecks).map(([check, label]) => ({ key: check, label })),
    };
  }

  /** Saves the admin's draft (the whole guide, checked). */
  async saveDraft(actorId: string | null, key: string, input: { content: unknown; note?: string | null }) {
    if (!isGuideKey(key)) throw notFound();
    const parsed = guideSchema.safeParse(input.content);
    if (!parsed.success) throw guideInvalid(parsed.error);
    await this.writeDraft(key, parsed.data, { by: 'admin', byId: actorId, note: input.note?.trim() || null });
    await this.audit.record({ actorId, action: 'guide.draft_saved', targetType: 'implementation_guide', targetId: key });
    return this.adminGet(key);
  }

  async discardDraft(actorId: string | null, key: string) {
    if (!isGuideKey(key)) throw notFound();
    await this.prisma.implementationGuide.updateMany({ where: { key }, data: { draft: Prisma.DbNull, draftBy: null, draftById: null, draftNote: null, draftUpdatedAt: null } });
    await this.audit.record({ actorId, action: 'guide.draft_discarded', targetType: 'implementation_guide', targetId: key });
    return this.adminGet(key);
  }

  /** Publishes the draft as the next version: resellers see it at once. */
  async publish(actorId: string | null, key: string, input: { note?: string | null } = {}) {
    if (!isGuideKey(key)) throw notFound();
    const row = await this.prisma.implementationGuide.findUnique({ where: { key } });
    if (!row?.draft) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'no_draft', 'There is no draft to publish.');
    const parsed = guideSchema.safeParse(row.draft);
    if (!parsed.success) throw guideInvalid(parsed.error);
    const version = row.version + 1;
    const now = new Date();
    const note = input.note?.trim() || row.draftNote;
    await this.prisma.$transaction([
      this.prisma.implementationGuide.update({ where: { key }, data: { published: parsed.data, version, publishedAt: now, publishedById: actorId, draft: Prisma.DbNull, draftBy: null, draftById: null, draftNote: null, draftUpdatedAt: null } }),
      this.prisma.implementationGuideVersion.create({ data: { key, version, content: parsed.data, publishedAt: now, publishedById: actorId, note, draftBy: row.draftBy } }),
    ]);
    await this.audit.record({ actorId, action: 'guide.published', targetType: 'implementation_guide', targetId: key, after: { version, drafted_by: row.draftBy, note } });
    return this.adminGet(key);
  }

  /** A published version (or BitoCard's default, version 0) back into the draft, to check and publish again. */
  async restore(actorId: string | null, key: string, version: number) {
    if (!isGuideKey(key)) throw notFound();
    let content: GuideContent = defaultGuides[key];
    if (version > 0) {
      const row = await this.prisma.implementationGuideVersion.findUnique({ where: { key_version: { key, version } } });
      const parsed = row ? guideSchema.safeParse(row.content) : null;
      if (!parsed?.success) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such version.');
      content = parsed.data;
    }
    await this.writeDraft(key, content, { by: 'admin', byId: actorId, note: version ? `Restored from version ${version}.` : 'BitoCard’s default guide.' });
    await this.audit.record({ actorId, action: 'guide.version_restored', targetType: 'implementation_guide', targetId: key, after: { version } });
    return this.adminGet(key);
  }

  private async writeDraft(key: GuideKey, content: GuideContent, by: { by: 'admin' | 'helen'; byId: string | null; note: string | null }) {
    const data = { draft: content, draftBy: by.by, draftById: by.byId, draftNote: by.note, draftUpdatedAt: new Date() };
    await this.prisma.implementationGuide.upsert({ where: { key }, create: { key, ...data }, update: data });
  }

  // Helen.

  /** The guide as Helen reads it: the draft when there is one (she edits that), else the published version. */
  async helenRead(key: string) {
    if (!isGuideKey(key)) return `There is no guide called ${key}. The guides are: ${guideKeys.join(', ')}.`;
    const row = await this.prisma.implementationGuide.findUnique({ where: { key } });
    const draft = row?.draft ? guideSchema.safeParse(row.draft) : null;
    const { content, version } = draft?.success ? { content: draft.data, version: row!.version } : await this.content(key);
    const which = draft?.success ? `the draft (by ${row!.draftBy ?? 'an admin'}, not published yet; published is version ${version})` : `published version ${version}${version === 0 ? ' (BitoCard’s default)' : ''}`;
    const steps = content.steps.map((s, index) => [
      `${index + 1}. [${s.id}] ${s.title}: ${s.summary}`,
      `   body: ${s.body.replace(/\n/g, ' / ')}`,
      s.screen ? `   screen: ${s.screen.label} (${s.screen.path})` : '',
      s.shows.length ? `   shows: ${s.shows.join(' | ')}` : '',
      s.code.length ? `   code: ${s.code.map(sample => `${sample.label} (${sample.language}, ${sample.code.length} characters)`).join(', ')}` : '',
      s.tips.length ? `   tips: ${s.tips.join(' | ')}` : '',
      s.links.length ? `   links: ${s.links.map(link => `${link.label} ${link.href}`).join(', ')}` : '',
      s.checks.length ? `   checks: ${s.checks.join(', ')}` : '',
    ].filter(Boolean).join('\n'));
    return `Guide "${key}": ${content.title}. Showing ${which}.\nIntro: ${content.intro}\nSteps:\n${steps.join('\n')}\nChecks you may use: ${Object.keys(guideChecks).join(', ')}. Placeholders: {{api_url}}, {{docs_url}}, {{store_url}}, {{subdomain}}, {{currency}}, {{country}}, {{business}}.`;
  }

  /** Helen's one change to a guide's draft (started from the published version): checked, saved, never published. */
  async helenEdit(key: string, edit: GuideEdit, note: string) {
    if (!isGuideKey(key)) return `There is no guide called ${key}.`;
    const row = await this.prisma.implementationGuide.findUnique({ where: { key } });
    const draft = row?.draft ? guideSchema.safeParse(row.draft) : null;
    const base = draft?.success ? draft.data : (await this.content(key)).content;
    const steps = [...base.steps];
    let next: GuideContent;
    if (edit.action === 'intro') next = { ...base, title: edit.title ?? base.title, intro: edit.intro ?? base.intro };
    else if (edit.action === 'remove') {
      const at = steps.findIndex(item => item.id === edit.step_id);
      if (at < 0) return `No step ${edit.step_id} in the ${key} guide.`;
      steps.splice(at, 1);
      next = { ...base, steps };
    } else if (edit.action === 'update') {
      const at = steps.findIndex(item => item.id === edit.step_id);
      if (at < 0) return `No step ${edit.step_id} in the ${key} guide.`;
      steps[at] = { ...steps[at], ...edit.step, id: steps[at].id };
      next = { ...base, steps };
    } else {
      const parsedStep = guideStepSchema.safeParse(edit.step);
      if (!parsedStep.success) return `The new step is not valid: ${guideInvalid(parsedStep.error).message}`;
      const at = edit.after_step_id ? steps.findIndex(item => item.id === edit.after_step_id) : steps.length - 1;
      if (edit.after_step_id && at < 0) return `No step ${edit.after_step_id} to add after.`;
      steps.splice(at + 1, 0, parsedStep.data);
      next = { ...base, steps };
    }
    const parsed = guideSchema.safeParse(next);
    if (!parsed.success) return `That change was not saved: ${guideInvalid(parsed.error).message}`;
    const notes = [draft?.success && row?.draftBy === 'helen' ? row.draftNote : null, note.trim().slice(0, 300) || null].filter(Boolean).join(' ').slice(0, 1000);
    await this.writeDraft(key, parsed.data, { by: 'helen', byId: null, note: notes || null });
    await this.audit.record({ actorId: null, action: 'guide.draft_saved', targetType: 'implementation_guide', targetId: key, after: { by: 'helen', action: edit.action } });
    return `Saved to the ${key} guide’s draft (not published). An admin reviews and publishes it on Helen > Implementation guides (/helen/guides/${key}).`;
  }
}
