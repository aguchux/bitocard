import { apiFetch, bitocardApi } from '../base';

export type AdminCardStatus = 'creating' | 'active' | 'frozen' | 'terminating' | 'terminated' | 'failed';
export type AdminCardholderStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
type Mode = 'live' | 'test';

/** A virtual card as admins see it (`AdminCardsService.present`). Amounts in US cents; never a full card number. */
export type AdminCard = {
  object: 'card';
  id: string;
  mode: Mode;
  status: AdminCardStatus;
  status_reason: string | null;
  brand: string;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
  label: string | null;
  currency: string;
  balance: number;
  pending: number;
  loading: number;
  frozen_by: 'you' | 'bitocard' | null;
  issuer: string;
  issuer_card_id: string | null;
  reference: string;
  decline_count: number;
  holder: {
    id: string;
    status: AdminCardholderStatus;
    reference: string;
    customer: { id: string; name: string; email: string; phone: string | null; country: string | null } | null;
    customer_reference: string | null;
  };
  store: { id: string; name: string; subdomain: string } | null;
  reseller: { id: string; name: string; house: boolean };
  created_at: string;
  terminated_at: string | null;
  updated_at: string;
};

export type AdminCardholder = {
  object: 'cardholder';
  id: string;
  status: AdminCardholderStatus;
  status_reason: string | null;
  reference: string;
  issuer: string;
  issuer_cardholder_id: string | null;
  customer: { id: string; name: string; email: string; country: string | null } | null;
  customer_reference: string | null;
  cards: number;
  created_at: string;
};

export type AdminCardReconciliation = {
  object: 'card_reconciliation';
  id: string;
  issuer: string;
  day: string;
  status: string;
  issuer_float: number | null;
  ledger_float: number;
  cards_checked: number;
  mismatches: Array<{ kind: string; [key: string]: unknown }>;
};

export type AdminCardFloat = {
  object: 'card_float';
  issuer: string;
  mode: Mode;
  currency: 'USD';
  float: number;
  on_cards: number;
  company: number;
  floor: number | null;
  below_floor: boolean;
  reconciliations: AdminCardReconciliation[];
};

export type AdminCardOverview = {
  object: 'card_overview';
  mode: Mode;
  days: number;
  from: string;
  to: string;
  cards: Record<AdminCardStatus, number>;
  cardholders: Record<AdminCardholderStatus, number>;
  period: {
    created: number;
    terminated: number;
    funded: number;
    loads: number;
    funding_fees: number;
    unloaded: number;
    returned_on_close: number;
    failed_movements: number;
    spent: number;
    refunds: number;
    declines: number;
    decline_rate: number;
    fees_earned: number;
    /** Resellers' markup on card fees paid out of them (already taken off `fees_earned`). */
    resellers_markup?: number;
    issuer_costs: number;
    margin: number;
  };
  channels: { bitocard: number; stores: number };
  markets: Array<{ country: string; cards: number }>;
  attention: { unclear_movements: number; frozen_by_bitocard: number; stuck: number; holders_pending: number; reconciliation_mismatches: number; disputes_to_file: number; disputes_with_issuer: number };
  floats: AdminCardFloat[];
  daily: Array<{ day: string; created: number; funded: number; spent: number; declines: number }>;
};

export type AdminCardMovement = {
  id: string;
  kind: 'fund' | 'unload' | 'termination_refund';
  status: 'pending' | 'succeeded' | 'failed';
  raw_status: string;
  amount: number;
  fee: number;
  wallet: { amount: number; currency: string };
  rate: string | null;
  reference: string;
  attempts: number;
  last_error: string | null;
  issuer_movement_id: string | null;
  failure_reason: string | null;
  can_check: boolean;
  created_at: string;
  completed_at: string | null;
};

export type AdminCardTransaction = {
  id: string;
  kind: 'authorisation' | 'settlement' | 'reversal' | 'refund' | 'fee' | 'decline';
  status: string;
  amount: number;
  merchant: { name: string | null; country: string | null; amount: number | null; currency: string | null };
  decline_reason: string | null;
  issuer_transaction_id: string;
  mcc: string | null;
  parent_id: string | null;
  created_at: string;
  settled_at: string | null;
};

