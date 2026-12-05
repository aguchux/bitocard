import { bitocardApi } from '../base';

/** A throwaway email domain in the library (`EmailDomainsService`): allowed until an admin blocks it. */
export type EmailDomainRow = {
  object: 'email_domain';
  domain: string;
  /** `list`: from the public list of disposable domains; `admin`: added by hand. */
  source: 'list' | 'admin';
  popular: boolean;
  blocked: boolean;
  blocked_at: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailDomainCounts = { total: number; blocked: number; allowed: number; popular: number; admin: number };
export type EmailDomainList = { object: 'list'; data: EmailDomainRow[]; matched: number; has_more: boolean; counts: EmailDomainCounts };
export type EmailDomainFilter = { q?: string; status?: 'blocked' | 'allowed'; popular?: boolean; source?: 'list' | 'admin'; limit?: number; offset?: number };
export type EmailDomainBulk = {
  blocked: boolean;
  domains?: string[];
  all?: boolean;
  q?: string;
  status?: 'blocked' | 'allowed';
  popular?: boolean;
  source?: 'list' | 'admin';
};

const params = (filter: EmailDomainFilter) =>
  Object.fromEntries(
    Object.entries({ ...filter, popular: filter.popular ? 'true' : undefined }).filter(([, value]) => value !== undefined && value !== ''),
  );

/** Settings > Email domains: the library of throwaway email domains, blocked and allowed by operations. */
export const emailDomainsApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    emailDomains: build.query<EmailDomainList, EmailDomainFilter>({
      query: filter => ({ url: '/v1/admin/email-domains', params: params(filter) }),
      providesTags: ['EmailDomains'],
    }),
    updateEmailDomain: build.mutation<EmailDomainRow, { domain: string; blocked?: boolean; note?: string | null }>({
      query: ({ domain, ...body }) => ({ url: `/v1/admin/email-domains/${encodeURIComponent(domain)}`, method: 'PATCH', body }),
      invalidatesTags: ['EmailDomains', 'Activity'],
    }),
    addEmailDomain: build.mutation<EmailDomainRow, { domain: string; blocked?: boolean; note?: string }>({
      query: body => ({ url: '/v1/admin/email-domains', method: 'POST', body }),
      invalidatesTags: ['EmailDomains', 'Activity'],
    }),
    removeEmailDomain: build.mutation<{ domain: string; deleted: true }, string>({
      query: domain => ({ url: `/v1/admin/email-domains/${encodeURIComponent(domain)}`, method: 'DELETE' }),
      invalidatesTags: ['EmailDomains', 'Activity'],
    }),
    bulkEmailDomains: build.mutation<{ blocked: boolean; changed: number }, EmailDomainBulk>({
      query: body => ({ url: '/v1/admin/email-domains/bulk', method: 'POST', body }),
      invalidatesTags: ['EmailDomains', 'Activity'],
    }),
    refreshEmailDomains: build.mutation<{ listed: number; added: number }, void>({
      query: () => ({ url: '/v1/admin/email-domains/refresh', method: 'POST' }),
      invalidatesTags: ['EmailDomains', 'Activity'],
    }),
  }),
});

export const {
  useEmailDomainsQuery,
  useUpdateEmailDomainMutation,
  useAddEmailDomainMutation,
  useRemoveEmailDomainMutation,
  useBulkEmailDomainsMutation,
  useRefreshEmailDomainsMutation,
} = emailDomainsApi;
