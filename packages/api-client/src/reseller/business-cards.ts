import { bitocardApi } from '../base';
import type { Mode } from './common';
import type { CardFees } from './hosted-cards';

/** Your business set up with the card partner. */
export type BusinessCardholder = {
  object: 'cardholder';
  id: string;
  mode: Mode;
  status: 'pending' | 'approved' | 'rejected' | 'suspended';
  status_reason: string | null;
  business_name: string;
  created_at: string;
  updated_at: string;
};

/** The terms cards are offered on in your market (US cents). */
export type BusinessCardTerms = {
  object: 'card_program';
  country: string;
  mode: Mode;
  enabled: boolean;
  brand: string;
  currency: 'USD';
  max_cards_per_holder: number;
  min_load: number;
  max_balance: number;
  daily_load: number;
  monthly_load: number;
  fees: CardFees;
  decline_limit: number;
  new_holders: { daily_load: number; max_balance: number };
  holder_daily_loads: number;
  blocked_mccs: string[];
};

/** `GET /v1/cards/program`: whether your business can have cards now, and on what terms. */
export type BusinessCardProgram = {
  object: 'business_card_program';
  mode: Mode;
  available: boolean;
  reason: string | null;
  reason_text: string | null;
  program: BusinessCardTerms | null;
  cardholder: BusinessCardholder | null;
  cards_left: number;
};

/** One of your business's cards: never the number, CVV or expiry date. Money in US cents. */
export type BusinessCard = {
  object: 'card';
  id: string;
  mode: Mode;
  status: 'creating' | 'active' | 'frozen' | 'terminating' | 'terminated' | 'failed';
  status_reason: string | null;
  frozen_by: 'you' | 'bitocard' | null;
  brand: string | null;
  last4: string | null;
  label: string | null;
  currency: 'USD';
  balance: number;
  pending: number;
  loading: number;
  created_at: string;
  updated_at: string;
  terminated_at: string | null;
};

export type BusinessCardMovement = {
  object: 'card_movement';
  id: string;
  card_id: string;
  kind: 'fund' | 'unload' | 'termination_refund';
  status: 'pending' | 'succeeded' | 'failed';
  amount: number;
  currency: 'USD';
  fee: number;
  wallet: { amount: number; currency: string };
  rate: string | null;
  failure_reason: string | null;
  created_at: string;
  completed_at: string | null;
};

export type BusinessCardTransaction = {
  object: 'card_transaction';
  id: string;
  card_id: string;
  kind: 'authorisation' | 'settlement' | 'reversal' | 'refund' | 'decline' | 'fee';
  status: 'pending' | 'settled' | 'reversed' | 'declined';
  amount: number;
  currency: 'USD';
  merchant: { name: string | null; country: string | null; amount: number | null; currency: string | null };
  decline_reason: string | null;
  created_at: string;
  settled_at: string | null;
};

export type BusinessCardQuote = { object: 'card_quote'; fee: number; currency: 'USD'; wallet: { amount: number; currency: string }; rate: string | null };
export type BusinessCardLoadQuote = { object: 'card_load_quote'; card_id: string; amount: number; fee: number; total: number; currency: 'USD'; wallet: { amount: number; currency: string }; rate: string | null };
export type BusinessCardUnloadQuote = { object: 'card_unload_quote'; card_id: string; amount: number; fee: number; currency: 'USD'; wallet: { amount: number; currency: string }; rate: string | null };
export type BusinessCardMove = { object: 'card_load' | 'card_unload'; movement: BusinessCardMovement; card: BusinessCard };

/** The card partner's short-lived view of the card's details (SHQ only). */
export type BusinessCardReveal = {
  object: 'card_reveal';
  card_id: string;
  kind: 'secure_view_url' | 'sandbox';
  url: string | null;
  number: string | null;
  cvv: string | null;
  exp_month: number | null;
  exp_year: number | null;
  expires_at: string;
};

