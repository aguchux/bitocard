import { bitocardApi } from '../base';

export type PrestmitSandboxKind = 'sell_approved' | 'sell_rejected' | 'buy' | 'withdrawal';

/** One run against Prestmit's sandbox, as `PrestmitSandboxService.present` returns it. */
export type PrestmitSandboxTest = {
  object: 'prestmit_sandbox_test';
  id: string;
  kind: PrestmitSandboxKind;
  label: string;
  /** BitoCard's reference sent to Prestmit as `uniqueIdentifier` (`bc_pt_…`). */
  unique_identifier: string;
  /** Prestmit's trade reference or withdrawal id. */
  provider_reference: string | null;
  /** Prestmit's status (PENDING, COMPLETED, REJECTED, APPROVED…), or SENDING, UNCLEAR and ERROR on our side. */
  status: string;
  /** The card, amount or bank account tested (never codes or PINs). */
  details: Record<string, unknown>;
  /** Prestmit's rejection reason, or what went wrong. */
  note: string | null;
  webhooks: Array<{ event: string; status: string | null; received_at: string }>;
  created_at: string;
  checked_at: string | null;
};

export type PrestmitSandboxOverview = {
  object: 'prestmit_sandbox';
  sandbox: boolean;
  configured: boolean;
  webhook_secret: boolean;
  account_pin: boolean;
  webhook_url: string;
  account: { naira_balance: number | null; has_account_pin: boolean; withdrawal_2fa: boolean; frozen: boolean } | null;
  sell_cards: Array<{ id: string; name: string; rate: string; minimum: number; country: string | null }>;
  buy_cards: Array<{ sku: string; title: string; min_price: number; max_price: number; currency: string }>;
  bank_accounts: Array<{ id: string; bank: string; account_name: string; last4: string; status: string }>;
  banks: Array<{ id: string; name: string }>;
  /** What could not be read from Prestmit's sandbox. */
  errors: string[];
  tests: PrestmitSandboxTest[];
};

/** Operations and finance: real runs against Prestmit's sandbox, to show Prestmit before going live. */
export const adminPrestmitSandboxApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    prestmitSandbox: build.query<PrestmitSandboxOverview, void>({
      query: () => '/v1/admin/prestmit-sandbox',
      providesTags: ['PrestmitSandbox'],
    }),
    prestmitSandboxSell: build.mutation<PrestmitSandboxTest, { kind: 'sell_approved' | 'sell_rejected'; card_id: string; amount: number; code: string }>({
      query: body => ({ url: '/v1/admin/prestmit-sandbox/sell', method: 'POST', body }),
      invalidatesTags: ['PrestmitSandbox', 'Activity'],
    }),
    prestmitSandboxBuy: build.mutation<PrestmitSandboxTest, { sku: string; price: number }>({
      query: body => ({ url: '/v1/admin/prestmit-sandbox/buy', method: 'POST', body }),
      invalidatesTags: ['PrestmitSandbox', 'Activity'],
    }),
    prestmitSandboxBankAccount: build.mutation<{ id: string; bank: string; account_name: string; last4: string; status: string }, { bank_id: string; account_number: string }>({
      query: body => ({ url: '/v1/admin/prestmit-sandbox/bank-accounts', method: 'POST', body }),
      invalidatesTags: ['PrestmitSandbox', 'Activity'],
    }),
    prestmitSandboxWithdraw: build.mutation<PrestmitSandboxTest, { bank_account_id: string; amount: number }>({
      query: body => ({ url: '/v1/admin/prestmit-sandbox/withdrawal', method: 'POST', body }),
      invalidatesTags: ['PrestmitSandbox', 'Activity'],
    }),
    prestmitSandboxRefresh: build.mutation<PrestmitSandboxTest, string>({
      query: id => ({ url: `/v1/admin/prestmit-sandbox/tests/${id}/refresh`, method: 'POST' }),
      invalidatesTags: ['PrestmitSandbox'],
    }),
  }),
});

export const {
  usePrestmitSandboxQuery,
  usePrestmitSandboxSellMutation,
  usePrestmitSandboxBuyMutation,
  usePrestmitSandboxBankAccountMutation,
  usePrestmitSandboxWithdrawMutation,
  usePrestmitSandboxRefreshMutation,
} = adminPrestmitSandboxApi;

/** The report to send Prestmit: each flow with BitoCard's and Prestmit's references, status and the webhooks received. */
export function prestmitSandboxReport(tests: PrestmitSandboxTest[]) {
  const order: PrestmitSandboxKind[] = ['sell_approved', 'sell_rejected', 'buy', 'withdrawal'];
  const lines = ['BitoCard: Prestmit sandbox test report', ''];
  order.forEach((kind, index) => {
    const runs = tests.filter(test => test.kind === kind && test.status !== 'ERROR');
    const label = runs[0]?.label ?? { sell_approved: 'Sell gift card: approved', sell_rejected: 'Sell gift card: rejected', buy: 'Buy gift card', withdrawal: 'Withdrawal (Naira)' }[kind];
    lines.push(`${index + 1}. ${label}`);
    if (!runs.length) lines.push('   Not run yet.');
    for (const run of runs) {
      lines.push(`   Prestmit reference: ${run.provider_reference ?? 'none'} · our uniqueIdentifier: ${run.unique_identifier}`);
      lines.push(`   Status: ${run.status}${run.note ? ` (${run.note})` : ''} · sent ${run.created_at}`);
      lines.push(`   Webhooks received: ${run.webhooks.length ? run.webhooks.map(hook => `${hook.event} at ${hook.received_at}`).join('; ') : 'none yet'}`);
    }
    lines.push('');
  });
  return lines.join('\n').trimEnd();
}
