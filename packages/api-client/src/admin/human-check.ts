import { bitocardApi } from '../base';

export type HumanSurfaceKey = 'customer_signin' | 'customer_signup' | 'reseller_signin' | 'reseller_signup';
export type HumanCheckSettings = { object: 'human_check_settings'; app_exempt: boolean; updated_at: string } & Record<HumanSurfaceKey, boolean>;
export type HumanEventKind = 'issued' | 'passed' | 'failed' | 'locked' | 'used' | 'missing' | 'invalid' | 'app_exempt';
export type HumanCheckReport = {
  object: 'human_check_report';
  hours: number;
  settings: HumanCheckSettings;
  counts: Record<Exclude<HumanEventKind, never>, number> & { pass_rate: number | null };
  surfaces: Array<{ surface: HumanSurfaceKey; issued: number; passed: number; failed: number; refused: number; used: number }>;
  suspicious_addresses: Array<{ ip: string | null; events: number }>;
  events: Array<{ id: string; kind: HumanEventKind; surface: HumanSurfaceKey; ip: string | null; user_agent: string | null; email: string | null; detail: string | null; created_at: string }>;
};

/** Settings > Bot protection: BitoCard's human check, where it is asked and everything it saw. */
export const humanCheckAdminApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    humanCheckReport: build.query<HumanCheckReport, { hours?: number; kind?: HumanEventKind; surface?: HumanSurfaceKey; ip?: string }>({
      query: params => ({ url: '/v1/admin/human-check/report', params: Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined && value !== '')) }),
      providesTags: ['HumanCheck'],
    }),
    updateHumanCheckSettings: build.mutation<HumanCheckSettings, Partial<Record<HumanSurfaceKey | 'app_exempt', boolean>>>({
      query: body => ({ url: '/v1/admin/human-check/settings', method: 'PUT', body }),
      invalidatesTags: ['HumanCheck', 'Activity'],
    }),
  }),
});

export const { useHumanCheckReportQuery, useUpdateHumanCheckSettingsMutation } = humanCheckAdminApi;
