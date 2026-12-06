import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { fingerprint, refsInQuery } from '../chunk.js';
import { guideSections, guidesRoot } from '../sources.js';
import { accountSources, type AccountDoc } from './account-sources.js';
import { scrubSuppliers, supplierPattern, supplierTerms } from './scrub.js';

/** Rows read per source in one sync, and the time one sync may take before Helen answers with what she has. */
const batch = 200;
const syncBudgetMs = 4000;
/** An account asked again within this is not synced again. */
const freshMs = 30_000;
/** Where the public API documentation is (apps/docs/content, copied into the API's image). */
const docsDir = () => process.env.HELEN_DOCS_DIR || join(guidesRoot(), 'apps', 'docs', 'content');
const docsKind = 'docs';
/** The shared documentation's fingerprint lives on Helen's own sources table. */
const docsMarker = 'shq_docs';

export type AccountHit = { source: string; source_id: string; title: string; body: string; link: string | null; mode: string | null; updated_at: string | null };

/**
 * Helen's index for SHQ (`helen_account_chunks`): one reseller account's records, synced from that account only when
 * someone in it asks her, and the public reseller documentation (docs.bitocard.com's guides) shared by every account.
 * Searches never leave the account: every query names it. Separate from her admin index, which holds BitoCard's
 * suppliers, costs and every account.
 */
@Injectable()
export class HelenAccountIndex {
  private readonly logger = new Logger('HelenAccountIndex');
  private docsChecked = false;

  constructor(private readonly prisma: PrismaService) {}

  /** The supplier guard for an account: every supplier's name except those the reseller connected themselves. */
  async guard(resellerId: string) {
    const [suppliers, own] = await Promise.all([
      this.prisma.supplier.findMany({ select: { code: true, name: true } }),
      this.prisma.resellerConnection.findMany({ where: { resellerId, status: { in: ['active', 'pending_review', 'suspended'] } }, select: { integrationId: true } }),
    ]);
    return supplierPattern(supplierTerms(suppliers, own.map(row => row.integrationId)));
  }

  /** Brings the account's pieces up to date: changed records since each source's cursor, and the few re-read each time. */
  async sync(resellerId: string, options: { force?: boolean } = {}) {
    await this.syncDocs().catch(error => this.logger.warn({ err: error }, 'The reseller documentation could not be indexed'));
    const states = new Map((await this.prisma.helenAccountSync.findMany({ where: { resellerId } })).map(row => [row.source, row]));
    const now = Date.now();
    if (!options.force && accountSources.every(source => (states.get(source.kind)?.syncedAt.getTime() ?? 0) > now - freshMs)) return { written: 0, fresh: true };
    const pattern = await this.guard(resellerId);
    const deadline = now + syncBudgetMs;
    let written = 0;
    for (const source of accountSources) {
      if (Date.now() > deadline) break;
      try {
        let cursor = source.sync === 'cursor' ? (states.get(source.kind)?.cursorAt ?? null) : null;
        for (;;) {
          const docs = await source.load(this.prisma, resellerId, cursor, batch);
          for (const doc of docs) written += await this.write(resellerId, source.kind, this.clean(doc, pattern));
          if (source.sync === 'cursor' && docs.length) cursor = docs.reduce<Date | null>((latest, doc) => (doc.updatedAt && (!latest || doc.updatedAt > latest) ? doc.updatedAt : latest), cursor);
          if (source.sync === 'latest' || docs.length < batch || Date.now() > deadline) break;
        }
        await this.prisma.helenAccountSync.upsert({ where: { resellerId_source: { resellerId, source: source.kind } }, create: { resellerId, source: source.kind, cursorAt: cursor, syncedAt: new Date() }, update: { cursorAt: cursor, syncedAt: new Date() } });
      } catch (error) {
        this.logger.warn({ err: error, kind: source.kind }, 'An account source could not be synced');
      }
    }
    return { written, fresh: false };
  }

  /** The supplier guard over every word stored. */
  private clean(doc: AccountDoc, pattern: RegExp | null): AccountDoc {
    return { ...doc, title: scrubSuppliers(doc.title, pattern), parts: doc.parts.map(part => scrubSuppliers(part, pattern)) };
  }

  private async write(resellerId: string | null, kind: string, doc: AccountDoc) {
    let changed = 0;
    for (const [part, body] of doc.parts.entries()) {
      const title = part ? `${doc.title} (part ${part + 1})` : doc.title;
      const hash = fingerprint(title, body, doc.link, doc.mode);
      const values = Prisma.sql`(${resellerId}::uuid, ${doc.mode}, ${kind}, ${doc.sourceId}, ${part}, ${title}, ${body}, ${doc.link}, ${doc.refs}::text[], ${hash}, ${doc.updatedAt},
          setweight(to_tsvector('english', ${title}), 'A') || setweight(to_tsvector('english', ${body}), 'B'), now())`;
      const conflict = resellerId ? Prisma.sql`("reseller_id", "source", "source_id", "part") WHERE "reseller_id" IS NOT NULL` : Prisma.sql`("source", "source_id", "part") WHERE "reseller_id" IS NULL`;
      changed += await this.prisma.$executeRaw`
        INSERT INTO "helen_account_chunks" ("reseller_id", "mode", "source", "source_id", "part", "title", "body", "link", "refs", "hash", "source_updated_at", "search", "indexed_at")
        VALUES ${values}
        ON CONFLICT ${conflict} DO UPDATE SET
          "mode" = EXCLUDED."mode", "title" = EXCLUDED."title", "body" = EXCLUDED."body", "link" = EXCLUDED."link", "refs" = EXCLUDED."refs",
          "hash" = EXCLUDED."hash", "source_updated_at" = EXCLUDED."source_updated_at", "search" = EXCLUDED."search", "indexed_at" = now()
        WHERE "helen_account_chunks"."hash" <> EXCLUDED."hash" OR "helen_account_chunks"."refs" <> EXCLUDED."refs"`;
    }
    await this.prisma.helenAccountChunk.deleteMany({ where: { resellerId, source: kind, sourceId: doc.sourceId, part: { gte: doc.parts.length } } });
    return changed;
  }

