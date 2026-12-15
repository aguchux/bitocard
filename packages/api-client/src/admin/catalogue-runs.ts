import { bitocardApi } from '../base';

export type CatalogueRunStepStatus = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'skipped';

export type CatalogueRunStep = {
  supplier: string;
  status: CatalogueRunStepStatus;
  /** The supplier sync's result (products created, offers updated and withdrawn, a note). */
  result: { products_created?: number; offers_updated?: number; offers_withdrawn?: number; note?: string | null } | null;
  /** Why it failed or was skipped. */
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
};

/** Product counts after a run. "Supplied" means an enabled supplier offers it. */
export type CatalogueRunSummary = {
  listed_supplied: number;
  listed_unsupplied: number;
  unlisted_supplied: number;
  unlisted_unsupplied: number;
  went_off: number;
  listed_went_off: number;
  came_back: number;
  new_unlisted: number;
};

export type CatalogueRunProduct = { id: string; key: string; name: string; listed: boolean };

/** One catalogue sync of every enabled supplier, as `CatalogueRunsService` presents it. */
export type CatalogueRun = {
  object: 'catalogue_run';
  id: string;
  trigger: 'nightly' | 'admin';
  status: 'running' | 'finishing' | 'done';
  started_at: string;
  finished_at: string | null;
  suppliers: { total: number; done: number; failed: number; skipped: number; waiting: number };
  summary: CatalogueRunSummary | null;
  /** Resellers' own catalogues (nightly runs). */
  own: { synced?: number; failed?: number; error?: string } | null;
  steps: CatalogueRunStep[];
  /** On a single run: the products that changed (at most 200 of each). */
  changes?: { went_off: CatalogueRunProduct[]; came_back: CatalogueRunProduct[]; new_unlisted: CatalogueRunProduct[] } | null;
};

/** The nightly catalogue sync and Run now (operations). */
export const adminCatalogueRunsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    catalogueRuns: build.query<{ object: 'list'; data: CatalogueRun[] }, { limit?: number } | void>({
      query: args => ({ url: '/v1/admin/catalogue-runs', params: args ?? undefined }),
      providesTags: ['CatalogueRun'],
    }),
    catalogueRun: build.query<CatalogueRun, string>({
      query: id => `/v1/admin/catalogue-runs/${id}`,
      providesTags: ['CatalogueRun'],
    }),
    runCatalogueSync: build.mutation<CatalogueRun & { already_running: boolean }, void>({
      query: () => ({ url: '/v1/admin/catalogue-runs', method: 'POST' }),
      invalidatesTags: ['CatalogueRun', 'Supplier', 'Product', 'Activity'],
    }),
  }),
});

export const { useCatalogueRunsQuery, useCatalogueRunQuery, useRunCatalogueSyncMutation } = adminCatalogueRunsApi;
