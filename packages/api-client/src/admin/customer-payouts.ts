import { bitocardApi } from '../base';
import type { List, Mode } from './types';

/** A store customer's payout to their own bank account (Safe pay sellers' sales): `GET /v1/admin/customer-payouts`. */
export type CustomerPayout = {
  object: 'customer_payout';
  id: string;
  mode: Mode;
  status: 'pending' | 'processing' | 'paid' | 'failed';
  amount: number;
  currency: string;
  bank_account: { bank_name: string; account_number_last4: string } | null;
  failure_reason: string | null;
  created_at: string;
  completed_at: string | null;
  customer: { id: string; email: string };
  account_name: string;
  reference: string;
  provider: string;
  /** Its outcome stayed unclear for an hour: finance was told. */
  needs_review: boolean;
};

const customerPayoutsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    customerPayouts: build.query<List<CustomerPayout>, { mode?: Mode; status?: string; customer_id?: string }>({
      query: params => ({ url: '/v1/admin/customer-payouts', params }),
      providesTags: ['CustomerPayout'],
    }),
  }),
});

export const { useCustomerPayoutsQuery } = customerPayoutsApi;
