import { bitocardApi } from '../base';
import type { GuideCheckKey, GuideContent, GuideKey } from '../guides';

export type { GuideCheckKey, GuideCodeLanguage, GuideContent, GuideKey, GuideStep } from '../guides';
export { fillGuide } from '../guides';

export type AdminGuideSummary = { object: 'implementation_guide'; key: GuideKey; title: string; version: number; published_at: string | null; steps: number; default: boolean; draft: { by: 'admin' | 'helen' | null; updated_at: string | null } | null };
export type AdminGuide = {
  object: 'implementation_guide';
  key: GuideKey;
  version: number;
  published_at: string | null;
  /** No version published yet: resellers see BitoCard's default. */
  default: boolean;
  published: GuideContent;
  draft: { content: GuideContent; by: 'admin' | 'helen' | null; by_id: string | null; note: string | null; updated_at: string | null } | null;
  versions: Array<{ version: number; published_at: string; published_by_id: string | null; note: string | null }>;
  checks: Array<{ key: GuideCheckKey; label: string }>;
};

const tags = (key: GuideKey) => [{ type: 'Guide' as const, id: key }, { type: 'Guide' as const, id: 'LIST' }];

export const adminGuidesApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    adminGuides: build.query<{ object: 'list'; data: AdminGuideSummary[] }, void>({ query: () => '/v1/admin/guides', providesTags: [{ type: 'Guide', id: 'LIST' }] }),
    adminGuide: build.query<AdminGuide, GuideKey>({ query: key => `/v1/admin/guides/${key}`, providesTags: (_result, _error, key) => [{ type: 'Guide', id: key }] }),
    saveGuideDraft: build.mutation<AdminGuide, { key: GuideKey; content: GuideContent; note?: string | null }>({
      query: ({ key, ...body }) => ({ url: `/v1/admin/guides/${key}/draft`, method: 'PUT', body }),
      invalidatesTags: (_result, _error, { key }) => tags(key),
    }),
    discardGuideDraft: build.mutation<AdminGuide, GuideKey>({ query: key => ({ url: `/v1/admin/guides/${key}/draft/discard`, method: 'POST' }), invalidatesTags: (_result, _error, key) => tags(key) }),
    publishGuide: build.mutation<AdminGuide, { key: GuideKey; note?: string | null }>({
      query: ({ key, ...body }) => ({ url: `/v1/admin/guides/${key}/publish`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { key }) => tags(key),
    }),
    restoreGuideVersion: build.mutation<AdminGuide, { key: GuideKey; version: number }>({
      query: ({ key, version }) => ({ url: `/v1/admin/guides/${key}/restore`, method: 'POST', body: { version } }),
      invalidatesTags: (_result, _error, { key }) => tags(key),
    }),
  }),
});

export const { useAdminGuidesQuery, useAdminGuideQuery, useSaveGuideDraftMutation, useDiscardGuideDraftMutation, usePublishGuideMutation, useRestoreGuideVersionMutation } = adminGuidesApi;