export type AdminCardDetail = {
  object: 'admin_card';
  card: AdminCard;
  movements: AdminCardMovement[];
  transactions: AdminCardTransaction[];
  ledger: Array<{ id: string; type: string; reference: string; description: string; created_at: string; postings: Array<{ account: string; owner: string; currency: string; amount: number }> }>;
  reveals: { total: number; last_24_hours: number; latest: Array<{ id: string; viewer: string; channel: string; created_at: string }> };
  disputes: AdminCardDispute[];
  activity: Array<{ id: string; action: string; actor: { id: string; name: string; email: string } | null; after: unknown; created_at: string }>;
  can: { freeze: boolean; unfreeze: boolean; terminate: boolean };
};

/** A holder's dispute of a card payment, and where it stands with the issuer. */
export type AdminCardDispute = {
  object: 'card_dispute';
  id: string;
  dispute_id: string;
  dispute_reference: string | null;
  transaction_id: string;
  reason: 'unrecognised' | 'not_received' | 'duplicate' | 'wrong_amount';
  reason_label: string;
  amount: number;
  currency: 'USD';
  status: 'open' | 'filed' | 'won' | 'lost';
  reference: string;
  issuer_dispute_id: string | null;
  fee: number;
  holder_at_fault: boolean;
  note: string | null;
  filed_at: string | null;
  decided_at: string | null;
  created_at: string;
};

export type AdminCardProgram = {
  object: 'card_program';
  id: string | null;
  issuer: string;
  country: string;
  mode: Mode;
  enabled: boolean;
  brand: string;
  issuer_program: string | null;
  max_cards_per_holder: number;
  min_load: number;
  max_balance: number;
  daily_load: number;
  monthly_load: number;
  fees: { creation: number; funding_bps: number; funding_min: number; monthly: number; unload: number };
  decline_limit: number;
  new_holders: { daily_load: number; max_balance: number };
  holder_daily_loads: number;
  blocked_mccs: string[];
};

export type AdminCardProgramInput = {
  enabled?: boolean;
  brand?: 'visa' | 'mastercard';
  issuer_program?: string;
  max_cards_per_holder?: number;
  min_load_cents?: number;
  max_balance_cents?: number;
  daily_load_cents?: number;
  monthly_load_cents?: number;
  creation_fee_cents?: number;
  funding_fee_bps?: number;
  funding_fee_min_cents?: number;
  monthly_fee_cents?: number;
  unload_fee_cents?: number;
  decline_limit?: number;
  new_holder_daily_load_cents?: number;
  new_holder_max_balance_cents?: number;
  holder_daily_loads?: number;
  blocked_mccs?: string[];
};

export type AdminCardListArgs = { mode?: Mode; status?: AdminCardStatus | 'attention' | 'all'; q?: string; limit?: number; offset?: number };
type Page<T> = { object: 'list'; data: T[]; total: number; has_more: boolean };

const clean = <T extends Record<string, unknown>>(args: T) => Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined && value !== '' && value !== 'all'));

