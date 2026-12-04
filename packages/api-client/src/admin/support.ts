import { bitocardApi } from '../base';
import { chatForm } from '../reseller/support';
export { chatFile } from '../reseller/support';
import type { Chat, ChatStatus, ChatSummary, Ticket, TicketCategory, TicketPriority, TicketQueue, TicketRequester, TicketStatus, TicketSummary } from '../reseller/support';
import type { List } from './types';

export type { Ticket, TicketCategory, TicketMessage, TicketPriority, TicketQueue, TicketRequester, TicketStatus, TicketSummary } from '../reseller/support';
export { ticketCategories, ticketPriorities } from '../reseller/support';

/** BitoCard's teams a ticket can be handed to (admin roles). */
export const ticketTeams = ['support', 'operations', 'finance'] as const;
export type TicketTeam = (typeof ticketTeams)[number];
export const ticketTeamLabels: Record<TicketTeam, string> = { support: 'Support', operations: 'Operations', finance: 'Finance' };

/** As admins see it: with the reseller it belongs to, the teams it is handed to and the admin who opened it for the requester. */
export type AdminTicketSummary = TicketSummary & { reseller_id: string; teams: TicketTeam[]; opened_by_id: string | null };
export type TicketIssue = { number: number; url: string | null; state: string | null };
export type AdminTicket = Ticket & { reseller_id: string; teams: TicketTeam[]; opened_by_id: string | null; github_issue: TicketIssue | null };

/** Someone to open a ticket for, found as an admin types. */
export type TicketRequesterMatch =
  | {
      object: 'customer';
      kind: 'customer';
      id: string;
      name: string;
      email: string;
      phone: string | null;
      country: string | null;
      status: string;
      store: { id: string; name: string; reseller_name: string | null };
    }
  | { object: 'reseller'; kind: 'reseller'; id: string; name: string; country: string | null; status: string; owner: { name: string | null; email: string } | null };

export type AdminOpenTicketInput = {
  requester: TicketRequester;
  customer_id?: string;
  reseller_id?: string;
  subject: string;
  category: TicketCategory;
  priority?: TicketPriority;
  message: string;
  message_html?: string;
  assignee_id?: string | null;
  teams?: TicketTeam[];
  tagged_ids?: string[];
};

const tags = (id: string) => [{ type: 'SupportTicket' as const, id }, { type: 'SupportTicket' as const, id: 'LIST' }, 'Activity' as const];

