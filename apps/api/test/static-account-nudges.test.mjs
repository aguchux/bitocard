// Refused static bank accounts: the email asking people to try again (sorry first, the service works, what usually
// causes a refusal, the link), sent by admins from Orders > Static accounts at most once in 24 hours per person, and by
// Helen's hourly job 24 hours after a refusal nobody followed up, so everyone refused hears from us at least once.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, resellerClient, startApp } from './helpers.mjs';

let server;
let prisma;
let email;
let support;
const house = '00000000-0000-4000-8000-0000000000b2';
const dayAgo = hours => new Date(Date.now() - hours * 60 * 60_000);

before(async () => {
  server = await startApp({ env: { CRON_SECRET: 'cron-secret' } });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  email = server.app.get((await import('../dist/notifications/email.service.js')).EmailService);
  support = await adminClient(server, ['support']);
});

after(async () => server?.close());

const cron = job => fetch(`${server.base}/v1/cron/${job}`, { headers: { authorization: 'Bearer cron-secret' } }).then(async res => (await res.json()).result);
const mails = to => email.outbox.filter(item => item.to === to && item.subject.startsWith('Sorry, your account number'));

async function refused({ resellerId, customerId = null, provider = 'paystack', hours = 30, currency = 'NGN', status = 'refused' }) {
  const reference = `bc_${customerId ? 'rc' : 'ra'}_live_${(customerId ?? resellerId).replaceAll('-', '')}`;
  const row = await prisma.reservedAccountRequest.create({ data: { provider, reference, mode: 'live', resellerId, customerId, currency, status, attempts: 2, lastError: 'paystack: A first name, last name and local phone number are required' } });
  await prisma.$executeRaw`UPDATE reserved_account_requests SET updated_at = ${dayAgo(hours)} WHERE id = ${row.id}::uuid`;
  return row;
}

describe('emails to people whose static account was refused', () => {
  test('an admin emails the owner: sorry first, the BVN name and mobile, the link; then not again for 24 hours', async () => {
    const owner = await resellerClient(server, { name: 'Ada Obi' });
    const row = await refused({ resellerId: owner.resellerId, hours: 2 });

    const listed = await support.get(`/v1/admin/reserved-accounts?reseller_id=${owner.resellerId}&mode=live`);
    assert.equal(listed.status, 200);
    assert.equal(listed.json.data[0].retry_email, null);

    const sent = await support.post(`/v1/admin/reserved-accounts/${row.id}/retry-email`);
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    assert.equal(sent.json.to, owner.email);
    assert.equal(sent.json.count, 1);
    const [message] = mails(owner.email);
    assert.ok(message, 'the email was sent');
    assert.match(message.text, /We’re sorry your account number was not opened/);
    assert.ok(message.text.indexOf('sorry') < message.text.indexOf('What usually causes'), 'the apology comes first');
    assert.match(message.text, /BitoCard SHQ/);
    assert.match(message.text, /BVN record/);
    assert.match(message.text, /mobile number/);
    assert.match(message.text, /\/wallet\/reserved-accounts/);

    const again = await support.post(`/v1/admin/reserved-accounts/${row.id}/retry-email`);
    assert.equal(again.status, 409);
    assert.equal(again.json.error.code, 'nudge_too_soon');
    assert.equal(mails(owner.email).length, 1);

    const after = await support.get(`/v1/admin/reserved-accounts?reseller_id=${owner.resellerId}&mode=live`);
    assert.equal(after.json.data[0].retry_email.last_sent_by, 'admin');

    // A day on, the admin may send it again.
    await prisma.staticAccountNudge.updateMany({ where: { resellerId: owner.resellerId }, data: { createdAt: dayAgo(25) } });
    const later = await support.post(`/v1/admin/reserved-accounts/${row.id}/retry-email`);
    assert.equal(later.status, 200);
    assert.equal(later.json.count, 2);
    assert.equal(mails(owner.email).length, 2);
  });

  test('only refused requests, and never once the account number has opened', async () => {
    const owner = await resellerClient(server);
    const open = await refused({ resellerId: owner.resellerId, status: 'active' });
    assert.equal((await support.post(`/v1/admin/reserved-accounts/${open.id}/retry-email`)).json.error.code, 'request_not_refused');
    const row = await refused({ resellerId: owner.resellerId, provider: 'flutterwave' });
    assert.equal((await support.post(`/v1/admin/reserved-accounts/${row.id}/retry-email`)).json.error.code, 'account_already_open');
  });

  test('Helen emails everyone refused over 24 hours ago whom nobody emailed, once per person', async () => {
    const owner = await resellerClient(server);
    await refused({ resellerId: owner.resellerId, provider: 'flutterwave', hours: 30 });
    await refused({ resellerId: owner.resellerId, provider: 'paystack', hours: 26 });
    const fresh = await resellerClient(server);
    await refused({ resellerId: fresh.resellerId, hours: 3 });
    const customer = await prisma.customer.create({ data: { storeId: house, email: `chi${Date.now()}@example.com`, name: 'Chi Eze', passwordHash: 'x' } });
    await refused({ resellerId: owner.resellerId, customerId: customer.id, hours: 48 });
    const emailedAlready = await resellerClient(server);
    const done = await refused({ resellerId: emailedAlready.resellerId, hours: 72 });
    await prisma.staticAccountNudge.create({ data: { requestId: done.id, mode: 'live', resellerId: emailedAlready.resellerId, sentBy: 'admin', email: emailedAlready.email, createdAt: dayAgo(48) } });

    const run = await cron('helen-watch');
    assert.ok(run.static_account_emails.sent >= 2, JSON.stringify(run.static_account_emails));
    assert.equal(mails(owner.email).length, 1, 'one email for the two refused requests');
    assert.equal(mails(fresh.email).length, 0, 'not before 24 hours');
    assert.equal(mails(emailedAlready.email).length, 0, 'someone an admin emailed is left alone');
    const [toCustomer] = mails(customer.email);
    assert.match(toCustomer.text, /your BitoCard account \(Profile\)/);
    assert.match(toCustomer.text, /\/account\/wallet/);

    const listed = await support.get(`/v1/admin/reserved-accounts?customer_id=${customer.id}&mode=live`);
    assert.equal(listed.json.data[0].retry_email.last_sent_by, 'helen');

    await cron('helen-watch');
    assert.equal(mails(owner.email).length, 1, 'Helen sends it once');
    assert.equal(mails(customer.email).length, 1);
  });
});
