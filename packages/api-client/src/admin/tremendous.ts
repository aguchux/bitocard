import { apiFetch, bitocardApi } from '../base';

export type TremendousHolder = 'customer' | 'reseller';
export type TremendousPayoutStatus = 'pending' | 'processing' | 'paid' | 'failed';
/** A reward's email, as Tremendous reports it, or CANCELED once BitoCard cancelled it. */
export type TremendousDelivery = 'SCHEDULED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED';

/** A withdrawal paid as a Tremendous reward (`TremendousAdminService.present`). Amounts in minor units. */
export type TremendousPayout = {
  object: 'tremendous_payout';
  kind: TremendousHolder;
  id: string;
  mode: 'live' | 'test';
  status: TremendousPayoutStatus;
  amount: number;
  fee: number;
  currency: string;
  reference: string;
  provider: string;
  order_id: string | null;
  reward_id: string | null;
  delivery_status: TremendousDelivery | null;
  delivery_label: string | null;
  delivery_checked_at: string | null;
  cancelled_at: string | null;
  failure_reason: string | null;
  sent_to: string;
  holder: { kind: TremendousHolder; id: string; name: string; email: string | null; store: string | null };
  /** On its way for over an hour. */
  unsettled: boolean;
  actions: { resend: boolean; cancel: boolean; check: boolean };
  created_at: string;
  completed_at: string | null;
};

export type TremendousPayoutDetail = TremendousPayout & {
  entries: Array<{ id: string; type: string; reference: string; description: string; created_at: string }>;
  history: Array<{ action: string; actor_id: string | null; after: unknown; created_at: string }>;
};

export type TremendousAccount = {
  configured: boolean;
  sandbox: boolean;
  campaign: boolean;
  products: boolean;
  webhook: boolean;
  /** BitoCard's Tremendous balance in whole units of its currency, read live (null in the sandbox or when unreadable). */
  balance: { available: number; pending: number | null; currency: string } | null;
  balance_error: string | null;
  read_at: string;
};

export type TremendousCurrencyTotals = {
  currency: string;
  paid: number;
  paid_count: number;
  in_progress: number;
  in_progress_count: number;
  failed: number;
  failed_count: number;
  returned: number;
  returned_count: number;
  fees: number;
  paid_usd_cents: number;
};

export type TremendousOverview = {
  object: 'tremendous_overview';
  mode: 'live' | 'test';
  days: number;
  account: TremendousAccount;
  totals: { count: number; paid_count: number; paid_usd_cents: number; in_progress_usd_cents: number; success_rate: number | null; average_usd_cents: number | null; unconverted: string[] };
  currencies: TremendousCurrencyTotals[];
  holders: Array<{ kind: TremendousHolder; count: number; paid_count: number; paid_usd_cents: number }>;
  delivery: { delivered: number; waiting: number; bounced: number; cancelled: number };
  attention: { bounced: number; unsettled: number };
  daily: Array<{ date: string; paid: number; failed: number; paid_usd_cents: number }>;
};

export type TremendousListArgs = {
  mode?: 'live' | 'test';
  holder?: 'all' | TremendousHolder;
  status?: TremendousPayoutStatus | 'in_progress';
  delivery?: 'failed' | 'delivered' | 'cancelled' | 'attention';
  q?: string;
  limit?: number;
  offset?: number;
};

const clean = <T extends Record<string, unknown>>(args: T) => Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined && value !== '' && value !== 'all'));

/** Admins: every withdrawal paid through Tremendous (customers' and resellers'), the live balance, and its figures. */
export const adminTremendousApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    tremendousOverview: build.query<TremendousOverview, { mode?: 'live' | 'test'; days?: number }>({
      query: params => ({ url: '/v1/admin/tremendous/overview', params: clean(params) }),
      providesTags: ['Tremendous'],
    }),
    tremendousPayouts: build.query<{ object: 'list'; data: TremendousPayout[]; has_more: boolean }, TremendousListArgs>({
      query: params => ({ url: '/v1/admin/tremendous/payouts', params: clean(params) }),
      providesTags: ['Tremendous'],
    }),
    tremendousPayout: build.query<TremendousPayoutDetail, { kind: TremendousHolder; id: string }>({
      query: ({ kind, id }) => `/v1/admin/tremendous/payouts/${kind}/${id}`,
      providesTags: ['Tremendous'],
    }),
    checkTremendousPayout: build.mutation<TremendousPayoutDetail, { kind: TremendousHolder; id: string }>({
      query: ({ kind, id }) => ({ url: `/v1/admin/tremendous/payouts/${kind}/${id}/check`, method: 'POST', body: {} }),
      invalidatesTags: ['Tremendous'],
    }),
    resendTremendousReward: build.mutation<TremendousPayoutDetail, { kind: TremendousHolder; id: string; reason: string }>({
      query: ({ kind, id, reason }) => ({ url: `/v1/admin/tremendous/payouts/${kind}/${id}/resend`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Tremendous', 'Activity'],
    }),
    cancelTremendousReward: build.mutation<TremendousPayoutDetail, { kind: TremendousHolder; id: string; reason: string }>({
      query: ({ kind, id, reason }) => ({ url: `/v1/admin/tremendous/payouts/${kind}/${id}/cancel`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Tremendous', 'Activity', 'Wallet'],
    }),
  }),
});

export const {
  useTremendousOverviewQuery,
  useTremendousPayoutsQuery,
  useTremendousPayoutQuery,
  useCheckTremendousPayoutMutation,
  useResendTremendousRewardMutation,
  useCancelTremendousRewardMutation,
} = adminTremendousApi;

/** Downloads the period's Tremendous payouts as CSV (the admin session's cookie goes with it). */
export async function downloadTremendousReport(range: { mode?: 'live' | 'test'; from?: string; to?: string }) {
  const params = new URLSearchParams(clean(range) as Record<string, string>);
  const res = await apiFetch(`/v1/admin/tremendous/report.csv?${params}`);
  if (!res.ok) throw new Error('The report could not be downloaded.');
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'tremendous-payouts.csv';
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** What a payout's status and email mean together, for a badge. */
export function tremendousStateLabel(payout: Pick<TremendousPayout, 'status' | 'delivery_status' | 'unsettled'>) {
  if (payout.delivery_status === 'CANCELED') return 'Cancelled, returned';
  if (payout.status === 'failed') return 'Failed, returned';
  if (payout.status === 'paid') return payout.delivery_status === 'FAILED' ? 'Email bounced' : payout.delivery_status === 'SUCCEEDED' ? 'Delivered' : 'Paid, emailing';
  return payout.unsettled ? 'Unsettled' : 'On its way';
}
