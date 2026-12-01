import { describe, expect, it } from 'vitest';
import { prestmitSandboxReport, type PrestmitSandboxTest } from '../src/admin/prestmit-sandbox';

const run = (kind: PrestmitSandboxTest['kind'], over: Partial<PrestmitSandboxTest> = {}): PrestmitSandboxTest => ({
  object: 'prestmit_sandbox_test',
  id: kind,
  kind,
  label: kind,
  unique_identifier: `bc_pt_${kind}`,
  provider_reference: `PM-${kind}`,
  status: 'COMPLETED',
  details: {},
  note: null,
  webhooks: [],
  created_at: '2026-12-01T09:00:00.000Z',
  checked_at: null,
  ...over,
});

describe('the Prestmit sandbox report', () => {
  it('lists every flow in Prestmit’s order with both references, the status and webhooks, leaving out failed sends', () => {
    const report = prestmitSandboxReport([
      run('withdrawal', { status: 'REJECTED', note: 'Bank unavailable', webhooks: [{ event: 'withdrawal-request.rejected', status: 'REJECTED', received_at: '2026-12-01T10:00:00.000Z' }] }),
      run('sell_approved'),
      run('buy', { status: 'ERROR', provider_reference: null }),
    ]);
    const lines = report.split('\n');
    expect(lines.findIndex(line => line.startsWith('1.'))).toBeLessThan(lines.findIndex(line => line.startsWith('4.')));
    expect(report).toContain('Prestmit reference: PM-sell_approved · our uniqueIdentifier: bc_pt_sell_approved');
    expect(report).toContain('Status: REJECTED (Bank unavailable)');
    expect(report).toContain('withdrawal-request.rejected at 2026-12-01T10:00:00.000Z');
    expect(report).toMatch(/2\. Sell gift card: rejected\n {3}Not run yet\./);
    expect(report).toMatch(/3\. Buy gift card\n {3}Not run yet\./);
  });
});
