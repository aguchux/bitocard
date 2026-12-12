import { bitocardApi } from '../base';

export type VtpassScenario = 'success' | 'pending' | 'unexpected' | 'no_response' | 'timeout' | 'failed';

export const vtpassScenarioLabels: Record<VtpassScenario, string> = {
  success: 'Successful',
  pending: 'Pending',
  unexpected: 'Unexpected response',
  no_response: 'No response',
  timeout: 'Timeout',
  failed: 'Failed',
};

export type VtpassSandboxService = {
  key: string;
  group: string;
  label: string;
  service_id: string;
  kind: 'airtime' | 'data' | 'smile' | 'foreign' | 'jamb' | 'waec' | 'electricity' | 'tv' | 'startimes' | 'other';
  /** The scenarios VTpass's sandbox has a number for. */
  scenarios: VtpassScenario[];
};

/** One request to VTpass's sandbox, as `VtpassSandboxService.present` returns it. */
export type VtpassSandboxTest = {
  object: 'vtpass_sandbox_test';
  id: string;
  service: string;
  service_id: string;
  label: string;
  group: string | null;
  scenario: VtpassScenario;
  scenario_label: string;
  /** The request_id sent to VTpass: what VTpass asks for at sign-off. */
  request_id: string;
  /** VTpass's transaction status (delivered, pending, failed…), or SENDING, UNCLEAR and ERROR on our side. */
  status: string;
  response_code: string | null;
  response_description: string | null;
  transaction_id: string | null;
  details: Record<string, unknown>;
  note: string | null;
  created_at: string;
  checked_at: string | null;
};

export type VtpassSandboxOverview = {
  object: 'vtpass_sandbox';
  sandbox: boolean;
  configured: boolean;
  services: VtpassSandboxService[];
  tests: VtpassSandboxTest[];
};

export type VtpassSandboxRun = {
  service: string;
  scenario: VtpassScenario;
  variation_code?: string;
  amount?: number;
  meter_type?: 'prepaid' | 'postpaid';
  subscription_type?: 'change' | 'renew';
  email?: string;
};

/** Operations and finance: requests to VTpass's sandbox for every service and scenario, with their request_ids. */
export const adminVtpassSandboxApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    vtpassSandbox: build.query<VtpassSandboxOverview, void>({
      query: () => '/v1/admin/vtpass-sandbox',
      providesTags: ['VtpassSandbox'],
    }),
    vtpassSandboxVariations: build.query<{ object: 'list'; data: Array<{ code: string; name: string; amount: number }> }, string>({
      query: key => `/v1/admin/vtpass-sandbox/services/${encodeURIComponent(key)}/variations`,
    }),
    vtpassSandboxRun: build.mutation<VtpassSandboxTest, VtpassSandboxRun>({
      query: body => ({ url: '/v1/admin/vtpass-sandbox/tests', method: 'POST', body }),
      invalidatesTags: ['VtpassSandbox', 'Activity'],
    }),
    vtpassSandboxRequery: build.mutation<VtpassSandboxTest, string>({
      query: id => ({ url: `/v1/admin/vtpass-sandbox/tests/${id}/requery`, method: 'POST' }),
      invalidatesTags: ['VtpassSandbox'],
    }),
  }),
});

export const { useVtpassSandboxQuery, useVtpassSandboxVariationsQuery, useVtpassSandboxRunMutation, useVtpassSandboxRequeryMutation } = adminVtpassSandboxApi;

/**
 * The report to send VTpass: every service in its form's order, grouped as the form groups them, each scenario with
 * the latest request_id that reached VTpass (refused sends are left out) and what VTpass answered.
 */
export function vtpassSandboxReport(services: VtpassSandboxService[], tests: VtpassSandboxTest[]) {
  const lines = ['BitoCard: VTpass sandbox test request IDs', ''];
  let group = '';
  for (const service of services) {
    if (service.group !== group) {
      if (group) lines.push('');
      group = service.group;
      lines.push(group);
    }
    lines.push(`  ${service.label} (${service.service_id})`);
    const runs = tests.filter(test => test.service === service.key && test.status !== 'ERROR');
    if (!runs.length) {
      lines.push('    Not run yet.');
      continue;
    }
    for (const scenario of service.scenarios) {
      // Tests come newest first: the first of each scenario is the latest.
      const latest = runs.find(test => test.scenario === scenario);
      if (!latest) continue;
      const answer = [latest.response_code, latest.status].filter(Boolean).join(' ');
      lines.push(`    ${vtpassScenarioLabels[scenario]}: ${latest.request_id} (${answer})`);
    }
  }
  return lines.join('\n').trimEnd();
}
