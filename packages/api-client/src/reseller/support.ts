import { apiFetch, bitocardApi } from '../base';
import { type List, type Mode, params } from './common';

export type TicketStatus = 'open' | 'pending' | 'resolved';
export type TicketQueue = 'reseller' | 'bitocard';
export type TicketCategory = 'order' | 'payment' | 'account' | 'product' | 'technical' | 'other';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TicketRequester = 'customer' | 'reseller';

export const ticketCategories: TicketCategory[] = ['order', 'payment', 'account', 'product', 'technical', 'other'];
export const ticketPriorities: TicketPriority[] = ['low', 'normal', 'high', 'urgent'];

export type TicketMessage = {
  id: string;
  author: 'customer' | 'reseller' | 'bitocard' | 'bot' | 'system';
  author_name: string | null;
  /** The support assistant's picture on its messages. */
  author_avatar_url: string | null;
  /** `all`: the requester sees it too; `staff`: those answering only; `bitocard`: BitoCard's team only (Helen, admins only). */
  visibility: 'all' | 'staff' | 'bitocard';
  /** The message as plain text. */
  body: string;
  /** The message as rich text (clean HTML of a few tags), drawn instead of `body` when present. */
  body_html?: string | null;
  /** A reply the store's assistant suggested, waiting for staff to send or discard. */
  draft?: boolean;
  created_at: string;
};

/** A support ticket in a list (no messages). */
export type TicketSummary = {
  object: 'support_ticket';
  id: string;
  reference: string;
  mode: Mode;
  requester: TicketRequester;
  queue: TicketQueue;
  status: TicketStatus;
  category: TicketCategory;
  priority: TicketPriority;
  subject: string;
  source: 'form' | 'api' | 'chat' | 'bot' | 'staff';
  store_id: string | null;
  customer_id: string | null;
  customer_reference: string | null;
  order_id: string | null;
  checkout_id: string | null;
  assignee_id: string | null;
  /** People tagged on it: the reseller's team members (to them), BitoCard's admins (to admins). */
  tagged_ids: string[];
  escalated_at: string | null;
  resolved_at: string | null;
  last_message_at: string;
  created_at: string;
  updated_at: string;
};

export type Ticket = TicketSummary & { messages: TicketMessage[] };

export type OpenTicketInput = {
  requester: TicketRequester;
  subject: string;
  category: TicketCategory;
  message: string;
  /** The question as rich text, beside its plain words. */
  message_html?: string;
  order_id?: string;
  customer_reference?: string;
  /** A customer of the reseller's stores (customers' tickets): they are told and can reply from their account. */
  customer_id?: string;
  priority?: TicketPriority;
  assignee_id?: string | null;
  tagged_ids?: string[];
};

/** One of the reseller's stores' customers, found as they type. */
export type TicketCustomerMatch = { object: 'customer'; kind: 'customer'; id: string; name: string; email: string; phone: string | null; country: string | null; status: string; store: { id: string; name: string; reseller_name: null } };
/** Someone a ticket can be assigned to or tag: a reseller's team member, or one of BitoCard's admins. */
export type TicketPerson = { id: string; name: string | null; email: string; roles: string[] };

const tags = (id: string) => [{ type: 'SupportTicket' as const, id }, { type: 'SupportTicket' as const, id: 'LIST' }];

/**
 * Support tickets (`/v1/support/tickets`): customers' tickets the reseller answers (passing to BitoCard when needed) and
 * the reseller's own tickets to BitoCard.
 */
