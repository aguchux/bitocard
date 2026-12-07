import { bitocardApi } from '../base';
import { cursorPages, type List, type Mode, params } from './common';

/**
 * The reseller wallets (`/v1/wallet`): balances, ledger transactions, checkout top-ups, conversions and reserved bank
 * accounts, plus BitoCard's public exchange rates. Every reseller holds two wallets: their country's currency (orders,
 * earnings, withdrawals) and US dollars. Amounts are integer minor units of the wallet currency.
 */
export type Wallet = {
  object: 'wallet';
  mode: Mode;
  currency: string;
  /** Can pay wholesale cost now: topped-up funds plus withdrawable earnings. */
  available: number;
  /** Held for orders in progress. */
  reserved: number;
  earnings: {
    /** Past the payout hold: spendable and withdrawable. */
    withdrawable: number;
    /** Still inside the payout hold. */
    on_hold: number;
    /** When the next held earnings become withdrawable, if any are held. */
    next_release_at: string | null;
  };
  /** Withdrawals on their way to the bank. */
  payouts_in_progress: number;
  /** US dollar top-ups held before they can be spent (card and PayPal), and when the next joins `available`. */
  funding_on_hold?: number;
  /** Funded only by bank transfer to the reseller's own account number (the country wallet in Nigeria and Ghana): no payment page. */
  /** Funded through the reseller's own account number (Nigeria and Ghana): every reseller may open one. */
  static_account_funding?: boolean;
  static_account_only?: boolean;
  funding_release_at?: string | null;
  /** The country's smallest withdrawal; null on the US dollar wallet (withdrawals are from the country wallet). */
  minimum_withdrawal: number | null;
  /** Both wallets: the country's currency first (`primary`), then US dollars. */
  wallets: WalletSummary[];
};

export type WalletSummary = { currency: string; primary: boolean; available: number; reserved: number };

/** Money moved between the wallets (or, for a preview, what would move: `id` null). */
export type WalletConversion = {
  object: 'wallet_conversion';
  id: string | null;
  mode: Mode;
  from: { amount: number; currency: string };
  to: { amount: number; currency: string };
  /** Units of the country's currency per US dollar. */
  rate: string;
  created_at: string | null;
};

/** Journal entry types the ledger posts against a reseller. */
export type WalletTransactionType =
  | 'top_up'
  | 'deposit'
  | 'hold'
  | 'hold_release'
  | 'hold_capture'
  | 'earnings'
  | 'earnings_release'
  | 'payout'
  | 'payout_reversal'
  | 'payout_fee'
  | 'adjustment'
  | 'plan_charge'
  | 'platform_fee'
  | 'platform_fee_refund'
  | 'conversion'
  | (string & {});

export type WalletTransaction = {
  object: 'wallet_transaction';
  id: string;
  type: WalletTransactionType;
  description: string;
  currency: string | null;
  /** Change to the money available to spend. */
  amount: number;
  /** Change to money held for orders in progress. */
  reserved_change: number;
  /** Change to earnings still inside the payout hold. */
  earnings_on_hold_change: number;
  /** BitoCard fee entries (and the fee hold returned before them): the fee and what it was on. */
  fee: { id: string; source: { type: string; id: string | null } | null } | null;
  /** A conversion between the wallets: what left one and arrived in the other. */
  conversion: { from: { amount: number; currency: string }; to: { amount: number; currency: string }; rate: string } | null;
  created_at: string;
};

export type ExchangeRate = {
  object: 'exchange_rate';
  base: 'USD';
  currency: string;
  /** False while BitoCard has paused conversions for the currency (then the rates are null). */
  available: boolean;
  /** Units of the currency charged per US dollar (decimal string). */
  pay: string | null;
  /** Units of the currency received per US dollar (decimal string). */
  receive: string | null;
  margin_percent: number;
  as_of: string | null;
};

export type TopUpStatus = 'pending' | 'succeeded' | 'failed';