/** BitoCard's support queue: resellers' tickets, tickets stores passed on, and bitocard.com's customers. */
export const adminSupportApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    adminTickets: build.query<List<AdminTicketSummary>, { status?: TicketStatus; queue?: TicketQueue; requester?: TicketRequester; reseller_id?: string; q?: string; team?: TicketTeam; assigned?: 'me' }>({
      query: params => ({ url: '/v1/admin/support/tickets', params: { limit: 100, ...params } }),
      providesTags: [{ type: 'SupportTicket', id: 'LIST' }],
    }),
    ticketRequesters: build.query<List<TicketRequesterMatch>, { kind: TicketRequester; q: string }>({
      query: params => ({ url: '/v1/admin/support/tickets/requesters', params }),
      keepUnusedDataFor: 30,
    }),
    ticketAssignees: build.query<List<{ object: 'admin'; id: string; name: string | null; email: string; roles: string[] }>, void>({
      query: () => '/v1/admin/support/tickets/assignees',
      keepUnusedDataFor: 300,
    }),
    openAdminTicket: build.mutation<AdminTicket, AdminOpenTicketInput>({
      query: body => ({ url: '/v1/admin/support/tickets', method: 'POST', body }),
      invalidatesTags: result => (result ? tags(result.id) : [{ type: 'SupportTicket' as const, id: 'LIST' }]),
    }),
    adminTicket: build.query<AdminTicket, string>({ query: id => `/v1/admin/support/tickets/${id}`, providesTags: (_result, _error, id) => [{ type: 'SupportTicket', id }] }),
    replyAdminTicket: build.mutation<AdminTicket, { id: string; body: string; body_html?: string; visibility: 'all' | 'staff' }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/support/tickets/${id}/messages`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    returnTicket: build.mutation<AdminTicket, { id: string; note: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/support/tickets/${id}/return`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    resolveAdminTicket: build.mutation<AdminTicket, { id: string; note?: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/support/tickets/${id}/resolve`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    ticketIssueDraft: build.query<{ title: string; body: string; drafted_by: 'ai' | 'template' }, string>({ query: id => `/v1/admin/support/tickets/${id}/github-issue/draft`, keepUnusedDataFor: 0 }),
    createTicketIssue: build.mutation<AdminTicket, { id: string; title: string; body: string; kind: 'bug' | 'feature' }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/support/tickets/${id}/github-issue`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    sendAdminTicketDraft: build.mutation<AdminTicket, { id: string; draft: string; body?: string }>({
      query: ({ id, draft, ...body }) => ({ url: `/v1/admin/support/tickets/${id}/drafts/${draft}/send`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    discardAdminTicketDraft: build.mutation<AdminTicket, { id: string; draft: string }>({
      query: ({ id, draft }) => ({ url: `/v1/admin/support/tickets/${id}/drafts/${draft}/discard`, method: 'POST' }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    updateAdminTicket: build.mutation<AdminTicket, { id: string; priority?: TicketPriority; assignee_id?: string | null; teams?: TicketTeam[]; tagged_ids?: string[] }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/support/tickets/${id}`, method: 'PATCH', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
  }),
});

export const {
  useAdminTicketsQuery,
  useAdminTicketQuery,
  useTicketRequestersQuery,
  useTicketAssigneesQuery,
  useOpenAdminTicketMutation,
  useReplyAdminTicketMutation,
  useReturnTicketMutation,
  useResolveAdminTicketMutation,
  useUpdateAdminTicketMutation,
  useSendAdminTicketDraftMutation,
  useDiscardAdminTicketDraftMutation,
  useLazyTicketIssueDraftQuery,
  useCreateTicketIssueMutation,
} = adminSupportApi;

export type { Chat, ChatAttachment, ChatMessage, ChatRequesterProfile, ChatStatus, ChatSummary } from '../reseller/support';

export type AdminChatSummary = ChatSummary & { reseller_id: string };
export type AdminChat = Chat & { reseller_id: string };

const chatTags = (id: string) => [{ type: 'SupportChat' as const, id }, { type: 'SupportChat' as const, id: 'LIST' }];

/** BitoCard's chats: resellers' teams and bitocard.com's customers. */
export const adminChatsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    adminChats: build.query<List<AdminChatSummary>, { status?: ChatStatus; q?: string } | void>({
      query: params => ({ url: '/v1/admin/support/chats', params: { limit: 100, ...(params ?? {}) } }),
      providesTags: [{ type: 'SupportChat', id: 'LIST' }],
    }),
    adminChat: build.query<AdminChat, string>({ query: id => `/v1/admin/support/chats/${id}`, providesTags: (_result, _error, id) => [{ type: 'SupportChat', id }] }),
    replyAdminChat: build.mutation<AdminChat, { id: string; body: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/support/chats/${id}/messages`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => chatTags(id),
    }),
    attachAdminChat: build.mutation<AdminChat, { id: string; file: File; body?: string }>({
      query: ({ id, file, body }) => ({ url: `/v1/admin/support/chats/${id}/attachments`, method: 'POST', body: chatForm(file, body) }),
      invalidatesTags: (_result, _error, { id }) => chatTags(id),
    }),
    takeAdminChat: build.mutation<AdminChat, string>({ query: id => ({ url: `/v1/admin/support/chats/${id}/take`, method: 'POST' }), invalidatesTags: (_result, _error, id) => chatTags(id) }),
    closeAdminChat: build.mutation<AdminChat, string>({ query: id => ({ url: `/v1/admin/support/chats/${id}/close`, method: 'POST' }), invalidatesTags: (_result, _error, id) => chatTags(id) }),
    sendAdminChatDraft: build.mutation<AdminChat, { id: string; draft: string; body?: string }>({
      query: ({ id, draft, ...body }) => ({ url: `/v1/admin/support/chats/${id}/drafts/${draft}/send`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => chatTags(id),
    }),
    discardAdminChatDraft: build.mutation<AdminChat, { id: string; draft: string }>({
      query: ({ id, draft }) => ({ url: `/v1/admin/support/chats/${id}/drafts/${draft}/discard`, method: 'POST' }),
      invalidatesTags: (_result, _error, { id }) => chatTags(id),
    }),
    adminChatTicket: build.mutation<AdminChat, { id: string; subject: string; category: TicketCategory }>({
      query: ({ id, ...body }) => ({ url: `/v1/admin/support/chats/${id}/ticket`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [...chatTags(id), { type: 'SupportTicket', id: 'LIST' }],
    }),
  }),
});

export const { useAdminChatsQuery, useAdminChatQuery, useReplyAdminChatMutation, useAttachAdminChatMutation, useTakeAdminChatMutation, useCloseAdminChatMutation, useAdminChatTicketMutation, useSendAdminChatDraftMutation, useDiscardAdminChatDraftMutation } = adminChatsApi;

export type { AiProviderName, AiUsageList, AiUsageRow } from '../reseller/support';

export const adminAiApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    adminSupportAi: build.query<{ object: 'support_ai_admin'; bitocard_models: Array<{ provider: import('../reseller/support').AiProviderName; model: string }>; replies_per_store: number }, void>({
      query: () => '/v1/admin/support/ai',
      providesTags: [{ type: 'SupportAi', id: 'OVERVIEW' }],
    }),
    adminAiUsage: build.query<import('../reseller/support').AiUsageList, { month?: string } | void>({
      query: filter => ({ url: '/v1/admin/support/ai/usage', params: { ...(filter ?? {}) } }),
      providesTags: [{ type: 'SupportAi', id: 'USAGE' }],
    }),
  }),
});

export const { useAdminAiUsageQuery, useAdminSupportAiQuery } = adminAiApi;
