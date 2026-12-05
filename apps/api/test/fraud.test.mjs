// Fraud controls: a mobile number topped up from too many accounts is refused for new ones and flagged, blocked numbers
// are refused outright, and Spin and win needs a confirmed mobile number, one allowance per number. Settings > Fraud
// controls (operations change; every admin reads).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, lastEmailCode, startApp } from './helpers.mjs';

let server;
let admin;
let operations;
let support;
let prisma;
let fraud;

function storeServer() {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': '246802' } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `fraud-${Date.now()}-${Math.random()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  return { get: path => request('GET', path), post: (path, body = {}) => request('POST', path, body) };
}

let counter = 0;
async function customer(phone = null) {
  const shopper = storeServer();
  const email = `fraud${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Ada Spinner', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
  shopper.id = signup.json.customer.id;
  // A confirmed mobile number, as the profile's texted code leaves it.
  if (phone) await prisma.customer.update({ where: { id: shopper.id }, data: { phone, phoneVerifiedAt: new Date() } });
  return shopper;
}

before(async () => {
  server = await startApp({ env: { CHECKOUT_SANDBOX: 'on' }, fraudControls: true });
  admin = await adminClient(server);
  operations = await adminClient(server, ['operations']);
  support = await adminClient(server, ['support']);
  const { PrismaService } = await import('../dist/database/prisma.service.js');
  prisma = server.app.get(PrismaService);
  const { FraudService } = await import('../dist/fraud/fraud.js');
  fraud = server.app.get(FraudService);
});

after(async () => {
  await server?.close();
});

describe('fraud controls', () => {
  test('a number topped up from too many accounts refuses new ones, flags them and tells admins; blocked numbers never', async () => {
    const phone = '+2348031110001';
    const settings = await support.get('/v1/admin/fraud/settings');
    assert.deepEqual([settings.status, settings.json.recipient_guard, settings.json.recipient_max_accounts, settings.json.recipient_window_days], [200, true, 2, 30]);

    const [a, b, c] = [await customer(), await customer(), await customer()];
    const store = (await prisma.customer.findUniqueOrThrow({ where: { id: a.id } })).storeId;
    for (const shopper of [a, b]) {
      await fraud.checkRecipient({ phone, customerId: shopper.id });
      await fraud.recordRecipient({ phone, customerId: shopper.id, storeId: store });
    }
    await assert.rejects(fraud.checkRecipient({ phone, customerId: c.id }), error => error.code === 'recipient_limit_reached');
    await fraud.checkRecipient({ phone, customerId: a.id }); // an account already sending to it carries on
    assert.equal((await prisma.recipientFlag.findFirstOrThrow({ where: { phone, customerId: c.id } })).accounts, 2);
    assert.ok(await prisma.notification.findFirst({ where: { type: 'admin.fraud.recipient_flood' } }));

    // Accounts outside the window no longer count.
    await prisma.recipientUse.updateMany({ where: { phone }, data: { lastAt: new Date(Date.now() - 40 * 86_400_000) } });
    await fraud.checkRecipient({ phone, customerId: c.id });

    // Admins see the number with every account, and raise the limit or switch it off.
    const flagged = await support.get('/v1/admin/fraud/numbers');
    const row = flagged.json.data.find(item => item.phone === phone);
    assert.deepEqual([row.accounts.length, row.refused[0].id, row.refused[0].reason], [2, c.id, 'too_many_accounts']);
    assert.equal((await support.put('/v1/admin/fraud/settings', { recipient_max_accounts: 5 })).status, 403, 'operations only');
    assert.equal((await operations.put('/v1/admin/fraud/settings', { recipient_max_accounts: 0 })).status, 400);
    assert.equal((await operations.put('/v1/admin/fraud/settings', { recipient_max_accounts: 3 })).json.recipient_max_accounts, 3);

    // Blocking a number refuses everyone, even accounts that sent to it before.
    assert.equal((await support.post('/v1/admin/fraud/blocked-numbers', { phone: '0803 111 0001', reason: 'Farming' })).json.error?.code, 'phone_invalid', 'with its country code');
    assert.equal((await support.post('/v1/admin/fraud/blocked-numbers', { phone, reason: 'Many accounts, one person' })).status, 201);
    await assert.rejects(fraud.checkRecipient({ phone, customerId: a.id }), error => error.code === 'recipient_blocked');
    assert.deepEqual((await support.get('/v1/admin/fraud/numbers?view=blocked')).json.data.map(item => item.phone), [phone]);
    assert.equal((await support.delete(`/v1/admin/fraud/blocked-numbers/${encodeURIComponent(phone)}`)).status, 403);
    assert.equal((await operations.delete(`/v1/admin/fraud/blocked-numbers/${encodeURIComponent(phone)}`)).json.deleted, true);
    await fraud.checkRecipient({ phone, customerId: a.id });
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'fraud.number_blocked', targetId: phone } }));
  });

  test('Spin and win needs a confirmed mobile number, once per number, never a blocked one', async () => {
    assert.equal((await admin.put('/v1/admin/switches/spin_rewards', { enabled: true })).status, 200);
    assert.equal((await admin.patch('/v1/admin/countries/NG', { spin_slots: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000], spin_total_minor: 50000 })).status, 200);

    const noPhone = await customer();
    assert.equal((await noPhone.get('/v1/store/spins')).json.reason, 'phone_required');
    assert.equal((await noPhone.post('/v1/store/spins')).json.error.code, 'phone_required');

    const first = await customer('+2348032220002');
    const spun = await first.post('/v1/store/spins');
    assert.equal(spun.status, 200, JSON.stringify(spun.json));

    // The number moved to a new account cannot spin again.
    await prisma.customer.update({ where: { id: first.id }, data: { phone: '+2348032229999' } });
    const second = await customer('+2348032220002');
    assert.equal((await second.post('/v1/store/spins')).json.error.code, 'claimed_elsewhere');

    await prisma.blockedRecipient.create({ data: { phone: '+2348033330003', reason: 'Test' } });
    const blocked = await customer('+2348033330003');
    assert.equal((await blocked.get('/v1/store/spins')).json.reason, 'spins_blocked');

    // Admins can lift the phone requirement.
    assert.equal((await operations.put('/v1/admin/fraud/settings', { spin_requires_phone: false })).status, 200);
    assert.equal((await noPhone.post('/v1/store/spins')).status, 200);
  });
});