export const resellerSupportApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    tickets: build.query<List<TicketSummary>, { status?: TicketStatus; queue?: TicketQueue; requester?: TicketRequester; q?: string; assigned?: 'me' } | void>({
      query: filter => ({ url: '/v1/support/tickets', params: params({ limit: 100, ...(filter ?? {}) }) }),
      providesTags: [{ type: 'SupportTicket', id: 'LIST' }],
    }),
    ticketCustomers: build.query<{ object: 'list'; data: TicketCustomerMatch[] }, string>({
      query: q => ({ url: '/v1/support/tickets/requesters', params: { q } }),
      keepUnusedDataFor: 30,
    }),
    ticketTeam: build.query<{ object: 'list'; data: Array<TicketPerson & { object: 'team_member' }> }, void>({ query: () => '/v1/support/tickets/assignees', keepUnusedDataFor: 300 }),
    ticket: build.query<Ticket, string>({ query: id => `/v1/support/tickets/${id}`, providesTags: (_result, _error, id) => [{ type: 'SupportTicket', id }] }),
    openTicket: build.mutation<Ticket, OpenTicketInput>({
      query: body => ({ url: '/v1/support/tickets', method: 'POST', body }),
      invalidatesTags: [{ type: 'SupportTicket', id: 'LIST' }],
    }),
    replyTicket: build.mutation<Ticket, { id: string; body: string; body_html?: string; visibility: 'all' | 'staff' }>({
      query: ({ id, ...body }) => ({ url: `/v1/support/tickets/${id}/messages`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    escalateTicket: build.mutation<Ticket, { id: string; note: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/support/tickets/${id}/escalate`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    resolveTicket: build.mutation<Ticket, { id: string; note?: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/support/tickets/${id}/resolve`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    sendTicketDraft: build.mutation<Ticket, { id: string; draft: string; body?: string }>({
      query: ({ id, draft, ...body }) => ({ url: `/v1/support/tickets/${id}/drafts/${draft}/send`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    discardTicketDraft: build.mutation<Ticket, { id: string; draft: string }>({
      query: ({ id, draft }) => ({ url: `/v1/support/tickets/${id}/drafts/${draft}/discard`, method: 'POST' }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
    updateTicket: build.mutation<Ticket, { id: string; priority?: TicketPriority; assignee_id?: string | null; tagged_ids?: string[] }>({
      query: ({ id, ...body }) => ({ url: `/v1/support/tickets/${id}`, method: 'PATCH', body }),
      invalidatesTags: (_result, _error, { id }) => tags(id),
    }),
  }),
});

export const {
  useTicketsQuery,
  useTicketQuery,
  useTicketCustomersQuery,
  useTicketTeamQuery,
  useOpenTicketMutation,
  useReplyTicketMutation,
  useEscalateTicketMutation,
  useResolveTicketMutation,
  useUpdateTicketMutation,
  useSendTicketDraftMutation,
  useDiscardTicketDraftMutation,
} = resellerSupportApi;

export type ChatStatus = 'bot' | 'waiting' | 'with_staff' | 'closed';

/** A photo or PDF sent in a chat; read it from the chat's `files/:id` route. */
export type ChatAttachment = { id: string; name: string; content_type: 'image/jpeg' | 'image/png' | 'application/pdf'; size: number; width: number | null; height: number | null };
export type ChatMessage = {
  id: string;
  author: 'customer' | 'reseller' | 'bitocard' | 'bot' | 'system';
  author_name: string | null;
  author_avatar_url: string | null;
  body: string;
  attachments: ChatAttachment[];
  /** Admins only: `staff` notes (messages to and from Helen) the person in the chat never sees. */
  visibility?: 'all' | 'staff';
  /** Admins only: Helen's suggested reply, waiting to be sent or discarded. */
  draft?: boolean;
  created_at: string;
};
/** Who a chat is with, from their account (a visitor: as typed): to address them personally. */
export type ChatRequesterProfile = { kind: 'customer' | 'visitor' | 'reseller'; name: string | null; email: string | null; phone: string | null; country: string | null; country_name: string | null; currency: string | null; business: string | null };

/** A live chat as staff (or the reseller asking BitoCard) see it. */
export type Chat = {
  object: 'support_chat';
  id: string;
  mode: Mode;
  requester: TicketRequester;
  requester_name: string | null;
  /** A signed-out visitor's name and email, as they gave them (not confirmed); null for customers and resellers. */
  visitor: { name: string; email: string } | null;
  requester_profile: ChatRequesterProfile | null;
  queue: TicketQueue;
  status: ChatStatus;
  store_id: string | null;
  customer_id: string | null;
  user_id: string | null;
  assignee_id: string | null;
  ticket_id: string | null;
  ticket_reference: string | null;
  last_message_at: string;
  last_asked_at: string;
  closed_at: string | null;
  created_at: string;
  messages: ChatMessage[];
};
export type ChatSummary = Omit<Chat, 'messages'>;

/** A chat's file, read with the console's cookies and account headers (an `<img>` cannot send them). */
export async function chatFile(path: string) {
  const res = await apiFetch(path);
  if (!res.ok) throw new Error('This file could not be opened.');
  return res.blob();
}

/** A chat file upload: the file, and an optional caption. */
export function chatForm(file: File, body?: string) {
  const form = new FormData();
  if (body?.trim()) form.set('body', body.trim());
  form.set('file', file, file.name);
  return form;
}

const chatTags = (id: string) => [{ type: 'SupportChat' as const, id }, { type: 'SupportChat' as const, id: 'LIST' }];

/**
 * Live chat in SHQ (`/v1/support/chats`, sessions only): the store's customers' chats, and the reseller's own chat with
 * BitoCard (`/v1/support/bitocard-chat`). Screens poll while a chat is open.
 */
export const resellerChatsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    chats: build.query<List<ChatSummary>, { status?: ChatStatus; q?: string } | void>({
      query: filter => ({ url: '/v1/support/chats', params: params({ limit: 100, ...(filter ?? {}) }) }),
      providesTags: [{ type: 'SupportChat', id: 'LIST' }],
    }),
    chat: build.query<Chat, string>({ query: id => `/v1/support/chats/${id}`, providesTags: (_result, _error, id) => [{ type: 'SupportChat', id }] }),
    replyChat: build.mutation<Chat, { id: string; body: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/support/chats/${id}/messages`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => chatTags(id),
    }),
    attachChat: build.mutation<Chat, { id: string; file: File; body?: string }>({
      query: ({ id, file, body }) => ({ url: `/v1/support/chats/${id}/attachments`, method: 'POST', body: chatForm(file, body) }),
      invalidatesTags: (_result, _error, { id }) => chatTags(id),
    }),
    takeChat: build.mutation<Chat, string>({ query: id => ({ url: `/v1/support/chats/${id}/take`, method: 'POST' }), invalidatesTags: (_result, _error, id) => chatTags(id) }),
    closeChat: build.mutation<Chat, string>({ query: id => ({ url: `/v1/support/chats/${id}/close`, method: 'POST' }), invalidatesTags: (_result, _error, id) => chatTags(id) }),
    chatTicket: build.mutation<Chat, { id: string; subject: string; category: TicketCategory }>({
      query: ({ id, ...body }) => ({ url: `/v1/support/chats/${id}/ticket`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { id }) => [...chatTags(id), { type: 'SupportTicket', id: 'LIST' }],
    }),
    bitocardChat: build.query<{ object: 'support_chat_current'; chat: Chat | null }, void>({ query: () => '/v1/support/bitocard-chat', providesTags: [{ type: 'SupportChat', id: 'BITOCARD' }] }),
    sendBitocardChat: build.mutation<Chat, { body: string }>({
      query: body => ({ url: '/v1/support/bitocard-chat/messages', method: 'POST', body }),
      invalidatesTags: [{ type: 'SupportChat', id: 'BITOCARD' }],
    }),
    attachBitocardChat: build.mutation<Chat, { file: File; body?: string }>({
      query: ({ file, body }) => ({ url: '/v1/support/bitocard-chat/attachments', method: 'POST', body: chatForm(file, body) }),
      invalidatesTags: [{ type: 'SupportChat', id: 'BITOCARD' }],
    }),
    closeBitocardChat: build.mutation<Chat, string>({
      query: id => ({ url: `/v1/support/bitocard-chat/${id}/close`, method: 'POST' }),
      invalidatesTags: [{ type: 'SupportChat', id: 'BITOCARD' }],
    }),
  }),
});

export const {
  useChatsQuery,
  useChatQuery,
  useReplyChatMutation,
  useAttachChatMutation,
  useAttachBitocardChatMutation,
  useTakeChatMutation,
  useCloseChatMutation,
  useChatTicketMutation,
  useBitocardChatQuery,
  useSendBitocardChatMutation,
  useCloseBitocardChatMutation,
} = resellerChatsApi;

export type AiProviderName = 'anthropic' | 'openai' | 'deepseek';

/** The AI behind the reseller's assistants: BitoCard's (a free allowance per store, then charged to the wallet) or their own keys. */
export type SupportAi = {
  object: 'support_ai';
  /** Udozo only: whether its plan includes BitoCard's AI. BitoCard's every store has it. */
  premium?: boolean;
  /** `replies_per_store`: free replies a month; null: no limit. */
  allowance: { replies_per_store: number | null; month_start: string; stores: Array<{ store_id: string; store_name: string; bitocard_replies: number; replies_allowed?: number | null }> };
  providers: Array<{
    provider: AiProviderName;
    label: string;
    /** Models offered on BitoCard's AI. */
    bitocard_models: string[];
    own_key: { provider: AiProviderName; last4: string; models: string[]; checked_at: string; failed_at: string | null } | null;
  }>;
};

export type AiUsageRow = { reseller_id?: string; store_id: string | null; funding: 'bitocard' | 'own'; provider: AiProviderName; model: string; calls: number; input_tokens: number; cached_tokens: number; output_tokens: number; cost_usd: number };
export type AiUsageList = { object: 'list'; month: string; data: AiUsageRow[] };

export const resellerAiApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    supportAi: build.query<SupportAi, void>({ query: () => '/v1/support/ai', providesTags: [{ type: 'SupportAi', id: 'OVERVIEW' }] }),
    saveAiKey: build.mutation<SupportAi['providers'][number]['own_key'], { provider: AiProviderName; api_key: string }>({
      query: ({ provider, ...body }) => ({ url: `/v1/support/ai/keys/${provider}`, method: 'PUT', body }),
      invalidatesTags: [{ type: 'SupportAi', id: 'OVERVIEW' }],
    }),
    deleteAiKey: build.mutation<void, AiProviderName>({ query: provider => ({ url: `/v1/support/ai/keys/${provider}`, method: 'DELETE' }), invalidatesTags: [{ type: 'SupportAi', id: 'OVERVIEW' }] }),
    aiUsage: build.query<AiUsageList, { month?: string } | void>({ query: filter => ({ url: '/v1/support/ai/usage', params: params({ ...(filter ?? {}) }) }), providesTags: [{ type: 'SupportAi', id: 'USAGE' }] }),
  }),
});

export const { useSupportAiQuery, useSaveAiKeyMutation, useDeleteAiKeyMutation, useAiUsageQuery } = resellerAiApi;
