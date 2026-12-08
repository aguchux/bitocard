import { bitocardApi } from '../base';
import type { List, Mode } from './types';

export type ReservedAccountRequestStatus = 'pending' | 'active' | 'refused';

/** A request to open a wallet's reserved bank accounts, with the numbers it opened (`GET /v1/admin/reserved-accounts`). */
export type AdminReservedAccountRequest = {
  object: 'reserved_account_request';
  id: string;
  provider: string;
  /** Our reference at the provider: every transfer into its accounts carries it. */
  reference: string;
  mode: Mode;
  currency: string;
  /** pending: no clear answer yet (the bank may have opened it); active: numbers saved; refused: the provider said no. */
  status: ReservedAccountRequestStatus;
  attempts: number;
  last_error: string | null;
  owner: { type: 'reseller' | 'customer'; id: string; name: string | null; email: string | null; seller: string | null };
  accounts: Array<{ id: string; bank_name: string; account_number: string; account_name: string; created_at: string }>;
  /** The retry emails sent to the wallet's owner (an admin's or Helen's); null when none yet. */
  retry_email: StaticAccountRetryEmail | null;
  created_at: string;
  updated_at: string;
};

/** How often the owner was emailed to try again, the last time and by whom, and when an admin may send again (24 hours on). */
export type StaticAccountRetryEmail = { count: number; last_sent_at: string; last_sent_by: 'admin' | 'helen'; next_allowed_at: string };

/** `POST /v1/admin/reserved-accounts/:id/retry-email`: the email just sent. */
export type StaticAccountRetryEmailSent = StaticAccountRetryEmail & { object: 'static_account_nudge'; id: string; request_id: string; to: string; sent_by: 'admin'; sent_at: string };

export type ReservedDepositSweep = { object: 'reserved_deposit_sweep'; pages?: number; checked?: number; credited?: number; failed?: number; skipped?: string; error?: string };

export type ReservedAccountsFilter = { mode?: Mode; status?: ReservedAccountRequestStatus; owner?: 'reseller' | 'customer'; reseller_id?: string; customer_id?: string; q?: string };

/** Reserved bank accounts across every wallet (operations, finance, support), and the deposit sweep (finance, operations). */
export const adminReservedAccountsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    adminReservedAccounts: build.query<List<AdminReservedAccountRequest>, ReservedAccountsFilter>({
      query: filter => ({ url: '/v1/admin/reserved-accounts', params: { ...Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== undefined && value !== '')), limit: 100 } }),
      providesTags: ['ReservedAccount'],
    }),
    sweepReservedDeposits: build.mutation<ReservedDepositSweep, void>({
      query: () => ({ url: '/v1/admin/reserved-accounts/sweep', method: 'POST' }),
      invalidatesTags: ['ReservedAccount', 'Activity'],
    }),
    /** Emails a refused request's owner to try again (finance, operations, support; once in 24 hours per person). */
    sendStaticAccountRetryEmail: build.mutation<StaticAccountRetryEmailSent, string>({
      query: id => ({ url: `/v1/admin/reserved-accounts/${id}/retry-email`, method: 'POST' }),
      invalidatesTags: ['ReservedAccount', 'Activity'],
    }),
  }),
});

export const { useAdminReservedAccountsQuery: useReservedAccountsQuery, useSweepReservedDepositsMutation, useSendStaticAccountRetryEmailMutation } = adminReservedAccountsApi;
