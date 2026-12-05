// The admin home's at-a-glance view: what waits on the team and every area's counts, including the blocked email
// domains and the accounts on them; admins only, never personal details.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, client, resellerClient, startApp } from './helpers.mjs';

let server;
let support;
let operations;

before(async () => {
  server = await startApp();
  support = await adminClient(server, ['support']);
  operations = await adminClient(server, ['operations']);
});

after(async () => {
  await server?.close();
});

describe('admin glance', () => {
  test('counts every area for the period, with what needs attention and the blocks', async () => {
    const reseller = await resellerClient(server, { country: 'GH' });
    const stamp = Date.now();
    const shopper = await client(server.base, { autoIdempotency: true }).post('/v1/store/account/signup', { name: 'Ada Obi', email: `ada-${stamp}@example.com`, password: 'correct horse battery', country: 'NG' });
    assert.equal(shopper.status, 201, JSON.stringify(shopper.json));
    assert.equal((await operations.post('/v1/admin/email-domains', { domain: `glance-${stamp}.example`, note: 'Test' })).status, 201);

    const res = await support.get('/v1/admin/overview/glance?days=7');
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const glance = res.json;
    assert.deepEqual([glance.object, glance.mode, glance.days], ['admin_glance', 'live', 7]);
    assert.equal(glance.signups.length, 7);
    assert.ok(glance.signups.reduce((sum, item) => sum + item.customers, 0) >= 1);
    assert.ok(glance.customers.total >= 1 && glance.customers.new >= 1);
    assert.ok(glance.resellers.pending + glance.resellers.active >= 1 && glance.resellers.new >= 1);
    const ghana = glance.countries.find(item => item.country === 'GH');
    assert.ok(ghana && ghana.resellers >= 1);
    assert.ok(glance.countries.find(item => item.country === 'NG')?.customers >= 1);

    for (const key of ['orders_review', 'chargebacks', 'disputes', 'bank_deposits', 'verifications', 'tickets', 'chats', 'blocked_accounts']) {
      const item = glance.attention.find(entry => entry.key === key);
      assert.ok(item && typeof item.count === 'number' && item.href.startsWith('/'), key);
    }
    for (const section of ['stores', 'orders', 'money', 'risk', 'support', 'identity', 'catalogue', 'trades', 'engagement', 'developers', 'blocks']) assert.ok(glance[section], section);
    assert.ok(glance.blocks.email_domains.total > 10000);
    assert.equal(glance.blocks.email_domains.popular_blocked, glance.blocks.email_domains.popular, 'popular ones blocked by default');
    assert.equal(glance.blocks.email_domains.added_by_admins, 1);
    assert.equal(glance.blocks.email_domains.recently_blocked[0].domain, `glance-${stamp}.example`);
    assert.equal(typeof glance.blocks.blocked_accounts.waiting, 'number');
    assert.ok(!JSON.stringify(glance).includes(`ada-${stamp}@example.com`), 'no personal details');

    assert.equal((await support.get('/v1/admin/overview/glance?mode=test&days=30')).json.signups.length, 30);
    assert.equal((await reseller.browser.get('/v1/admin/overview/glance')).status, 401);
  });
});
