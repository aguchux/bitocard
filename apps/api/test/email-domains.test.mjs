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
  test('the library is seeded from the public list: the best known blocked by default, every other domain allowed', async () => {
    const seeded = await support.get('/v1/admin/email-domains?popular=true&limit=200');
    assert.equal(seeded.status, 200, JSON.stringify(seeded.json));
    assert.ok(seeded.json.counts.total > 10000, 'the public list is in');
    assert.ok(seeded.json.data.some(row => row.domain === 'yopmail.com' && row.popular && row.blocked && row.source === 'list'));
    assert.ok(seeded.json.data.every(row => row.popular && row.blocked));
    assert.equal(seeded.json.counts.blocked, seeded.json.counts.popular);

    const search = await support.get('/v1/admin/email-domains?q=user@dropmail.me');
    assert.deepEqual(search.json.data.map(row => row.domain), ['dropmail.me']);

    assert.equal((await resellerSignup(`first-${Date.now()}@yopmail.com`)).json.error.code, 'email_domain_blocked', 'popular ones are blocked');
    // Every other listed domain is allowed until an admin blocks it.
    assert.equal((await resellerSignup(`first-${Date.now()}@0-mail.com`)).status, 201);
  });

  test('blocking a domain stops reseller and customer sign-ups on it and its subdomains, and allowing it again lets them in', async () => {
    assert.equal((await support.patch('/v1/admin/email-domains/zetmail.com', { blocked: true })).status, 403, 'support only reads');
    const blocked = await operations.patch('/v1/admin/email-domains/zetmail.com', { blocked: true, note: 'Throwaway inboxes' });
    assert.equal(blocked.status, 200, JSON.stringify(blocked.json));
    assert.deepEqual([blocked.json.blocked, blocked.json.note], [true, 'Throwaway inboxes']);

    const reseller = await resellerSignup(`ada-${Date.now()}@ZetMail.com`);
    assert.equal(reseller.status, 400);
    assert.deepEqual([reseller.json.error.code, reseller.json.error.param], ['email_domain_blocked', 'email']);
    assert.equal((await resellerSignup(`ada-${Date.now()}@inbox.zetmail.com`)).json.error.code, 'email_domain_blocked', 'subdomains too');
    assert.equal((await customerSignup(`chi-${Date.now()}@zetmail.com`)).json.error.code, 'email_domain_blocked');
    const code = await client(server.base, { autoIdempotency: true }).post('/v1/auth/signup/email', { email: `x-${Date.now()}@zetmail.com` });
    assert.equal(code.json.error.code, 'email_domain_blocked', 'no sign-up code is sent');
    // A domain that only ends the same way is not caught.
    assert.equal((await customerSignup(`chi-${Date.now()}@notzetmail.com`)).status, 201);

    // Adding the address to an existing account is refused too.
    const owner = await resellerClient(server);
    assert.equal((await owner.browser.post('/v1/auth/emails', { email: `other-${Date.now()}@zetmail.com` })).json.error.code, 'email_domain_blocked');

    const audit = await prisma.auditLog.findFirst({ where: { action: 'email_domain.blocked', targetId: 'zetmail.com' } });
    assert.ok(audit);

    assert.equal((await operations.patch('/v1/admin/email-domains/zetmail.com', { blocked: false })).json.blocked, false);
    assert.equal((await customerSignup(`chi2-${Date.now()}@zetmail.com`)).status, 201);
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
    const popular = await prisma.emailDomain.count({ where: { popular: true } });
    const named = await operations.post('/v1/admin/email-domains/bulk', { blocked: false, domains: ['mailinator.com', 'YOPMAIL.com'] });
    assert.equal(named.status, 201, JSON.stringify(named.json));
    assert.equal(named.json.changed, 2);
    assert.equal((await resellerSignup(`b-${Date.now()}@mailinator.com`)).status, 201, 'allowed again');
    const bulk = await operations.post('/v1/admin/email-domains/bulk', { blocked: true, popular: true });
    assert.equal(bulk.json.changed, 2);
    assert.equal((await support.get('/v1/admin/email-domains?status=blocked')).json.counts.blocked, popular);
    assert.equal((await operations.post('/v1/admin/email-domains/bulk', { blocked: false, all: true })).json.changed, popular);
    assert.equal(await prisma.emailDomain.count({ where: { blocked: true } }), 0);
    assert.equal((await operations.post('/v1/admin/email-domains/bulk', { blocked: true, popular: true })).json.changed, popular, 'back as they were');
  });

  test('refreshing from the list adds only new domains, allowed, and never changes the rest', async () => {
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

describe('accounts already on a blocked domain', () => {
  test('are warned at once, closed 24 hours later, kept while something stands in the way, and can be spared', async () => {
    const { EmailDomainAccountsService } = await import('../dist/email-domains/accounts.js');
    const { EmailService } = await import('../dist/notifications/email.service.js');
    const accounts = server.app.get(EmailDomainAccountsService);
    const outbox = server.app.get(EmailService).outbox;
    const domain = `closing-${Date.now()}.example`;
    assert.equal((await operations.post('/v1/admin/email-domains', { domain, blocked: false })).status, 201);

    const stamp = Date.now();
    const shopper = await customerSignup(`shopper-${stamp}@${domain}`);
    const spared = await customerSignup(`spared-${stamp}@mail.${domain}`);
    const owner = await resellerSignup(`owner-${stamp}@${domain}`);
    const teamOwner = await resellerSignup(`team-${stamp}@${domain}`);
    const keeper = await resellerSignup(`keeper-${stamp}@${domain}`);
    for (const made of [shopper, spared, owner, teamOwner, keeper]) assert.equal(made.status, 201, JSON.stringify(made.json));
    const ownerReseller = owner.json.memberships[0].reseller.id;
    // Someone else still uses this reseller account: it is kept.
    const staff = await prisma.user.create({ data: { realm: 'reseller', email: `staff-${stamp}@example.com`, name: 'Staff Member' } });
    await prisma.resellerMember.create({ data: { resellerId: teamOwner.json.memberships[0].reseller.id, userId: staff.id, role: 'admin' } });

    const now = new Date();
    // Accounts earlier tests made on popular domains while they were allowed are found too: spared here, so the counts
    // below are this test's own.
    await accounts.run(now);
    await prisma.emailDomainClosure.updateMany({ data: { sparedAt: now } });
    assert.equal((await accounts.run(now)).found, 0, 'nothing on allowed domains');
    assert.equal((await operations.patch(`/v1/admin/email-domains/${domain}`, { blocked: true })).json.blocked, true);

    const first = await accounts.run(now);
    assert.equal(first.found, 5);
    // A real block: signed out everywhere, and signing in again is refused.
    assert.equal(await prisma.customerSession.count({ where: { customerId: shopper.json.customer.id, revokedAt: null } }), 0);
    assert.equal(await prisma.session.count({ where: { userId: owner.json.user.id, revokedAt: null } }), 0);
    const customerSignIn = await client(server.base, { autoIdempotency: true }).post('/v1/store/account/signin', { email: `shopper-${stamp}@${domain}`, password });
    assert.equal(customerSignIn.json.error?.code, 'email_domain_blocked', JSON.stringify(customerSignIn.json));
    const resellerSignIn = await client(server.base, { autoIdempotency: true }).post('/v1/auth/signin', { identifier: `owner-${stamp}@${domain}`, password });
    assert.equal(resellerSignIn.json.error?.code, 'email_domain_blocked', JSON.stringify(resellerSignIn.json));
    assert.equal((await client(server.base, { autoIdempotency: true }).post('/v1/auth/signin', { identifier: `owner-${stamp}@${domain}`, password: 'wrong password here' })).json.error.code, 'invalid_credentials', 'never told without the password');
    assert.ok(outbox.some(mail => mail.to === `shopper-${stamp}@${domain}` && /closed in 24 hours/.test(mail.subject)));
    assert.ok(outbox.some(mail => mail.to === `owner-${stamp}@${domain}` && /Seller HQ account will be closed/.test(mail.subject)));
    assert.equal((await accounts.run(now)).found, 0, 'warned once');

    // A reseller who made a permanent address primary is no longer on the list.
    await prisma.user.update({ where: { id: keeper.json.user.id }, data: { email: `keeper-${stamp}@example.com` } });

    const list = await support.get('/v1/admin/email-domains/accounts');
    assert.equal(list.status, 200, JSON.stringify(list.json));
    assert.equal(list.json.counts.waiting, 5);
    const sparedRow = list.json.data.find(row => row.email === `spared-${stamp}@mail.${domain}`);
    assert.equal((await support.post(`/v1/admin/email-domains/accounts/${sparedRow.id}/spare`)).status, 403);
    assert.equal((await operations.post(`/v1/admin/email-domains/accounts/${sparedRow.id}/spare`)).json.status, 'spared');

    // Not before the 24 hours.
    const early = await accounts.run(new Date(now.getTime() + 60 * 60 * 1000));
    assert.deepEqual([early.closed, early.cleared], [0, 1]);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: shopper.json.customer.id } })).deletedAt, null);

    const due = await accounts.run(new Date(now.getTime() + 25 * 60 * 60 * 1000));
    assert.deepEqual([due.closed, due.kept], [2, 1]);
    const gone = await prisma.customer.findUniqueOrThrow({ where: { id: shopper.json.customer.id } });
    assert.ok(gone.deletedAt);
    assert.equal(gone.email.endsWith('@deleted.bitocard.invalid'), true);
    const closedUser = await prisma.user.findUniqueOrThrow({ where: { id: owner.json.user.id } });
    assert.deepEqual([closedUser.status, closedUser.email.endsWith('@deleted.bitocard.invalid')], ['disabled', true]);
    assert.equal((await prisma.reseller.findUniqueOrThrow({ where: { id: ownerReseller } })).status, 'suspended');
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: teamOwner.json.user.id } })).status, 'active');
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: spared.json.customer.id } })).deletedAt, null);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'email_domain.account_closed', targetId: shopper.json.customer.id } }));

    const after = (await support.get('/v1/admin/email-domains/accounts?status=kept')).json;
    assert.deepEqual(after.data.map(row => [row.email, row.kept_reasons.map(reason => reason.code)]), [[`team-${stamp}@${domain}`, ['reseller_has_team']]]);
    assert.equal(after.counts.closed, 2);
    // A signed-in session of a closed account no longer works.
    assert.equal((await accounts.run(new Date(now.getTime() + 26 * 60 * 60 * 1000))).closed, 0, 'closed once');
  });

  test('money they hold is moved to the fraud reserve by Helen and they are deleted at the next run; a spared one gets it back', async () => {
    const { EmailDomainAccountsService } = await import('../dist/email-domains/accounts.js');
    const { LedgerService } = await import('../dist/ledger/ledger.service.js');
    const accounts = server.app.get(EmailDomainAccountsService);
    const ledger = server.app.get(LedgerService);
    const fund = (owner, kind, currency, amount) =>
      ledger.post({
        mode: 'live',
        type: 'adjustment',
        reference: `test-fund:${JSON.stringify(owner)}:${kind}:${currency}`,
        description: 'Test funds',
        lines: [
          { account: { kind: 'adjustments', currency }, debit: amount },
          { account: { kind, currency, ...owner }, credit: amount },
        ],
      });
    const balance = async (owner, kind, currency) => (await prisma.ledgerAccount.findFirst({ where: { ...owner, kind, currency, mode: 'live' } }))?.balanceMinor ?? 0n;
    const reserve = async currency => (await prisma.ledgerAccount.findFirst({ where: { kind: 'fraud_reserve', mode: 'live', currency } }))?.balanceMinor ?? 0n;

    const domain = `funded-${Date.now()}.example`;
    assert.equal((await operations.post('/v1/admin/email-domains', { domain, blocked: false })).status, 201);
    const stamp = Date.now();
    const shopper = (await customerSignup(`rich-${stamp}@${domain}`)).json.customer;
    const kept = (await customerSignup(`kept-${stamp}@${domain}`)).json.customer;
    const owner = await resellerSignup(`seller-${stamp}@${domain}`);
    const resellerId = owner.json.memberships[0].reseller.id;
    await fund({ customerId: shopper.id }, 'customer_wallet', 'NGN', 250000n);
    await fund({ customerId: shopper.id }, 'spin_rewards', 'NGN', 5000n);
    await fund({ customerId: kept.id }, 'customer_wallet', 'NGN', 40000n);
    await fund({ resellerId }, 'reseller_funding', 'NGN', 100000n);
    const before = await reserve('NGN');

    const now = new Date();
    await accounts.run(now);
    await prisma.emailDomainClosure.updateMany({ where: { closedAt: null }, data: { sparedAt: now } });
    assert.equal((await operations.patch(`/v1/admin/email-domains/${domain}`, { blocked: true })).json.blocked, true);
    assert.equal((await accounts.run(now)).found, 3);

    // Due: the money moves to the reserve, and nothing is deleted in the same run.
    const due = await accounts.run(new Date(now.getTime() + 25 * 60 * 60 * 1000));
    assert.deepEqual([due.closed, due.kept], [0, 3]);
    assert.equal(await balance({ customerId: shopper.id }, 'customer_wallet', 'NGN'), 0n);
    assert.equal(await balance({ customerId: shopper.id }, 'spin_rewards', 'NGN'), 0n);
    assert.equal(await balance({ resellerId }, 'reseller_funding', 'NGN'), 0n);
    assert.equal((await reserve('NGN')) - before, 395000n);
    const credit = await prisma.fraudReserveCredit.findFirstOrThrow({ where: { subjectId: shopper.id } });
    assert.deepEqual([credit.suspectId, credit.amountMinor, credit.email, /blocked email domain/.test(credit.reason)], [null, 255000n, `rich-${stamp}@${domain}`, true]);
    assert.ok(credit.closureId);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'helen.closure_funds_reserved', targetId: resellerId } }));
    const kepts = (await support.get('/v1/admin/email-domains/accounts?status=kept')).json.data.filter(row => row.domain === domain);
    assert.ok(kepts.every(row => row.kept_reasons.map(reason => reason.code).join() === 'moved_to_reserve'));

    // An admin spares one before the next run: its money comes back.
    const keptRow = kepts.find(row => row.email === `kept-${stamp}@${domain}`);
    assert.equal((await operations.post(`/v1/admin/email-domains/accounts/${keptRow.id}/spare`)).json.status, 'spared');
    assert.equal(await balance({ customerId: kept.id }, 'customer_wallet', 'NGN'), 40000n);

    // The next run deletes the rest.
    const next = await accounts.run(new Date(now.getTime() + 26 * 60 * 60 * 1000));
    assert.equal(next.closed, 2);
    assert.ok((await prisma.customer.findUniqueOrThrow({ where: { id: shopper.id } })).deletedAt);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: kept.id } })).deletedAt, null);
    assert.equal((await prisma.reseller.findUniqueOrThrow({ where: { id: resellerId } })).status, 'suspended');
    assert.equal((await reserve('NGN')) - before, 355000n);
  });
});
