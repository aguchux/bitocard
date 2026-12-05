// The library of throwaway email domains: seeded from the public list, every domain allowed until an admin blocks it;
// a blocked domain (or a subdomain of it) cannot sign up for a reseller or customer account, confirm a sign-up email,
// or be added to an account. Operations block, allow, add, remove and refresh from the list; support only reads.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, client, fakeService, resellerClient, startApp } from './helpers.mjs';

let server;
let list;
let operations;
let support;
let prisma;
const password = 'correct horse battery';

before(async () => {
  list = await fakeService(() => ({ headers: { 'content-type': 'text/plain' }, body: '# disposable\nmailinator.com\nbrand-new-throwaway.io\nNot A Domain\n\nanother-temp.net\n' }));
  server = await startApp({ env: { DISPOSABLE_EMAIL_LIST_URL: `${list.url}/list.conf` } });
  operations = await adminClient(server, ['operations']);
  support = await adminClient(server, ['support']);
  const { PrismaService } = await import('../dist/database/prisma.service.js');
  prisma = server.app.get(PrismaService);
});

after(async () => {
  await server?.close();
  await list?.close();
});

const resellerSignup = (email, extra = {}) =>
  client(server.base, { autoIdempotency: true }).post('/v1/auth/signup', { name: 'Ada Obi', email, password, country: 'NG', business_name: 'Ada Digital', ...extra });
const customerSignup = email => client(server.base, { autoIdempotency: true }).post('/v1/store/account/signup', { name: 'Chi Okafor', email, password, country: 'NG' });

describe('email domains', () => {
  test('the library is seeded from the public list, every domain allowed, the best known marked popular', async () => {
    const seeded = await support.get('/v1/admin/email-domains?popular=true&limit=200');
    assert.equal(seeded.status, 200, JSON.stringify(seeded.json));
    assert.ok(seeded.json.counts.total > 10000, 'the public list is in');
    assert.ok(seeded.json.data.some(row => row.domain === 'yopmail.com' && row.popular && !row.blocked && row.source === 'list'));
    assert.ok(seeded.json.data.every(row => row.popular));

    const search = await support.get('/v1/admin/email-domains?q=user@dropmail.me');
    assert.deepEqual(search.json.data.map(row => row.domain), ['dropmail.me']);

    // Allowed by default: a throwaway address can still sign up until an admin blocks its domain.
    assert.equal((await resellerSignup(`first-${Date.now()}@yopmail.com`)).status, 201);
  });

  test('blocking a domain stops reseller and customer sign-ups on it and its subdomains, and allowing it again lets them in', async () => {
    assert.equal((await support.patch('/v1/admin/email-domains/getnada.com', { blocked: true })).status, 403, 'support only reads');
    const blocked = await operations.patch('/v1/admin/email-domains/getnada.com', { blocked: true, note: 'Throwaway inboxes' });
    assert.equal(blocked.status, 200, JSON.stringify(blocked.json));
    assert.deepEqual([blocked.json.blocked, blocked.json.note], [true, 'Throwaway inboxes']);

    const reseller = await resellerSignup(`ada-${Date.now()}@GetNada.com`);
    assert.equal(reseller.status, 400);
    assert.deepEqual([reseller.json.error.code, reseller.json.error.param], ['email_domain_blocked', 'email']);
    assert.equal((await resellerSignup(`ada-${Date.now()}@inbox.getnada.com`)).json.error.code, 'email_domain_blocked', 'subdomains too');
    assert.equal((await customerSignup(`chi-${Date.now()}@getnada.com`)).json.error.code, 'email_domain_blocked');
    const code = await client(server.base, { autoIdempotency: true }).post('/v1/auth/signup/email', { email: `x-${Date.now()}@getnada.com` });
    assert.equal(code.json.error.code, 'email_domain_blocked', 'no sign-up code is sent');
    // A domain that only ends the same way is not caught.
    assert.equal((await customerSignup(`chi-${Date.now()}@notgetnada.com`)).status, 201);

    // Adding the address to an existing account is refused too.
    const owner = await resellerClient(server);
    assert.equal((await owner.browser.post('/v1/auth/emails', { email: `other-${Date.now()}@getnada.com` })).json.error.code, 'email_domain_blocked');

    const audit = await prisma.auditLog.findFirst({ where: { action: 'email_domain.blocked', targetId: 'getnada.com' } });
    assert.ok(audit);

    assert.equal((await operations.patch('/v1/admin/email-domains/getnada.com', { blocked: false })).json.blocked, false);
    assert.equal((await customerSignup(`chi2-${Date.now()}@getnada.com`)).status, 201);
  });

  test('admins add their own domains (blocked by default), remove only those, and block in bulk', async () => {
    const added = await operations.post('/v1/admin/email-domains', { domain: '@Fake-Inbox.example' });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.deepEqual([added.json.domain, added.json.source, added.json.blocked], ['fake-inbox.example', 'admin', true]);
    assert.equal((await customerSignup(`z-${Date.now()}@fake-inbox.example`)).json.error.code, 'email_domain_blocked');
    assert.equal((await operations.post('/v1/admin/email-domains', { domain: 'not a domain' })).status, 400);
    assert.equal((await operations.delete('/v1/admin/email-domains/mailinator.com')).json.error.code, 'listed_domain');
    assert.equal((await operations.delete('/v1/admin/email-domains/fake-inbox.example')).json.deleted, true);
    assert.equal((await customerSignup(`z2-${Date.now()}@fake-inbox.example`)).status, 201);

    assert.equal((await operations.post('/v1/admin/email-domains/bulk', { blocked: true })).json.error.code, 'parameter_missing', 'never everything by accident');
    const bulk = await operations.post('/v1/admin/email-domains/bulk', { blocked: true, popular: true });
    assert.equal(bulk.status, 201, JSON.stringify(bulk.json));
    const popular = await prisma.emailDomain.count({ where: { popular: true } });
    assert.equal(bulk.json.changed, popular);
    assert.equal((await resellerSignup(`b-${Date.now()}@mailinator.com`)).json.error.code, 'email_domain_blocked');
    const counts = (await support.get('/v1/admin/email-domains?status=blocked')).json;
    assert.equal(counts.counts.blocked, popular);

    const named = await operations.post('/v1/admin/email-domains/bulk', { blocked: false, domains: ['mailinator.com', 'YOPMAIL.com'] });
    assert.equal(named.json.changed, 2);
    assert.equal((await operations.post('/v1/admin/email-domains/bulk', { blocked: false, all: true })).json.changed, popular - 2);
    assert.equal(await prisma.emailDomain.count({ where: { blocked: true } }), 0);
  });

  test('refreshing from the list adds only new domains, allowed, and never changes the rest', async () => {
    await operations.patch('/v1/admin/email-domains/mailinator.com', { blocked: true });
    const refreshed = await operations.post('/v1/admin/email-domains/refresh');
    assert.equal(refreshed.status, 201, JSON.stringify(refreshed.json));
    assert.deepEqual([refreshed.json.listed, refreshed.json.added], [3, 2]);
    const fresh = await prisma.emailDomain.findUniqueOrThrow({ where: { domain: 'brand-new-throwaway.io' } });
    assert.deepEqual([fresh.source, fresh.blocked, fresh.popular], ['list', false, false]);
    assert.equal((await prisma.emailDomain.findUniqueOrThrow({ where: { domain: 'mailinator.com' } })).blocked, true);
    assert.equal((await operations.post('/v1/admin/email-domains/refresh')).json.added, 0, 'safe to run again');
    assert.equal((await support.post('/v1/admin/email-domains/refresh')).status, 403);
  });
});
