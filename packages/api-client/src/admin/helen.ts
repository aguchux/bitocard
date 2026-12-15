import { bitocardApi } from '../base';
import type { List } from './types';

/** Helen's state: whether she can answer, and with which models. */
export type HelenSettings = { object: 'helen_settings'; enabled: boolean; reason: string | null; model: string | null; embedding_model: string | null };
/** A source Helen read for an answer, cited in it as [n], with its place in the admin app. */
export type HelenSourceRef = { n: number; source: string; source_id: string; title: string; link: string | null };
export type HelenMessage = { id: string; role: 'user' | 'assistant'; body: string; sources: HelenSourceRef[]; tools: Array<{ name: string }>; created_at: string };
export type HelenThreadSummary = { id: string; title: string; created_at: string; updated_at: string };
export type HelenThread = HelenThreadSummary & { object: 'helen_thread'; messages: HelenMessage[] };
export type HelenSearchHit = { source: string; source_id: string; part: number; title: string; body: string; link: string | null; updated_at: string | null; score: number };
export type HelenIndexSource = { kind: string; label: string; roles: string[]; records: number; pieces: number; embedded: number; indexed_to: string | null; last_run_at: string | null; swept_at: string | null; last_error: string | null };
/** Every table of the database: those Helen reads (by source kind), those left out grouped by why, and any nobody classified. */
export type HelenCoverage = { tables: number; indexed: Array<{ model: string; kind: string }>; left_out: Array<{ reason: string; label: string; models: string[] }>; unclassified: string[] };
export type HelenIndex = { object: 'helen_index'; embedding_model: string | null; running: boolean; sources: HelenIndexSource[]; coverage?: HelenCoverage };

/** Helen's watch: suspicious accounts and her settings (Helen > Suspicious accounts, Helen > Settings). */
export type HelenSignal = { code: string; label: string; count: number; points: number };
export type HelenSuspectStatus = 'watching' | 'open' | 'dismissed' | 'actioned';
export type HelenSuspect = {
  object: 'helen_suspect';
  id: string;
  kind: 'customer' | 'reseller';
  subject_id: string;
  score: number;
  signals: HelenSignal[];
  ai: { score: number | null; verdict: string | null; reason: string | null; reviewed_at: string } | null;
  status: HelenSuspectStatus;
  /** `blocked` by Helen (to review), `deletion` once an admin marked it. */
  action: 'blocked' | 'deletion' | null;
  note: string | null;
  first_seen_at: string;
  last_seen_at: string;
  decided_at: string | null;
  /** Why it counts as fraud, when Helen closed it for fraud (her verdict, or a link to fraud already found). */
  fraud: string | null;
  /** Money moved from it into the fraud reserve, per mode and currency (`returned` once an admin unblocked it). */
  withheld: HelenWithheld[];
  account: {
    name: string;
    email: string | null;
    status: string;
    country: string | null;
    joined_at: string;
    store: { name: string; house: boolean } | null;
    reseller: { id: string; name: string } | null;
    link: string;
    deletes_at: string | null;
    deletion_kept: string | null;
  } | null;
};
export type HelenWithheld = { id: string; mode: 'live' | 'test'; currency: string; amount: number; returned: boolean; created_at: string };
export type HelenSuspectList = { object: 'list'; counts: Record<HelenSuspectStatus, number>; data: HelenSuspect[] };
export type HelenWatchSettings = { object: 'helen_watch_settings'; watch_enabled: boolean; min_score: number; ai_review: boolean; ai_min_score: number; fraud_sweep: boolean; ai_available: boolean; updated_at: string };
/** One move into the fraud reserve: who it was (as they were), how much and from which wallets. */
export type FraudReserveCredit = {
  object: 'fraud_reserve_credit';
  id: string;
  suspect_id: string | null;
  kind: 'customer' | 'reseller';
  subject_id: string;
  mode: 'live' | 'test';
  currency: string;
  amount: number;
  sources: Array<{ kind: string; amount: number }>;
  email: string;
  account_name: string;
  reason: string;
  reference: string;
  created_at: string;
  returned_at: string | null;
  return_reason: string | null;
  link: string;
  /** The account's details when the money was taken (only on the single credit). */
  metadata?: Record<string, unknown>;
};
export type FraudReserve = { object: 'fraud_reserve'; mode: 'live' | 'test'; balances: Array<{ currency: string; balance: number }>; data: FraudReserveCredit[] };

