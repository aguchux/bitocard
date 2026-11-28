import { bitocardApi } from '../base';
import type { Mode } from './types';

export type PromotionKind = 'welcome' | 'top_up' | 'referral';

/** BitoCard's own customers' promotions (bitocard.com and the app). US amounts in cents; `percent` as a percentage. */
export type PromotionSettings = {
  object: 'promotion_settings';
  welcome: { enabled: boolean; web: number; app: number };
  top_up: { enabled: boolean; percent: number; max_usd: number | null; starts_at: string | null; ends_at: string | null; running: boolean };
  referral: { enabled: boolean; amount: number; daily_limit: number; total_limit: number | null };
  /** Markets the promotions run in; empty for every market. */
  countries: string[];
  updated_at: string;
};

/** What was paid, per kind, mode and currency: `amount` in the currency's minor units. */
export type PromotionTotal = { kind: PromotionKind; mode: Mode; currency: string; count: number; amount: number };

/** `GET /v1/admin/promotions`. */
export type PromotionsOverview = {
  object: 'promotions_overview';
  settings: PromotionSettings;
  paid: { all_time: PromotionTotal[]; this_month: PromotionTotal[] };
  referrals: {
    visits_web: number;
    visits_app: number;
    signups_web: number;
    signups_app: number;
    top: Array<{ customer_id: string; name: string | null; email: string | null; rewarded: number }>;
  };
};

export type PromotionGrant = {
  object: 'promotion_grant';
  id: string;
  kind: PromotionKind;
  mode: Mode;
  currency: string;
  amount: number;
  source_id: string;
  channel: 'web' | 'app' | null;
  customer: { id: string; name: string; email: string };
  created_at: string;
};

export type PromotionGrantList = { object: 'list'; has_more: boolean; data: PromotionGrant[] };

/** `PUT /v1/admin/promotions`: fields left out stay as they are. */
export type PromotionsUpdate = {
  welcome?: Partial<PromotionSettings['welcome']>;
  top_up?: Partial<Omit<PromotionSettings['top_up'], 'running'>>;
  referral?: Partial<PromotionSettings['referral']>;
  countries?: string[];
};

export const adminPromotionsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    promotions: build.query<PromotionsOverview, void>({ query: () => '/v1/admin/promotions', providesTags: ['Promotions'] }),
    /** Finance or operations, after step-up. Audited. */
    updatePromotions: build.mutation<PromotionSettings, PromotionsUpdate>({
      query: body => ({ url: '/v1/admin/promotions', method: 'PUT', body }),
      invalidatesTags: ['Promotions', 'Activity'],
    }),
    promotionGrants: build.query<PromotionGrantList, { kind?: PromotionKind; customer_id?: string; mode?: Mode; limit?: number; starting_after?: string }>({
      query: params => ({ url: '/v1/admin/promotions/grants', params }),
      providesTags: ['Promotions'],
    }),
  }),
});

export const { usePromotionsQuery, useUpdatePromotionsMutation, usePromotionGrantsQuery } = adminPromotionsApi;
