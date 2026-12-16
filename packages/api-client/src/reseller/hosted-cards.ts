import { bitocardApi } from '../base';
import type { Mode } from './common';

/** BitoCard's card fees, in US cents (`funding_bps` is the funding fee's share of each load, in basis points). */
export type CardFees = { creation: number; funding_bps: number; funding_min: number; monthly: number; unload: number };

/** Your markup on BitoCard's card fees: your setting, your market's cap, and what applies now (the smaller). */
export type CardFeeMarkup = { markup_bps: number; cap_bps: number; effective_bps: number };

/** One of your stores' customers' cards: never the card number or expiry date. Money in US cents. */
export type ResellerCard = {
  object: 'reseller_card';
  id: string;
  status: 'creating' | 'active' | 'frozen' | 'terminating' | 'terminated' | 'failed';
  status_reason: string | null;
  /** Who froze it: the holder, or BitoCard (risk, a dispute, an admin). */
  frozen_by: 'holder' | 'bitocard' | null;
  brand: string | null;
  last4: string | null;
  label: string | null;
  currency: 'USD';
  balance: number;
  pending: number;
  loading: number;
  /** Your markup on this card's fees so far, paid into your earnings in your currency. */
  markup_earned: number;
  open_disputes: number;
  customer: { id: string; name: string | null; email: string } | null;
  store: { id: string; name: string } | null;
  created_at: string;
  terminated_at: string | null;
};

/**
 * Virtual cards on your stores (`/v1/hosted-cards`, SHQ sessions): whether they are offered (`reason`: `not_enabled`,
 * `not_verified`, `no_country`) and on which stores (`not_published`, `wallets_off`), your markup, BitoCard's fees and
 * your customers', what you earned (held until the payout hold passes, then released), and the newest 200 cards.
 */
export type ResellerCards = {
  object: 'reseller_cards';
  mode: Mode;
  available: boolean;
  reason: string | null;
  stores: Array<{ id: string; name: string; subdomain: string; offered: boolean; reason: string | null }>;
  markup: CardFeeMarkup;
  fees: { bitocard: CardFees; customers: CardFees } | null;
  totals: { open_cards: number; cardholders: number; on_cards: number };
  earned: Array<{ currency: string; held: number; released: number }>;
  cards: ResellerCard[];
};

/** A load, unload or payment on a card, as its holder sees it (no card data). */
export type ResellerCardActivity = {
  object: 'card_movement' | 'card_transaction';
  id: string;
  kind: string;
  status: string;
  amount: number;
  currency: 'USD';
  /** Loads and unloads: the fee the holder paid (with your markup). */
  fee?: number;
  failure_reason?: string | null;
  merchant?: { name: string | null; country: string | null; amount: number | null; currency: string | null };
  decline_reason?: string | null;
  dispute?: { id: string; reference: string; status: string } | null;
  created_at: string;
};

/** A holder's dispute of a payment on the card (decided by BitoCard with the card partner). */
export type ResellerCardDispute = {
  id: string;
  dispute_id: string;
  dispute_reference: string | null;
  transaction_id: string;
  reason: string;
  reason_label: string;
  amount: number;
  currency: 'USD';
  status: string;
  decided_at: string | null;
  created_at: string;
};

export type ResellerCardDetail = ResellerCard & { activity: ResellerCardActivity[]; disputes: ResellerCardDispute[] };

export const resellerCardsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    hostedCards: build.query<ResellerCards, { status?: string; q?: string } | void>({
      query: args => {
        const params = new URLSearchParams();
        if (args?.status) params.set('status', args.status);
        if (args?.q) params.set('q', args.q);
        const search = params.toString();
        return `/v1/hosted-cards${search ? `?${search}` : ''}`;
      },
      providesTags: ['Cards'],
    }),
    hostedCard: build.query<ResellerCardDetail, string>({ query: id => `/v1/hosted-cards/${id}`, providesTags: ['Cards'] }),
    setCardFeeMarkup: build.mutation<CardFeeMarkup, { markup_bps: number }>({
      query: body => ({ url: '/v1/hosted-cards/markup', method: 'PUT', body }),
      invalidatesTags: ['Cards'],
    }),
  }),
});

export const { useHostedCardsQuery, useHostedCardQuery, useSetCardFeeMarkupMutation } = resellerCardsApi;
