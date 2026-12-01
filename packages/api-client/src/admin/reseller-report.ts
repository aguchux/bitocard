import { apiBaseUrl, bitocardApi } from '../base';
import type { Mode } from './types';

type Money = { currency: string; amount: number };
/** A list cut to its newest rows: `total` is how many there were in the period. */
export type ReportList<T> = { total: number; truncated: boolean; data: T[] };

/** Everything BitoCard knows about one reseller (`GET /v1/admin/resellers/:id/report`). Amounts are minor units. */
export type ResellerReport = {
  object: 'reseller_report';
  generated_at: string;
  mode: Mode;
  period: { from: string | null; to: string | null };
  account: {
    id: string;
    name: string;
    status: string;
    country: string | null;
    account_type: string;
    test_account: boolean;
    created_at: string;
    verified_at: string | null;
    verified_name: string | null;
    kyb_verified_at: string | null;
    registered_name: string | null;
    registration_number: string | null;
    business_address: string | null;
    business_phone: string | null;
    signup_phone: string | null;
    credit_limit_cents: number;
    owner: { name: string; email: string; phone: string | null; phone_verified: boolean } | null;
  };
  team: Array<{ name: string; email: string; phone: string | null; phone_verified: boolean; role: string; status: string; two_step: string | null; joined_at: string; last_sign_in_at: string | null }>;
  identity_checks: Array<{ id: string; method: string; provider: string; status: string; verified_name: string | null; reason: string | null; created_at: string; decided_at: string | null }>;
  stores: Array<{
    id: string;
    name: string;
    subdomain: string;
    status: string;
    template: string;
    checkout_mode: string;
    published_at: string | null;
    created_at: string;
    domains: Array<{ name: string; status: string; source: string; primary: boolean; expires_at: string | null }>;
  }>;
  wallets: Array<{ kind: string; currency: string; balance: number }>;
  summary: {
    fundings: { count: number; amounts: Money[] };
    orders: { count: number; by_status: Record<string, number>; sales: Money[]; profit: Money[] };
    payouts: { count: number; amounts: Money[] };
    chargebacks: number;
    disputes: number;
    tickets: number;
  };
  fundings: ReportList<{ id: string; date: string; kind: string; method: string; reference: string; amount: number; fee: number; currency: string; status: string; note: string | null }>;
  orders: ReportList<{
    id: string;
    date: string;
    product: string;
    category: string;
    country: string;
    store: string | null;
    quantity: number;
    face_value: number;
    face_currency: string;
    price: number;
    wholesale: number;
    profit: number;
    currency: string;
    status: string;
    source: string;
    customer_reference: string | null;
    needs_review: boolean;
  }>;
  payouts: ReportList<{ id: string; date: string; amount: number; fee: number; currency: string; status: string; to: string; reference: string; completed_at: string | null; note: string | null }>;
  bank_accounts: Array<{ kind: string; bank: string; last4: string; name: string; currency: string; added_at: string; removed_at: string | null }>;
  chargebacks: ReportList<{ id: string; date: string; amount: number; currency: string; status: string; held: number; shortfall: number; reason: string | null; resolved_at: string | null }>;
  disputes: ReportList<{ id: string; number: string; date: string; kind: string; subject: string; status: string; outcome: string | null; resolved_at: string | null }>;
  tickets: ReportList<{ id: string; number: string; date: string; subject: string; category: string; requester: string; queue: string; status: string }>;
  api_keys: Array<{ name: string; prefix: string; store: string; created_at: string; last_used_at: string | null; revoked_at: string | null }>;
  webhooks: Array<{ url: string; store: string; status: string; events: number; created_at: string; disabled_reason: string | null }>;
  ledger: ReportList<{ date: string; type: string; reference: string; description: string; currency: string | null; wallet_change: number }>;
  activity: ReportList<{ date: string; action: string; target: string; actor: string }>;
};

export type ResellerReportQuery = { id: string; mode: Mode; from?: string; to?: string };

const reportParams = ({ mode, from, to }: Omit<ResellerReportQuery, 'id'>) => {
  const params = new URLSearchParams({ mode });
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  return params;
};

/** The signed-in admin's own link to the report as a PDF; the browser sends the session cookie itself. */
export const resellerReportPdfUrl = ({ id, ...query }: ResellerReportQuery) => `${apiBaseUrl()}/v1/admin/resellers/${id}/report.pdf?${reportParams(query).toString()}`;

export const adminResellerReportApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    resellerReport: build.query<ResellerReport, ResellerReportQuery>({
      query: ({ id, ...query }) => `/v1/admin/resellers/${id}/report?${reportParams(query).toString()}`,
      providesTags: (_result, _error, { id }) => [{ type: 'Reseller', id }],
    }),
  }),
});

export const { useResellerReportQuery } = adminResellerReportApi;