/** Admins: Orders > Cards. Every virtual card, its holder and story, the float per issuer, and the actions on a card. */
export const adminCardsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    cardOverview: build.query<AdminCardOverview, { mode?: Mode; days?: number }>({
      query: params => ({ url: '/v1/admin/cards/overview', params: clean(params) }),
      providesTags: ['Cards'],
    }),
    adminCards: build.query<Page<AdminCard>, AdminCardListArgs>({
      query: params => ({ url: '/v1/admin/cards/list', params: clean(params) }),
      providesTags: ['Cards'],
    }),
    adminCardholders: build.query<Page<AdminCardholder>, { mode?: Mode; status?: AdminCardholderStatus | 'all'; q?: string; limit?: number; offset?: number }>({
      query: params => ({ url: '/v1/admin/cards/cardholders', params: clean(params) }),
      providesTags: ['Cards'],
    }),
    adminCard: build.query<AdminCardDetail, string>({
      query: id => `/v1/admin/cards/${id}`,
      providesTags: ['Cards'],
    }),
    checkAdminCard: build.mutation<{ object: 'card_check'; status_before: string; status: string; transactions_posted: number; movements_settled: number; balance_returned: number; detail: AdminCardDetail }, string>({
      query: id => ({ url: `/v1/admin/cards/${id}/check`, method: 'POST', body: {} }),
      invalidatesTags: ['Cards', 'Activity'],
    }),
    cardAction: build.mutation<AdminCardDetail, { id: string; action: 'freeze' | 'unfreeze' | 'terminate'; reason: string }>({
      query: ({ id, action, reason }) => ({ url: `/v1/admin/cards/${id}/${action}`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Cards', 'Activity'],
    }),
    checkCardMovement: build.mutation<AdminCardDetail, string>({
      query: id => ({ url: `/v1/admin/cards/movements/${id}/check`, method: 'POST', body: {} }),
      invalidatesTags: ['Cards', 'Activity'],
    }),
    addCardFloat: build.mutation<{ id: string }, { mode: Mode; issuer: string; amount: number; reason: string }>({
      query: body => ({ url: '/v1/admin/cards/float', method: 'POST', body }),
      invalidatesTags: ['Cards', 'Activity'],
    }),
    reconcileCards: build.mutation<unknown, void>({
      query: () => ({ url: '/v1/admin/cards/reconcile', method: 'POST', body: {} }),
      invalidatesTags: ['Cards'],
    }),
    cardPrograms: build.query<{ object: 'list'; data: AdminCardProgram[]; defaults: AdminCardProgram }, { mode?: Mode }>({
      query: params => ({ url: '/v1/admin/cards/programs', params: clean(params) }),
      providesTags: ['Cards'],
    }),
    fileCardDispute: build.mutation<AdminCardDispute, string>({
      query: id => ({ url: `/v1/admin/cards/disputes/${id}/file`, method: 'POST', body: {} }),
      invalidatesTags: ['Cards', 'Activity'],
    }),
    decideCardDispute: build.mutation<AdminCardDispute, { id: string; outcome: 'won' | 'lost'; holder_at_fault?: boolean; fee?: number; note: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/cards/disputes/${id}/decide`, method: 'POST', body }),
      invalidatesTags: ['Cards', 'Activity', 'Dispute'],
    }),
    cardIssuerKey: build.query<CardIssuerKey, void>({
      query: () => '/v1/admin/cards/issuer-key',
      providesTags: ['Cards'],
    }),
    registerCardIssuerKey: build.mutation<CardIssuerKey, { reason: string }>({
      query: body => ({ url: '/v1/admin/cards/issuer-key', method: 'POST', body }),
      invalidatesTags: ['Cards', 'Activity'],
    }),
    saveCardProgram: build.mutation<AdminCardProgram, { issuer: string; country: string; mode: Mode; body: AdminCardProgramInput }>({
      query: ({ issuer, country, mode, body }) => ({ url: `/v1/admin/cards/programs/${issuer}/${country}/${mode}`, method: 'PUT', body }),
      invalidatesTags: ['Cards', 'Activity'],
    }),
  }),
});

/**
 * The key Bitnob encrypts card details with: BitoCard registers only its public half and never keeps the private one,
 * so a plain card number never reaches BitoCard. Live card details also need a programme with Bitnob's secure page.
 */
export interface CardIssuerKey {
  object: 'card_issuer_key';
  issuer: string;
  environment: 'live' | 'sandbox';
  configured: boolean;
  program: string;
  secure_view: boolean;
  registered: boolean;
  registered_at: string | null;
  registered_by: string | null;
  fingerprint: string | null;
  ready_for_live: boolean;
  problems: string[];
}

export const {
  useCardOverviewQuery,
  useAdminCardsQuery,
  useAdminCardholdersQuery,
  useAdminCardQuery,
  useCheckAdminCardMutation,
  useCardActionMutation,
  useCheckCardMovementMutation,
  useAddCardFloatMutation,
  useReconcileCardsMutation,
  useCardProgramsQuery,
  useSaveCardProgramMutation,
  useCardIssuerKeyQuery,
  useRegisterCardIssuerKeyMutation,
  useFileCardDisputeMutation,
  useDecideCardDisputeMutation,
} = adminCardsApi;

/** Downloads every load, unload and card transaction of a period as CSV (the admin session's cookie goes with it). */
export async function downloadCardReport(range: { mode?: Mode; from?: string; to?: string }) {
  const params = new URLSearchParams(clean(range) as Record<string, string>);
  const res = await apiFetch(`/v1/admin/cards/report.csv?${params}`);
  if (!res.ok) throw new Error('The report could not be downloaded.');
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'virtual-cards.csv';
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Where a card stands, in words, for admins. */
export function adminCardStateLabel(card: Pick<AdminCard, 'status' | 'frozen_by'>) {
  switch (card.status) {
    case 'creating':
      return 'Being made';
    case 'active':
      return 'Active';
    case 'frozen':
      return card.frozen_by === 'bitocard' ? 'Frozen by BitoCard' : 'Frozen by holder';
    case 'terminating':
      return 'Closing';
    case 'terminated':
      return 'Closed';
    default:
      return 'Not made';
  }
}
