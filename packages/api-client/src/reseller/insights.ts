import { bitocardApi } from '../base';
import type { Mode } from './common';
import type { SandboxRequestStats } from './developers';

/** Seller HQ's home: what waits on the team, sales, trends, customers, traffic and the sandbox tests, in the dashboard's mode. */
export type ResellerInsights = {
  object: 'reseller_insights';
  mode: Mode;
  days: 7 | 30 | 90;
  from: string;
  /** The currency of most orders; sales figures are in it (minor units). */
  currency: string | null;
  attention: Array<{ key: string; label: string; count: number; href: string; tone: 'red' | 'amber' | 'blue' }>;
  sales: {
    orders: number;
    previous_orders: number;
    completed: number;
    processing: number;
    failed: number;
    refunded: number;
    success_rate: number | null;
    revenue: number;
    previous_revenue: number;
    profit: number;
    previous_profit: number;
    average_order: number | null;
    other_currencies: Array<{ currency: string; orders: number; revenue: number; profit: number }>;
  };
  channels: { store: number; api: number; by_store: Array<{ id: string; name: string; orders: number }> };
  series: Array<{ day: string; orders: number; completed: number; failed: number; revenue: number; profit: number }>;
  categories: Array<{ category: string; orders: number; revenue: number }>;
  top_products: Array<{ id: string; key: string | null; name: string; category: string | null; orders: number; units: number; revenue: number }>;
  /** Orders by the country the product is for (`WW`: usable anywhere). */
  countries: Array<{ country: string; orders: number; revenue: number }>;
  checkouts: Record<'awaiting_payment' | 'paid' | 'completed' | 'failed' | 'refund_pending' | 'refunded', number>;
  customers: { total: number; new: number; previous_new: number; signups: Array<{ day: string; customers: number }>; countries: Array<{ country: string; customers: number }> };
  traffic: { views: number; visitors: number; daily: Array<{ day: string; views: number; visitors: number }> };
  /** Null for roles that do not read the wallet. */
  wallet: {
    top_ups: Array<{ currency: string; count: number; amount: number }>;
    payouts: Array<{ currency: string; count: number; amount: number }>;
    payouts_in_progress: number;
  } | null;
  stores: { total: number; published: number; draft: number };
  sandbox_requests: SandboxRequestStats;
};

export const resellerInsightsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    resellerInsights: build.query<ResellerInsights, { days: 7 | 30 | 90 }>({
      query: ({ days }) => ({ url: '/v1/dashboard/insights', params: { days } }),
      providesTags: ['Insights', 'Order', 'ApiRequest'],
    }),
  }),
});

export const { useResellerInsightsQuery } = resellerInsightsApi;
