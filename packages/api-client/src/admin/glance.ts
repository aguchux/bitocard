import { bitocardApi } from '../base';
import type { Mode } from './types';

export type GlanceAttention = { key: string; label: string; count: number; href: string; tone: 'red' | 'amber' | 'blue' };
type Statuses = { pending: number; processing: number; paid: number; failed: number };
type PaymentCounts = { succeeded: number; pending: number; failed: number };

/** The admin home's at-a-glance view (`AdminGlanceService`): what waits on the team and every area, as counts. */
export type Glance = {
  object: 'admin_glance';
  mode: Mode;
  days: number;
  generated_at: string;
  attention: GlanceAttention[];
  customers: { total: number; new: number; previous_new: number; suspended: number; deleted: number; no_country: number };
  resellers: { total: number; active: number; pending: number; suspended: number; test_accounts: number; new: number; previous_new: number };
  signups: Array<{ date: string; customers: number; resellers: number }>;
  countries: Array<{ country: string; customers: number; resellers: number; active_resellers: number }>;
  stores: { published: number; draft: number; suspended: number; created: number; domains: { active: number; pending: number; failed: number }; addresses_failed: number };
  orders: {
    total: number;
    completed: number;
    failed: number;
    refunded: number;
    processing_now: number;
    needs_review: number;
    by_category: Array<{ category: string; count: number }>;
    top_products: Array<{ id: string; key: string | null; name: string; count: number }>;
    top_resellers: Array<{ id: string; name: string; house: boolean; count: number }>;
    checkouts: Record<'awaiting_payment' | 'paid' | 'completed' | 'failed' | 'refund_pending' | 'refunded', number>;
  };
  money: {
    reseller_top_ups: PaymentCounts;
    customer_top_ups: PaymentCounts;
    checkouts_paid: PaymentCounts;
    bank_transfers: PaymentCounts;
    manual_top_ups: number;
    account_numbers: number;
    payouts: Statuses;
    customer_payouts: Statuses;
    invoices_unpaid: number;
    invoices_overdue: number;
  };
  risk: { chargebacks: { open: number; lost: number; new: number }; disputes: { with_resellers: number; with_bitocard: number; new: number } };
  support: {
    tickets: { bitocard_open: number; bitocard_pending: number; resellers_open: number; new: number; resolved: number };
    chats: { waiting: number; with_staff: number; with_assistant: number; stores_open: number; new: number };
    assistants_active: number;
  };
  identity: { in_progress: number; in_review: number; approved: number; declined: number; verify_to_review: number };
  catalogue: { products: number; listed: number; suppliers_enabled: number; suppliers: number; stock_available: number; stock_sold: number; supplier_notices_failed: number };
  trades: {
    airtime: { sales_to_check: number; purchases_to_send: number; new: number };
    gift_card_sales: { pending: number; new: number };
    bank_deposits: { to_check: number; new: number };
    vpn_active: number;
  };
  engagement: { gifts_sent: number; gifts_open: number; spins: number; promotions: Record<string, number> };
  developers: { api_keys: number; webhook_endpoints: number; webhook_endpoints_disabled: number; connections: Record<'active' | 'pending_review' | 'suspended' | 'rejected', number> };
  blocks: {
    email_domains: {
      total: number;
      blocked: number;
      allowed: number;
      popular: number;
      popular_blocked: number;
      added_by_admins: number;
      recently_blocked: Array<{ domain: string; blocked_at: string | null; popular: boolean; source: string }>;
    };
    blocked_accounts: { waiting: number; kept: number; deleted: number };
    suspended: { resellers: number; customers: number; store_domains: number; connections: number; assistants: number };
    /** Mobile numbers nothing is sent to (Settings > Fraud controls). */
    blocked_numbers?: number;
    /** Refused or failed by the human check in the last 24 hours (Settings > Bot protection). */
    bot_checks_failed_today?: number;
  };
};

export const glanceApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    glance: build.query<Glance, { days: number; mode: Mode }>({
      query: params => ({ url: '/v1/admin/overview/glance', params }),
      providesTags: ['Overview', 'EmailDomains'],
    }),
  }),
});

export const { useGlanceQuery } = glanceApi;
