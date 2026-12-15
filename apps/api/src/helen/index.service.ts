import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { AiService } from '../support/ai/ai.service.js';
import { fingerprint, refsInQuery } from './chunk.js';
import { coverage } from './coverage.js';
import { guideSource, readGuides, recordSources, sourceFor, type HelenDoc, type HelenSource } from './sources.js';

/** One run of the `helen` job takes at most this long (the scheduler allows a few minutes). */
const runBudgetMs = 4 * 60_000;
/** Records read from a source at a time. */
const pageSize = 200;
/** Pieces embedded per call to the provider. */
const embedBatch = 64;
/** Rows without `updatedAt` are built again while they are this young (their status can still change). */
const recheckMs = 3 * 24 * 3600_000;
/** A source's records are checked for deletions about this often (deleted ones leave the index). */
const sweepEveryMs = 24 * 3600_000;
/** Only one run builds the index at a time: the lease a run holds (`helen_sources` row `_lease`). */
const leaseMs = 6 * 60_000;

export type SearchHit = { source: string; source_id: string; part: number; title: string; body: string; link: string | null; updated_at: string | null; score: number };

/** Admin roles to the database's array, or null for super admins (they read everything). */
const readable = (roles: readonly string[]) => (roles.includes('super_admin') ? null : roles.filter(role => role !== 'super_admin'));

/**
 * Helen's index (`helen_chunks`): BitoCard's records and guides as pieces of text, searched by full text (Postgres),
 * by exact identifier (`refs`) and, once an embedding model is set, by meaning (pgvector), the three fused by rank. The
 * `helen` job brings it up to date every 10 minutes: each source from where it got to, guides when they change, new
 * pieces embedded, deleted records removed. Every piece carries the admin roles that may read it.
 */
