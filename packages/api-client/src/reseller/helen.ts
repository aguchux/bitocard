import { bitocardApi } from '../base';

/** Helen in SHQ: whether she answers this account, and how many questions this person asked today. */
export type ResellerHelenStatus = { object: 'reseller_helen'; enabled: boolean; reason: 'switched_off' | 'not_set_up' | null; daily_limit: number; asked_today: number };
/** What went wrong when SHQ offered Helen's help (never a request or response body). */
export type HelenErrorContext = { kind: 'error'; method?: string; path?: string; status?: number; code?: string; message?: string; request_id?: string; page?: string };
export type HelenSource = { n: number; source: string; source_id: string; title: string; link: string | null };
export type ResellerHelenMessage = { id: string; role: 'user' | 'assistant'; body: string; context: HelenErrorContext | null; sources: HelenSource[]; created_at: string };
export type ResellerHelenThreadSummary = { id: string; title: string; created_at: string; updated_at: string };
export type ResellerHelenThread = ResellerHelenThreadSummary & { object: 'helen_thread'; messages: ResellerHelenMessage[] };
/** A new problem on the account SHQ offers Helen's help with, and the question it asks her. */
export type HelenAttentionItem = { key: string; kind: 'order_failed' | 'api_failed' | 'webhook_failing' | 'dispute_opened' | 'chargeback_opened'; title: string; detail: string; link: string; at: string; ask: string };
export type HelenAttention = { object: 'list'; since: string; now: string; data: HelenAttentionItem[] };

export const resellerHelenApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    resellerHelen: build.query<ResellerHelenStatus, void>({ query: () => '/v1/helen', providesTags: [{ type: 'ResellerHelen', id: 'STATUS' }] }),
    resellerHelenThreads: build.query<{ object: 'list'; data: ResellerHelenThreadSummary[] }, void>({ query: () => '/v1/helen/threads', providesTags: [{ type: 'ResellerHelen', id: 'LIST' }] }),
    resellerHelenThread: build.query<ResellerHelenThread, string>({ query: id => `/v1/helen/threads/${id}`, providesTags: (_result, _error, id) => [{ type: 'ResellerHelen', id }] }),
    askResellerHelen: build.mutation<ResellerHelenThread, { message: string; thread_id?: string; context?: HelenErrorContext }>({
      query: body => ({ url: '/v1/helen/messages', method: 'POST', body }),
      invalidatesTags: [{ type: 'ResellerHelen', id: 'LIST' }, { type: 'ResellerHelen', id: 'STATUS' }],
      // The answer is the whole conversation: it becomes the cached thread at once, so nothing refetches or flashes.
      async onQueryStarted(_body, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(resellerHelenApi.util.upsertQueryData('resellerHelenThread', data.id, data));
        } catch {
          // The page shows the error.
        }
      },
    }),
    deleteResellerHelenThread: build.mutation<void, string>({ query: id => ({ url: `/v1/helen/threads/${id}`, method: 'DELETE' }), invalidatesTags: [{ type: 'ResellerHelen', id: 'LIST' }] }),
    helenAttention: build.query<HelenAttention, { since: string }>({ query: ({ since }) => `/v1/helen/attention?since=${encodeURIComponent(since)}` }),
  }),
});

export const { useResellerHelenQuery, useResellerHelenThreadsQuery, useResellerHelenThreadQuery, useAskResellerHelenMutation, useDeleteResellerHelenThreadMutation, useHelenAttentionQuery } = resellerHelenApi;
