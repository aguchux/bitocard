import { describe, expect, it } from 'vitest';
import { vtpassSandboxReport, type VtpassSandboxService, type VtpassSandboxTest } from '../src/admin/vtpass-sandbox';

const services: VtpassSandboxService[] = [
  { key: 'mtn', group: 'Airtime Recharge', label: 'MTN Airtime VTU', service_id: 'mtn', kind: 'airtime', scenarios: ['success', 'pending', 'failed'] },
  { key: 'glo', group: 'Airtime Recharge', label: 'GLO Airtime VTU', service_id: 'glo', kind: 'airtime', scenarios: ['success'] },
  { key: 'dstv', group: 'TV Subscription', label: 'DSTV Subscription', service_id: 'dstv', kind: 'tv', scenarios: ['success'] },
];

const run = (service: string, scenario: VtpassSandboxTest['scenario'], requestId: string, over: Partial<VtpassSandboxTest> = {}): VtpassSandboxTest => ({
  object: 'vtpass_sandbox_test',
  id: requestId,
  service,
  service_id: service,
  label: service,
  group: null,
  scenario,
  scenario_label: scenario,
  request_id: requestId,
  status: 'delivered',
  response_code: '000',
  response_description: null,
  transaction_id: null,
  details: {},
  note: null,
  created_at: '2026-12-12T09:00:00.000Z',
  checked_at: null,
  ...over,
});

describe('the VTpass sandbox report', () => {
  it('lists each service under its group with the latest request ID per scenario, leaving out refused sends', () => {
    // Newest first, as the API lists them.
    const report = vtpassSandboxReport(services, [
      run('mtn', 'success', '202612121000NEW'),
      run('mtn', 'pending', '202612121000PEND', { status: 'pending', response_code: '099' }),
      run('mtn', 'success', '202612120900OLD'),
      run('glo', 'success', '202612121000ERR', { status: 'ERROR', response_code: null }),
    ]);
    expect(report).toContain('Airtime Recharge\n  MTN Airtime VTU (mtn)\n    Successful: 202612121000NEW (000 delivered)\n    Pending: 202612121000PEND (099 pending)');
    expect(report).not.toContain('OLD');
    expect(report).toMatch(/GLO Airtime VTU \(glo\)\n {4}Not run yet\./);
    expect(report).toMatch(/\n\nTV Subscription\n {2}DSTV Subscription \(dstv\)\n {4}Not run yet\./);
  });
});