/** The payment gateways BitoCard offers per market. */
export type PaymentGateway = 'stripe' | 'flutterwave' | 'monnify' | 'pawapay' | 'paystack' | 'paypal';

/** A way to pay that BitoCard offers in the reseller's market (`GET /v1/wallet/payment-methods`). */
/** `networks`: the mobile money networks payers can pay from (MTN, Telecel…); empty for cards and bank. */
export type PaymentMethod = { object: 'payment_method'; id: PaymentGateway; label: string; description: string; networks: string[] };

export type TopUp = {
  object: 'top_up';
  id: string;
  mode: Mode;
  status: TopUpStatus;
  /** checkout (card or another payment page) or bank_transfer (into a reserved bank account). */
  source: 'checkout' | 'bank_transfer';
  amount: number;
  currency: string;
  /** How it was paid: a gateway, or `sandbox` in test mode. */
  method: PaymentGateway | 'sandbox';
  /** The payment page, while the top-up is pending. */
  checkout_url: string | null;
  failure_reason: string | null;
  created_at: string;
  completed_at: string | null;
};

export type ReservedAccount = {
  object: 'reserved_account';
  id: string;
  mode: Mode;
  currency: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  created_at: string;
};

export type SimulatedDeposit = { object: 'simulated_deposit'; credited: boolean; amount: number; currency: string };

/** A card payment the cardholder disputed with their bank (a chargeback). Its amount is held while open, and withdrawals wait. */
export type Chargeback = {
  object: 'chargeback';
  id: string;
  mode: Mode;
  payment_id: string;
  amount: number;
  currency: string;
  status: 'open' | 'won' | 'lost';
  /** Chargeback protection (Premium): nothing held, BitoCard bears a loss. */
  protected: boolean;
  held: number;
  shortfall: number;
  payouts_on_hold: boolean;
  opened_at: string;
  resolved_at: string | null;
};

/** Paystack's validation of the owner's BVN and bank account (Nigeria), while it is checked or after it was refused. */
export type AccountValidation = { status: 'checking' } | { status: 'failed'; reason: string };
export type ReservedAccountList = List<ReservedAccount> & { validation?: AccountValidation | null };
export type ValidationBank = { code: string; name: string };

