import { bitocardApi } from '../base';
import type { GuideCheckKey, GuideContent, GuideContext, GuideKey } from '../guides';

export type { GuideCheckKey, GuideCodeLanguage, GuideContent, GuideContext, GuideKey, GuideStep } from '../guides';
export { fillGuide } from '../guides';

export type ResellerGuideSummary = { object: 'implementation_guide'; key: GuideKey; title: string; intro: string; version: number; updated_at: string | null; steps: number; tracked: number; done: number };
export type ResellerGuide = GuideContent & {
  object: 'implementation_guide';
  key: GuideKey;
  version: number;
  updated_at: string | null;
  /** What the account has done, from its own records. */
  checks: Record<GuideCheckKey, boolean>;
  context: GuideContext;
};

export const resellerGuidesApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    guides: build.query<{ object: 'list'; data: ResellerGuideSummary[] }, void>({ query: () => '/v1/guides', providesTags: [{ type: 'Guide', id: 'LIST' }] }),
    guide: build.query<ResellerGuide, GuideKey>({ query: key => `/v1/guides/${key}`, providesTags: (_result, _error, key) => [{ type: 'Guide', id: key }] }),
  }),
});

export const { useGuidesQuery, useGuideQuery } = resellerGuidesApi;