/** Admin Support > Helen: each admin's conversations with BitoCard's internal assistant, and her index. */
export const helenApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    helenSettings: build.query<HelenSettings, void>({ query: () => '/v1/admin/helen', providesTags: [{ type: 'Helen', id: 'SETTINGS' }] }),
    helenThreads: build.query<List<HelenThreadSummary>, void>({ query: () => '/v1/admin/helen/threads', providesTags: [{ type: 'Helen', id: 'LIST' }] }),
    helenThread: build.query<HelenThread, string>({ query: id => `/v1/admin/helen/threads/${id}`, providesTags: (_result, _error, id) => [{ type: 'Helen', id }] }),
    askHelen: build.mutation<HelenThread, { message: string; thread_id?: string }>({
      query: body => ({ url: '/v1/admin/helen/messages', method: 'POST', body }),
      invalidatesTags: [{ type: 'Helen', id: 'LIST' }],
      async onQueryStarted(_args, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({ data: null }));
        if (data) dispatch(helenApi.util.upsertQueryData('helenThread', data.id, data));
      },
    }),
    deleteHelenThread: build.mutation<void, string>({ query: id => ({ url: `/v1/admin/helen/threads/${id}`, method: 'DELETE' }), invalidatesTags: (_result, _error, id) => [{ type: 'Helen', id: 'LIST' }, { type: 'Helen', id }] }),
    helenSearch: build.query<List<HelenSearchHit>, string>({ query: q => ({ url: '/v1/admin/helen/search', params: { q } }), keepUnusedDataFor: 0 }),
    helenIndex: build.query<HelenIndex, void>({ query: () => '/v1/admin/helen/index', providesTags: [{ type: 'Helen', id: 'INDEX' }] }),
    runHelenIndex: build.mutation<{ object: 'helen_index_run'; report: Record<string, unknown>; index: HelenIndex }, void>({
      query: () => ({ url: '/v1/admin/helen/index/run', method: 'POST' }),
      invalidatesTags: [{ type: 'Helen', id: 'INDEX' }],
    }),
    rebuildHelenIndex: build.mutation<HelenIndex, { kind?: string }>({ query: body => ({ url: '/v1/admin/helen/index/rebuild', method: 'POST', body }), invalidatesTags: [{ type: 'Helen', id: 'INDEX' }] }),
    helenSuspects: build.query<HelenSuspectList, { status?: HelenSuspectStatus; kind?: 'customer' | 'reseller' }>({
      query: params => ({ url: '/v1/admin/helen/suspects', params }),
      providesTags: [{ type: 'Helen', id: 'SUSPECTS' }],
    }),
    markSuspectForDeletion: build.mutation<HelenSuspect, { id: string; reason: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/helen/suspects/${id}/delete`, method: 'POST', body }),
      invalidatesTags: [{ type: 'Helen', id: 'SUSPECTS' }],
    }),
    unblockSuspect: build.mutation<HelenSuspect, { id: string; reason: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/helen/suspects/${id}/unblock`, method: 'POST', body }),
      invalidatesTags: [{ type: 'Helen', id: 'SUSPECTS' }, { type: 'Helen', id: 'RESERVE' }],
    }),
    runHelenWatch: build.mutation<{ object: 'helen_watch_run'; report: Record<string, unknown> }, void>({
      query: () => ({ url: '/v1/admin/helen/watch/run', method: 'POST', body: {} }),
      invalidatesTags: [{ type: 'Helen', id: 'SUSPECTS' }, { type: 'Helen', id: 'RESERVE' }],
    }),
    helenWatchSettings: build.query<HelenWatchSettings, void>({ query: () => '/v1/admin/helen/watch/settings', providesTags: [{ type: 'Helen', id: 'WATCH' }] }),
    updateHelenWatchSettings: build.mutation<HelenWatchSettings, Partial<Pick<HelenWatchSettings, 'watch_enabled' | 'min_score' | 'ai_review' | 'ai_min_score' | 'fraud_sweep'>>>({
      query: body => ({ url: '/v1/admin/helen/watch/settings', method: 'PUT', body }),
      invalidatesTags: [{ type: 'Helen', id: 'WATCH' }, { type: 'Helen', id: 'SUSPECTS' }],
    }),
    fraudReserve: build.query<FraudReserve, { mode?: 'live' | 'test'; q?: string }>({
      query: params => ({ url: '/v1/admin/helen/reserve', params }),
      providesTags: [{ type: 'Helen', id: 'RESERVE' }],
    }),
    fraudReserveCredit: build.query<FraudReserveCredit, string>({ query: id => `/v1/admin/helen/reserve/${id}`, providesTags: (_result, _error, id) => [{ type: 'Helen', id: `RESERVE:${id}` }] }),
  }),
});

export const { useHelenSuspectsQuery, useMarkSuspectForDeletionMutation, useUnblockSuspectMutation, useRunHelenWatchMutation, useHelenWatchSettingsQuery, useUpdateHelenWatchSettingsMutation, useFraudReserveQuery, useFraudReserveCreditQuery } = helenApi;

export const { useHelenSettingsQuery, useHelenThreadsQuery, useHelenThreadQuery, useAskHelenMutation, useDeleteHelenThreadMutation, useLazyHelenSearchQuery, useHelenIndexQuery, useRunHelenIndexMutation, useRebuildHelenIndexMutation } = helenApi;

/** A message that asks Helen: "@Helen" anywhere, not inside an email address or a longer name (as the API reads it). */
export const mentionsHelen = (text: string) => /(^|[^\w@.])@helen(?![\w-])/i.test(text);

/**
 * Whether Helen is still answering an @Helen on a ticket or chat: the latest message to her has no message from her
 * after it (so the page keeps checking until it comes).
 */
export function helenAnswering(messages: ReadonlyArray<{ body: string; author: string; author_name: string | null; draft?: boolean }>) {
  let asked = -1;
  messages.forEach((message, index) => {
    if (message.author !== 'bot' && mentionsHelen(message.body)) asked = index;
  });
  if (asked < 0) return false;
  return !messages.slice(asked + 1).some(message => message.author === 'bot' && message.author_name === 'Helen' && !message.draft);
}