export const resellerWalletApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    /** One wallet: the country's (no argument) or `USD`. */
    wallet: build.query<Wallet, string | void>({ query: currency => (currency ? { url: '/v1/wallet', params: { currency } } : '/v1/wallet'), providesTags: ['Wallet'] }),
    walletChargebacks: build.query<List<Chargeback>, void>({ query: () => ({ url: '/v1/wallet/chargebacks', params: { limit: 50 } }), providesTags: ['Wallet'] }),
    /** Every wallet's transactions, or one wallet's (its currency). */
    walletTransactions: build.infiniteQuery<List<WalletTransaction>, string | void, string>({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({ url: '/v1/wallet/transactions', params: params({ limit: 25, starting_after: pageParam, currency: queryArg || undefined }) }),
      providesTags: ['Wallet'],
    }),
    /** Moves money between the wallets at BitoCard's rate; `preview` only says what would arrive. */
    convertWallet: build.mutation<WalletConversion, { from: string; to: string; amount: number; preview?: boolean }>({
      query: body => ({ url: '/v1/wallet/conversions', method: 'POST', body }),
      invalidatesTags: (_result, _error, { preview }) => (preview ? [] : ['Wallet']),
    }),
    exchangeRates: build.query<List<ExchangeRate>, void>({ query: () => '/v1/exchange-rates' }),

    topUps: build.infiniteQuery<List<TopUp>, void, string>({
      infiniteQueryOptions: cursorPages,
      query: ({ pageParam }) => ({ url: '/v1/wallet/top-ups', params: params({ limit: 25, starting_after: pageParam }) }),
      providesTags: [{ type: 'TopUp', id: 'LIST' }],
    }),
    topUp: build.query<TopUp, string>({ query: id => `/v1/wallet/top-ups/${id}`, providesTags: (_result, _error, id) => [{ type: 'TopUp', id }] }),
    /** The ways to top up a wallet (the country's, or `USD`) in the reseller's market, best first. */
    topUpMethods: build.query<{ object: 'list'; data: PaymentMethod[] }, string | void>({
      query: currency => (currency ? { url: '/v1/wallet/payment-methods', params: { currency } } : '/v1/wallet/payment-methods'),
      providesTags: [{ type: 'TopUp', id: 'METHODS' }],
    }),
    /** Returns the top-up with its `checkout_url`; send the payer there. `method` is one of `topUpMethods` (default: the first); `currency` the wallet (default the country's). */
    createTopUp: build.mutation<TopUp, { amount: number; method?: PaymentGateway; return_url?: string; currency?: string }>({
      query: body => ({ url: '/v1/wallet/top-ups', method: 'POST', body }),
      invalidatesTags: [{ type: 'TopUp', id: 'LIST' }],
    }),
    /** Closes a pending top-up the payer gave up on (credited instead if the provider shows it was paid). */
    cancelTopUp: build.mutation<TopUp, { id: string }>({
      query: ({ id }) => ({ url: `/v1/wallet/top-ups/${id}/cancel`, method: 'POST', body: {} }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'TopUp', id }, { type: 'TopUp', id: 'LIST' }, 'Wallet'],
    }),
    /** Sandbox only. */
    simulateTopUp: build.mutation<TopUp, { id: string; outcome: 'succeeded' | 'failed' }>({
      query: ({ id, ...body }) => ({ url: `/v1/wallet/top-ups/${id}/simulate`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'TopUp', id }, { type: 'TopUp', id: 'LIST' }, 'Wallet'],
    }),

    reservedAccounts: build.query<ReservedAccountList, void>({ query: () => '/v1/wallet/reserved-accounts', providesTags: ['ReservedAccount'] }),
    /** Nigeria: the banks for the account linked to the owner's BVN (Paystack validates the owner with it). */
    validationBanks: build.query<List<ValidationBank>, void>({ query: () => '/v1/wallet/reserved-accounts/banks' }),
    /** Where the country offers them. Nigeria needs the owner's BVN, passed to the bank and never stored. Asking again returns the existing accounts. */
    /** Live accounts need BitoCard's switch, and in Nigeria a passed BVN check (see `useStartBvnCheckMutation`). */
    /** Where the wallet is funded only through its account number (Nigeria and Ghana), live needs the owner's `date_of_birth` (YYYY-MM-DD). */
    /** Where Paystack validates first, the answer is 409 `reserved_account_validating` until it passes (the list's `validation`). */
    createReservedAccounts: build.mutation<ReservedAccountList, { phone?: string; date_of_birth?: string; bvn?: string; bank_code?: string; account_number?: string } | void>({
      query: body => ({ url: '/v1/wallet/reserved-accounts', method: 'POST', body: body || undefined }),
      // Also when refused: a validation that started shows on the list.
      invalidatesTags: () => ['ReservedAccount'],
    }),
    /** Sandbox only. */
    simulateDeposit: build.mutation<SimulatedDeposit, { id: string; amount: number }>({
      query: ({ id, ...body }) => ({ url: `/v1/wallet/reserved-accounts/${id}/simulate-deposit`, method: 'POST', body }),
      invalidatesTags: ['Wallet'],
    }),
  }),
});

export const {
  useWalletQuery,
  useWalletChargebacksQuery,
  useWalletTransactionsInfiniteQuery,
  useConvertWalletMutation,
  useExchangeRatesQuery,
  useTopUpsInfiniteQuery,
  useTopUpQuery,
  useTopUpMethodsQuery,
  useCreateTopUpMutation,
  useCancelTopUpMutation,
  useSimulateTopUpMutation,
  useReservedAccountsQuery,
  useValidationBanksQuery,
  useCreateReservedAccountsMutation,
  useSimulateDepositMutation,
} = resellerWalletApi;
