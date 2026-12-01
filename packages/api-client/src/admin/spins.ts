import { bitocardApi } from '../base';
import type { List, Mode } from './types';

/** One spin of a customer's Spin and win, in their market's currency (`amount` in minor units), credited to their spin rewards. */
export type SpinReward = { id: string; customer: { id: string; email: string }; mode: Mode; number: number; amount: number; currency: string; usd: string; segment: number; created_at: string };

/** Won so far in a mode: per currency (minor units), their rough US dollar worth and the number of spins. */
export type SpinRewardTotal = { mode: Mode; won: Array<{ currency: string; amount: number }>; usd: string; spins: number };

/** Rewards moved into customers' store wallets, per currency: `amount` in its minor units. */
export type SpinExchangeTotal = { currency: string; amount: number; exchanges: number };

/** `GET /v1/admin/spins`: the latest spins, what they won in all, how many customers have started and what was moved to wallets. */
export type SpinRewardList = List<SpinReward> & { totals: SpinRewardTotal; customers: number; exchanged: SpinExchangeTotal[] };

/**
 * A customer's Spin and win: what they have won towards their goal (their market's total, plus it again for each
 * reset), in `currency`'s minor units; `finished` once reached.
 */
export type SpinAllowanceRow = { id: string; mode: Mode; customer: { id: string; email: string }; currency: string; country: string | null; won: number; goal: number; spins: number; finished: boolean; updated_at: string };

/** `GET /v1/admin/spins/allowances`: customers' progress, and how many in the mode have won their total. */
export type SpinAllowanceList = List<SpinAllowanceRow> & { finished: number };

export const adminSpinsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    spinRewards: build.query<SpinRewardList, { mode?: Mode; customer_id?: string }>({ query: params => ({ url: '/v1/admin/spins', params }), providesTags: ['StoreCustomer'] }),
    spinAllowances: build.query<SpinAllowanceList, { mode?: Mode; finished?: boolean; customer_id?: string }>({
      query: params => ({ url: '/v1/admin/spins/allowances', params }),
      providesTags: ['StoreCustomer'],
    }),
    /** Opens a customer's spins again once they have won their $1 (operations, step-up). */
    resetSpinAllowance: build.mutation<SpinAllowanceRow, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/v1/admin/spins/allowances/${id}/reset`, method: 'POST', body: { reason } }),
      invalidatesTags: ['StoreCustomer'],
    }),
    /** Opens the spins again of everyone in the mode who has won their $1 (operations, step-up). */
    resetFinishedSpins: build.mutation<{ object: 'spin_reset'; mode: Mode; reset: number }, { mode: Mode; reason: string }>({
      query: body => ({ url: '/v1/admin/spins/reset-finished', method: 'POST', body }),
      invalidatesTags: ['StoreCustomer'],
    }),
  }),
});

export const { useSpinRewardsQuery, useSpinAllowancesQuery, useResetSpinAllowanceMutation, useResetFinishedSpinsMutation } = adminSpinsApi;
