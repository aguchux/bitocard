import { bitocardApi } from '../base';
import type { Mode } from './common';

/**
 * A gift sold through the reseller (`/v1/gifts`): their own (`source: api`, made by their systems, held from their
 * wallet, with its link) or a store customer's (`source: store`, never its link or who claimed it). Amounts in minor units.
 */
export type ResellerGift = {
  object: 'gift';
  id: string;
  /** G-000123. */
  number: string;
  mode: Mode;
  source: 'api' | 'store';
  kind: 'airtime' | 'data' | 'gift_card';
  visibility: 'public' | 'private';
  status: 'open' | 'claiming' | 'claimed' | 'failed' | 'expired' | 'cancelled';
  store_id: string;
  customer_reference: string | null;
  sender_name: string;
  country: string;
  network: string | null;
  product_id: string | null;
  product_name: string | null;
  face_value: number;
  face_currency: string;
  locked: number;
  currency: string;
  message: string | null;
  expires_at: string;
  claimed_at: string | null;
  claimed_by: { phone: string | null; email: string | null } | null;
  order_id: string | null;
  claim_failures: number;
  failure_reason: string | null;
  url: string | null;
  created_at: string;
  updated_at: string;
};

export type ResellerGiftFilter = { source?: 'api' | 'store'; status?: ResellerGift['status']; starting_after?: string };

export const resellerGiftsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    resellerGifts: build.query<{ object: 'list'; data: ResellerGift[]; has_more: boolean }, ResellerGiftFilter | void>({
      query: filter => {
        const params = new URLSearchParams({ limit: '50' });
        for (const [key, value] of Object.entries(filter ?? {})) if (value) params.set(key, value);
        return `/v1/gifts?${params}`;
      },
      providesTags: ['Gift'],
    }),
    cancelResellerGift: build.mutation<ResellerGift, string>({
      query: id => ({ url: `/v1/gifts/${id}/cancel`, method: 'POST', body: {} }),
      invalidatesTags: ['Gift', 'Wallet'],
    }),
  }),
});

export const { useResellerGiftsQuery, useCancelResellerGiftMutation } = resellerGiftsApi;