@Injectable()
export class HelenIndexService {
  private readonly logger = new Logger('HelenIndex');

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly integrations: IntegrationsService,
  ) {}

  /** The embedding model in use, or null (word search only): `HELEN_EMBEDDINGS` on BitoCard's OpenAI key. */
  embeddingModel(): string | null {
    const setting = String(this.integrations.config.HELEN_EMBEDDINGS ?? '').trim();
    if (!setting || setting === 'none') return null;
    const [provider, ...rest] = setting.split(':');
    const model = rest.join(':').trim();
    if (provider !== 'openai' || !model || !this.ai.hasBitocardKey('openai')) return null;
    return model;
  }

  // -- Building ----------------------------------------------------------------------------------------------------

  /** One run of the job: every source, then embeddings, then one source's deletions. Safe to run twice (a lease). */
  async run(budgetMs = runBudgetMs) {
    const deadline = Date.now() + budgetMs;
    if (!(await this.lease())) return { skipped: 'another run is building the index' };
    const report: Record<string, unknown> = {};
    try {
      report.guide = await this.indexGuides();
      for (const source of recordSources) {
        if (Date.now() > deadline) break;
        report[source.kind] = await this.indexSource(source, deadline);
      }
      report.embedded = await this.embedPending(deadline);
      report.swept = await this.sweepOne(deadline);
      return report;
    } finally {
      await this.prisma.helenSource.updateMany({ where: { kind: '_lease' }, data: { lastRunAt: null } });
    }
  }

  private async lease() {
    const now = new Date();
    await this.prisma.helenSource.upsert({ where: { kind: '_lease' }, create: { kind: '_lease' }, update: {} });
    const claimed = await this.prisma.helenSource.updateMany({ where: { kind: '_lease', OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(now.getTime() - leaseMs) } }] }, data: { lastRunAt: now } });
    return claimed.count === 1;
  }

  /** The guides, when they changed since the last run (their fingerprint): sections written, removed ones deleted. */
  async indexGuides() {
    const state = await this.prisma.helenSource.findUnique({ where: { kind: guideSource.kind } });
    let guides: ReturnType<typeof readGuides>;
    try {
      guides = readGuides();
    } catch (error) {
      await this.note(guideSource.kind, (error as Error).message);
      return { error: (error as Error).message };
    }
    if (state?.cursorId === guides.hash) return { unchanged: true };
    let written = 0;
    for (const doc of guides.docs) written += await this.write(guideSource.kind, guideSource.roles, doc);
    const ids = guides.docs.map(doc => doc.sourceId);
    const removed = await this.prisma.helenChunk.deleteMany({ where: { source: guideSource.kind, sourceId: { notIn: ids.length ? ids : ['-'] } } });
    await this.prisma.helenSource.upsert({ where: { kind: guideSource.kind }, create: { kind: guideSource.kind, cursorId: guides.hash, lastRunAt: new Date() }, update: { cursorId: guides.hash, lastRunAt: new Date(), lastError: null } });
    return { sections: guides.docs.length, written, removed: removed.count };
  }

  /** A source's records changed since its cursor (and young ones without `updatedAt`), until it is done or time is up. */
  async indexSource(source: HelenSource, deadline = Date.now() + runBudgetMs) {
    const state = await this.prisma.helenSource.findUnique({ where: { kind: source.kind } });
    let cursor = { at: state?.cursorAt ?? null, id: state?.cursorId ?? null };
    let read = 0;
    let written = 0;
    try {
      while (Date.now() < deadline) {
        const { docs, last } = await source.changed(this.prisma, cursor, pageSize);
        for (const doc of docs) written += await this.write(source.kind, source.roles, doc);
        read += docs.length;
        if (!last) break;
        cursor = last;
        await this.prisma.helenSource.upsert({ where: { kind: source.kind }, create: { kind: source.kind, cursorAt: cursor.at, cursorId: cursor.id }, update: { cursorAt: cursor.at, cursorId: cursor.id } });
        if (docs.length < pageSize) break;
      }
      if (source.recent && Date.now() < deadline) {
        for (const doc of await source.recent(this.prisma, new Date(Date.now() - recheckMs), 500)) written += await this.write(source.kind, source.roles, doc);
      }
      await this.prisma.helenSource.upsert({ where: { kind: source.kind }, create: { kind: source.kind, lastRunAt: new Date() }, update: { lastRunAt: new Date(), lastError: null } });
    } catch (error) {
      this.logger.warn({ err: error, source: source.kind }, 'Helen could not index a source');
      await this.note(source.kind, (error as Error).message);
      return { read, written, error: (error as Error).message.slice(0, 200) };
    }
    return { read, written };
  }

  private async note(kind: string, error: string) {
    await this.prisma.helenSource.upsert({ where: { kind }, create: { kind, lastError: error.slice(0, 500), lastRunAt: new Date() }, update: { lastError: error.slice(0, 500), lastRunAt: new Date() } });
  }

  /**
   * Writes a record's pieces: a piece whose text changed loses its embedding (embedded again), an unchanged one keeps
   * it; pieces past the record's new length are removed. Returns how many pieces changed.
   */
  async write(kind: string, roles: readonly string[], doc: HelenDoc) {
    let changed = 0;
    for (const [part, body] of doc.parts.entries()) {
      const title = part ? `${doc.title} (part ${part + 1})` : doc.title;
      const hash = fingerprint(title, body, doc.link);
      changed += await this.prisma.$executeRaw`
        INSERT INTO "helen_chunks" ("source", "source_id", "part", "title", "body", "link", "refs", "roles", "hash", "source_updated_at", "search", "indexed_at")
        VALUES (${kind}, ${doc.sourceId}, ${part}, ${title}, ${body}, ${doc.link}, ${doc.refs}::text[], ${[...roles]}::text[], ${hash}, ${doc.updatedAt},
          setweight(to_tsvector('english', ${title}), 'A') || setweight(to_tsvector('english', ${body}), 'B'), now())
        ON CONFLICT ("source", "source_id", "part") DO UPDATE SET
          "title" = EXCLUDED."title", "body" = EXCLUDED."body", "link" = EXCLUDED."link", "refs" = EXCLUDED."refs", "roles" = EXCLUDED."roles",
          "source_updated_at" = EXCLUDED."source_updated_at", "search" = EXCLUDED."search", "indexed_at" = now(),
          "embedding" = CASE WHEN "helen_chunks"."hash" = EXCLUDED."hash" THEN "helen_chunks"."embedding" ELSE NULL END,
          "embedding_model" = CASE WHEN "helen_chunks"."hash" = EXCLUDED."hash" THEN "helen_chunks"."embedding_model" ELSE NULL END,
          "hash" = EXCLUDED."hash"
        WHERE "helen_chunks"."hash" <> EXCLUDED."hash" OR "helen_chunks"."refs" <> EXCLUDED."refs" OR "helen_chunks"."roles" <> EXCLUDED."roles"`;
    }
    await this.prisma.helenChunk.deleteMany({ where: { source: kind, sourceId: doc.sourceId, part: { gte: doc.parts.length } } });
    return changed;
  }

  /** Embeds pieces without an embedding from the model in use (or with another model's), in batches, until time is up. */
  async embedPending(deadline = Date.now() + runBudgetMs) {
    const model = this.embeddingModel();
    if (!model) return 0;
    let done = 0;
    while (Date.now() < deadline) {
      const rows = await this.prisma.$queryRaw<Array<{ id: string; title: string; body: string }>>`
        SELECT "id", "title", "body" FROM "helen_chunks" WHERE "embedding" IS NULL OR "embedding_model" IS DISTINCT FROM ${model} ORDER BY "indexed_at" DESC LIMIT ${embedBatch}`;
      if (!rows.length) break;
      let vectors: number[][];
      try {
        vectors = await this.ai.embed(model, rows.map(row => `${row.title}\n${row.body}`.slice(0, 8000)));
      } catch (error) {
        this.logger.warn({ err: error }, 'Helen could not embed; word search goes on');
        break;
      }
      for (const [n, row] of rows.entries()) {
        await this.prisma.$executeRaw`UPDATE "helen_chunks" SET "embedding" = ${vectorLiteral(vectors[n])}::vector, "embedding_model" = ${model} WHERE "id" = ${row.id}::uuid`;
      }
      done += rows.length;
    }
    return done;
  }

  /** Removes the index's pieces of deleted records, for the source checked longest ago (at most once a day each). */
  async sweepOne(deadline = Date.now() + runBudgetMs) {
    const states = await this.prisma.helenSource.findMany({ where: { kind: { in: recordSources.map(source => source.kind) } } });
    const due = recordSources
      .map(source => ({ source, sweptAt: states.find(state => state.kind === source.kind)?.sweptAt ?? null }))
      .filter(item => !item.sweptAt || item.sweptAt.getTime() < Date.now() - sweepEveryMs)
      .sort((a, b) => (a.sweptAt?.getTime() ?? 0) - (b.sweptAt?.getTime() ?? 0))[0];
    if (!due) return null;
    let removed = 0;
    let after = '';
    while (Date.now() < deadline) {
      const ids = (await this.prisma.helenChunk.findMany({ where: { source: due.source.kind, part: 0, sourceId: { gt: after } }, orderBy: { sourceId: 'asc' }, take: 1000, select: { sourceId: true } })).map(row => row.sourceId);
      if (!ids.length) break;
      const alive = await due.source.exists(this.prisma, ids);
      const gone = ids.filter(id => !alive.has(id));
      if (gone.length) removed += (await this.prisma.helenChunk.deleteMany({ where: { source: due.source.kind, sourceId: { in: gone } } })).count;
      after = ids.at(-1)!;
    }
    await this.prisma.helenSource.upsert({ where: { kind: due.source.kind }, create: { kind: due.source.kind, sweptAt: new Date() }, update: { sweptAt: new Date() } });
    return { source: due.source.kind, removed };
  }

  /** Starts a source (or every one) again from the beginning; the next runs rebuild it. Embeddings of unchanged pieces are kept. */
  async rebuild(kind?: string) {
    if (kind) await this.prisma.helenSource.deleteMany({ where: { kind } });
    else await this.prisma.helenSource.deleteMany({ where: { kind: { not: '_lease' } } });
  }

  /** Refreshes one record in the index now (after Helen read it live). */
  async refresh(source: HelenSource, docs: HelenDoc[]) {
    for (const doc of docs) await this.write(source.kind, source.roles, doc);
  }

  // -- Searching ---------------------------------------------------------------------------------------------------

  /**
   * The pieces best matching a question that the admin's roles may read: exact identifiers first, then full text and
   * (with embeddings) meaning, fused by reciprocal rank; at most two pieces of one record.
   */
  async search(query: string, roles: readonly string[], options: { kinds?: string[]; limit?: number } = {}): Promise<SearchHit[]> {
    const text = query.trim().slice(0, 500);
    if (!text) return [];
    const allowed = readable(roles);
    const kinds = options.kinds?.length ? options.kinds : null;
    const limit = Math.min(Math.max(options.limit ?? 8, 1), 20);
    const filter = Prisma.sql`${allowed === null ? Prisma.sql`TRUE` : Prisma.sql`"roles" && ${allowed}::text[]`} AND ${kinds ? Prisma.sql`"source" = ANY(${kinds}::text[])` : Prisma.sql`TRUE`}`;
    type Row = { id: string; source: string; source_id: string; part: number; title: string; body: string; link: string | null; source_updated_at: Date | null };
    const columns = Prisma.sql`"id", "source", "source_id", "part", "title", "body", "link", "source_updated_at"`;

    const refs = refsInQuery(text);
    const exact = refs.length ? await this.prisma.$queryRaw<Row[]>`SELECT ${columns} FROM "helen_chunks" WHERE ("refs" && ${refs}::text[] OR lower("source_id") = ANY(${refs}::text[])) AND ${filter} ORDER BY "part" ASC LIMIT 20` : [];
    const words = await this.prisma.$queryRaw<Row[]>`
      SELECT ${columns} FROM "helen_chunks", (SELECT replace(plainto_tsquery('english', ${text})::text, '&', '|') AS q) AS terms
      WHERE terms.q <> '' AND "search" @@ to_tsquery('english', terms.q) AND ${filter}
      ORDER BY ts_rank_cd("search", to_tsquery('english', terms.q)) DESC LIMIT 40`;
    let meaning: Row[] = [];
    const model = this.embeddingModel();
    if (model) {
      try {
        const [vector] = await this.ai.embed(model, [text]);
        meaning = await this.prisma.$queryRaw<Row[]>`SELECT ${columns} FROM "helen_chunks" WHERE "embedding" IS NOT NULL AND "embedding_model" = ${model} AND ${filter} ORDER BY "embedding" <=> ${vectorLiteral(vector)}::vector LIMIT 40`;
      } catch (error) {
        this.logger.warn({ err: error }, 'Helen searched by words only: the question could not be embedded');
      }
    }

    const scores = new Map<string, { row: Row; score: number }>();
    const add = (rows: Row[], weight: number) =>
      rows.forEach((row, rank) => {
        const item = scores.get(row.id) ?? { row, score: 0 };
        item.score += weight / (60 + rank);
        scores.set(row.id, item);
      });
    add(exact, 10);
    add(words, 1);
    add(meaning, 1);
    const perRecord = new Map<string, number>();
    const hits: SearchHit[] = [];
    for (const { row, score } of [...scores.values()].sort((a, b) => b.score - a.score)) {
      const key = `${row.source}:${row.source_id}`;
      if ((perRecord.get(key) ?? 0) >= 2) continue;
      perRecord.set(key, (perRecord.get(key) ?? 0) + 1);
      hits.push({ source: row.source, source_id: row.source_id, part: row.part, title: row.title, body: row.body, link: row.link, updated_at: row.source_updated_at?.toISOString() ?? null, score: Math.round(score * 10000) / 10000 });
      if (hits.length >= limit) break;
    }
    return hits;
  }

  /** Finds the record an identifier names (a reference, id, email or phone), among those the roles may read. */
  async resolve(identifier: string, roles: readonly string[]) {
    const refs = refsInQuery(identifier).concat(identifier.trim().toLowerCase()).filter(Boolean);
    const allowed = readable(roles);
    const rows = await this.prisma.$queryRaw<Array<{ source: string; source_id: string }>>`
      SELECT DISTINCT "source", "source_id" FROM "helen_chunks"
      WHERE ("refs" && ${refs}::text[] OR lower("source_id") = ANY(${refs}::text[])) AND "source" <> 'guide'
        AND ${allowed === null ? Prisma.sql`TRUE` : Prisma.sql`"roles" && ${allowed}::text[]`}
      LIMIT 5`;
    return rows;
  }

  /** May these roles read this source? */
  canRead(kind: string, roles: readonly string[]) {
    if (roles.includes('super_admin')) return true;
    const source = kind === guideSource.kind ? guideSource : sourceFor(kind);
    return Boolean(source && source.roles.some(role => roles.includes(role)));
  }

  // -- Status ------------------------------------------------------------------------------------------------------

  /** Each source's pieces, how many are embedded, where it got to and its last problem. */
  async status() {
    const counts = await this.prisma.$queryRaw<Array<{ source: string; records: bigint; pieces: bigint; embedded: bigint }>>`
      SELECT "source", COUNT(DISTINCT "source_id") AS records, COUNT(*) AS pieces, COUNT("embedding") AS embedded FROM "helen_chunks" GROUP BY "source"`;
    const states = await this.prisma.helenSource.findMany();
    const kinds = [guideSource, ...recordSources];
    const lease = states.find(state => state.kind === '_lease');
    return {
      object: 'helen_index' as const,
      embedding_model: this.embeddingModel(),
      running: Boolean(lease?.lastRunAt && lease.lastRunAt.getTime() > Date.now() - leaseMs),
      sources: kinds.map(source => {
        const count = counts.find(row => row.source === source.kind);
        const state = states.find(row => row.kind === source.kind);
        return {
          kind: source.kind,
          label: source.label,
          roles: [...source.roles],
          records: Number(count?.records ?? 0),
          pieces: Number(count?.pieces ?? 0),
          embedded: Number(count?.embedded ?? 0),
          indexed_to: state?.cursorAt?.toISOString() ?? null,
          last_run_at: state?.lastRunAt?.toISOString() ?? null,
          swept_at: state?.sweptAt?.toISOString() ?? null,
          last_error: state?.lastError ?? null,
        };
      }),
      /** Every table of the database: the ones she reads, and the ones left out with why (none should be unclassified). */
      coverage: coverage(Object.values(Prisma.ModelName)),
    };
  }
}

/** A vector as pgvector reads it. */
export const vectorLiteral = (vector: number[]) => `[${vector.map(value => (Number.isFinite(value) ? value : 0)).join(',')}]`;