  /** The public reseller documentation, indexed once per version (it changes only with a deploy). */
  private async syncDocs() {
    if (this.docsChecked) return;
    let files: string[] = [];
    try {
      files = readdirSync(docsDir()).filter(name => name.endsWith('.md')).sort();
    } catch {
      this.docsChecked = true;
      return;
    }
    const texts = files.map(name => readFileSync(join(docsDir(), name), 'utf8'));
    const hash = fingerprint(...files.map((name, n) => `${name}\n${texts[n]}`));
    const marker = await this.prisma.helenSource.findUnique({ where: { kind: docsMarker } });
    if (marker?.cursorId !== hash) {
      const seen = new Set<string>();
      for (const [n, name] of files.entries()) {
        const slug = name.replace(/\.md$/, '');
        for (const section of guideSections(join(docsDir(), name), texts[n], docsDir())) {
          seen.add(section.sourceId);
          await this.write(null, docsKind, { sourceId: section.sourceId, mode: null, title: section.title.replace(/^[^›]*›\s*/, `Docs: ${slug} › `), link: `https://docs.bitocard.com/guides/${slug}`, parts: section.parts, refs: [], updatedAt: null });
        }
      }
      await this.prisma.helenAccountChunk.deleteMany({ where: { resellerId: null, source: docsKind, sourceId: { notIn: [...seen] } } });
      await this.prisma.helenSource.upsert({ where: { kind: docsMarker }, create: { kind: docsMarker, cursorId: hash, lastRunAt: new Date() }, update: { cursorId: hash, lastRunAt: new Date() } });
    }
    this.docsChecked = true;
  }

  /**
   * Searches the account's own pieces and the shared documentation: exact identifiers first, then words, fused by
   * rank, at most two pieces of a record. `money: false` leaves out wallet records (roles that do not read the wallet).
   */
  async search(resellerId: string, query: string, options: { kinds?: string[]; money: boolean; limit?: number }): Promise<AccountHit[]> {
    const text = query.trim().slice(0, 500);
    if (!text) return [];
    const allowed = [docsKind, ...accountSources.filter(source => options.money || !source.money).map(source => source.kind)];
    const kinds = options.kinds?.length ? options.kinds.filter(kind => allowed.includes(kind)) : allowed;
    if (!kinds.length) return [];
    const limit = Math.min(Math.max(options.limit ?? 8, 1), 20);
    const filter = Prisma.sql`("reseller_id" = ${resellerId}::uuid OR "reseller_id" IS NULL) AND "source" = ANY(${kinds}::text[])`;
    type Row = { id: string; source: string; source_id: string; title: string; body: string; link: string | null; mode: string | null; source_updated_at: Date | null };
    const columns = Prisma.sql`"id", "source", "source_id", "title", "body", "link", "mode", "source_updated_at"`;
    const refs = refsInQuery(text);
    const exact = refs.length ? await this.prisma.$queryRaw<Row[]>`SELECT ${columns} FROM "helen_account_chunks" WHERE ("refs" && ${refs}::text[] OR lower("source_id") = ANY(${refs}::text[])) AND ${filter} ORDER BY "part" ASC LIMIT 20` : [];
    const words = await this.prisma.$queryRaw<Row[]>`
      SELECT ${columns} FROM "helen_account_chunks", (SELECT replace(plainto_tsquery('english', ${text})::text, '&', '|') AS q) AS terms
      WHERE terms.q <> '' AND "search" @@ to_tsquery('english', terms.q) AND ${filter}
      ORDER BY ts_rank_cd("search", to_tsquery('english', terms.q)) DESC, "source_updated_at" DESC NULLS LAST LIMIT 40`;
    const scores = new Map<string, { row: Row; score: number }>();
    const add = (rows: Row[], weight: number) =>
      rows.forEach((row, rank) => {
        const item = scores.get(row.id) ?? { row, score: 0 };
        item.score += weight / (60 + rank);
        scores.set(row.id, item);
      });
    add(exact, 10);
    add(words, 1);
    const perRecord = new Map<string, number>();
    const hits: AccountHit[] = [];
    for (const { row } of [...scores.values()].sort((a, b) => b.score - a.score)) {
      const key = `${row.source}:${row.source_id}`;
      if ((perRecord.get(key) ?? 0) >= 2) continue;
      perRecord.set(key, (perRecord.get(key) ?? 0) + 1);
      hits.push({ source: row.source, source_id: row.source_id, title: row.title, body: row.body, link: row.link, mode: row.mode, updated_at: row.source_updated_at?.toISOString() ?? null });
      if (hits.length >= limit) break;
    }
    return hits;
  }
}
