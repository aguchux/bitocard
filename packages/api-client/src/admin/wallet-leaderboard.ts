import { bitocardApi } from '../base';
import type { Mode } from './types';

export type WalletHolderType = 'customer' | 'reseller';

/** A customer or reseller on the leaderboard, as `WalletLeaderboardService.holders` returns them. */
export type WalletHolder = {
  type: WalletHolderType;
  id: string;
  name: string | null;
  email: string | null;
  country: string | null;
  status: string | null;
  /** Customers of a reseller's store: that store (null for bitocard.com's own customers). */
  store?: { name: string; subdomain: string } | null;
  test_account?: boolean;
};

/** One holder's wallets in one currency, in minor units: `total` is available + on hold + reserved + rewards. */
export type WalletLeaderboardRow = {
  rank: number;
  holder: WalletHolder;
  currency: string;
  total: number;
  available: number;
  on_hold: number;
  reserved: number;
  rewards: number;
  /** Share of everything held in this currency, in basis points. */
  share_bps: number;
};

/** A currency with holders: how many, and the total held (minor units, and roughly in US cents at reference rates). */
export type WalletCurrencyTotal = { currency: string; holders: number; customers: number; resellers: number; total: number; usd_cents: number };

export type WalletLeaderboard = {
  object: 'wallet_leaderboard';
  mode: Mode;
  holder: WalletHolderType | 'all';
  /** The currency ranked (the one asked for, else the largest in US dollars); null when nobody holds anything. */
  currency: string | null;
  currencies: WalletCurrencyTotal[];
  unconverted: string[];
  rates_as_of: string | null;
  total: number;
  matched: number;
  has_more: boolean;
  data: WalletLeaderboardRow[];
};

export type WalletLeaderboardQuery = { mode: Mode; holder?: WalletHolderType | 'all'; currency?: string; q?: string; limit?: number; offset?: number };

/** Reports > Wallet leaderboard: every customer's and reseller's wallets ranked by what they hold, per currency. */
export const adminWalletLeaderboardApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    walletLeaderboard: build.query<WalletLeaderboard, WalletLeaderboardQuery>({
      query: params => ({ url: '/v1/admin/reports/wallets', params }),
      providesTags: ['Wallet'],
    }),
  }),
});

export const { useWalletLeaderboardQuery } = adminWalletLeaderboardApi;
