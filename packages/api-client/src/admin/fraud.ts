import { bitocardApi } from '../base';

/** Settings > Fraud controls (`FraudService`). */
export type FraudSettings = {
  object: 'fraud_settings';
  /** Refuse a mobile number topped up from more than `recipient_max_accounts` accounts within `recipient_window_days`. */
  recipient_guard: boolean;
  recipient_max_accounts: number;
  recipient_window_days: number;
  /** Spin and win only with a confirmed mobile number, once per number. */
  spin_requires_phone: boolean;
  updated_at: string;
};

export type FraudPerson = { id: string; name: string | null; email: string | null; status: string; store: string | null; joined_at: string | null };
export type RecipientNumber = {
  object: 'recipient_number';
  phone: string;
  blocked: { reason: string; created_at: string } | null;
  accounts_in_window: number;
  accounts: Array<FraudPerson & { uses: number; first_at: string; last_at: string }>;
  refused: Array<FraudPerson & { reason: 'too_many_accounts' | 'blocked'; attempts: number; last_at: string }>;
  last_refused_at: string | null;
};
export type FraudView = 'flagged' | 'busiest' | 'blocked';

export const fraudApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    fraudSettings: build.query<FraudSettings, void>({ query: () => '/v1/admin/fraud/settings', providesTags: ['Fraud'] }),
    updateFraudSettings: build.mutation<FraudSettings, Partial<Omit<FraudSettings, 'object' | 'updated_at'>>>({
      query: body => ({ url: '/v1/admin/fraud/settings', method: 'PUT', body }),
      invalidatesTags: ['Fraud', 'Activity'],
    }),
    fraudNumbers: build.query<{ object: 'list'; settings: FraudSettings; data: RecipientNumber[] }, { view?: FraudView; phone?: string }>({
      query: params => ({ url: '/v1/admin/fraud/numbers', params: Object.fromEntries(Object.entries(params).filter(([, value]) => value)) }),
      providesTags: ['Fraud'],
    }),
    blockNumber: build.mutation<{ phone: string; reason: string }, { phone: string; reason: string }>({
      query: body => ({ url: '/v1/admin/fraud/blocked-numbers', method: 'POST', body }),
      invalidatesTags: ['Fraud', 'Activity'],
    }),
    unblockNumber: build.mutation<{ phone: string; deleted: true }, string>({
      query: phone => ({ url: `/v1/admin/fraud/blocked-numbers/${encodeURIComponent(phone)}`, method: 'DELETE' }),
      invalidatesTags: ['Fraud', 'Activity'],
    }),
  }),
});

export const { useFraudSettingsQuery, useUpdateFraudSettingsMutation, useFraudNumbersQuery, useBlockNumberMutation, useUnblockNumberMutation } = fraudApi;