type MoveArgs = { id: string; amount: number; currency?: string; preview?: boolean; expected_amount?: number };

/** Your business's own virtual cards (`/v1/cards`), loaded from withdrawable earnings. */
export const businessCardsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    businessCardProgram: build.query<BusinessCardProgram, void>({ query: () => '/v1/cards/program', providesTags: ['Cards'] }),
    enrolBusinessCards: build.mutation<BusinessCardholder, void>({ query: () => ({ url: '/v1/cards/cardholder', method: 'POST', body: { consent: true } }), invalidatesTags: ['Cards'] }),
    businessCards: build.query<{ object: 'list'; data: BusinessCard[] }, { status?: string } | void>({
      query: args => `/v1/cards${args?.status ? `?status=${encodeURIComponent(args.status)}` : ''}`,
      providesTags: ['Cards'],
    }),
    businessCard: build.query<BusinessCard, string>({ query: id => `/v1/cards/${id}`, providesTags: ['Cards'] }),
    businessCardActivity: build.query<{ object: 'list'; data: Array<BusinessCardMovement | BusinessCardTransaction> }, string>({ query: id => `/v1/cards/${id}/transactions`, providesTags: ['Cards'] }),
    quoteBusinessCard: build.mutation<BusinessCardQuote, { label?: string; currency?: string }>({ query: body => ({ url: '/v1/cards', method: 'POST', body: { ...body, preview: true } }) }),
    createBusinessCard: build.mutation<BusinessCard, { label?: string; currency?: string; expected_amount?: number }>({ query: body => ({ url: '/v1/cards', method: 'POST', body }), invalidatesTags: ['Cards', 'Wallet'] }),
    fundBusinessCard: build.mutation<BusinessCardLoadQuote | BusinessCardMove, MoveArgs>({
      query: ({ id, ...body }) => ({ url: `/v1/cards/${id}/fund`, method: 'POST', body }),
      invalidatesTags: (_result, _error, args) => (args.preview ? [] : ['Cards', 'Wallet']),
    }),
    unloadBusinessCard: build.mutation<BusinessCardUnloadQuote | BusinessCardMove, MoveArgs>({
      query: ({ id, ...body }) => ({ url: `/v1/cards/${id}/unload`, method: 'POST', body }),
      invalidatesTags: (_result, _error, args) => (args.preview ? [] : ['Cards', 'Wallet']),
    }),
    freezeBusinessCard: build.mutation<BusinessCard, { id: string; frozen: boolean }>({
      query: ({ id, frozen }) => ({ url: `/v1/cards/${id}/${frozen ? 'freeze' : 'unfreeze'}`, method: 'POST' }),
      invalidatesTags: ['Cards'],
    }),
    terminateBusinessCard: build.mutation<BusinessCard, string>({ query: id => ({ url: `/v1/cards/${id}/terminate`, method: 'POST' }), invalidatesTags: ['Cards', 'Wallet'] }),
    revealBusinessCard: build.mutation<BusinessCardReveal, string>({ query: id => ({ url: `/v1/cards/${id}/reveal`, method: 'POST' }) }),
    simulateBusinessCard: build.mutation<unknown, { id: string; kind: string; amount?: number }>({ query: ({ id, ...body }) => ({ url: `/v1/cards/${id}/simulate`, method: 'POST', body }), invalidatesTags: ['Cards'] }),
  }),
});

export const {
  useBusinessCardProgramQuery,
  useEnrolBusinessCardsMutation,
  useBusinessCardsQuery,
  useBusinessCardQuery,
  useBusinessCardActivityQuery,
  useQuoteBusinessCardMutation,
  useCreateBusinessCardMutation,
  useFundBusinessCardMutation,
  useUnloadBusinessCardMutation,
  useFreezeBusinessCardMutation,
  useTerminateBusinessCardMutation,
  useRevealBusinessCardMutation,
  useSimulateBusinessCardMutation,
} = businessCardsApi;
