// Confirming a mobile number: where admins switch `phone_verification_required` on, store customers and Seller HQ team
// members without a confirmed number can use only their account until they confirm one. And each market's ranked SMS
// providers: codes go through the first that is set up, then the next when one refuses.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { adminClient, client, lastSmsCode, resellerClient, startApp } from './helpers.mjs';

let server;
let admin;

before(async () => {
  server = await startApp();
  admin = await adminClient(server);
});
after(() => server?.close());

test('off by default: nothing waits for a number', async () => {
  const shopper = client(server.base, { autoIdempotency: true });
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Ngozi Eze', email: `optional-${Date.now()}@example.com`, password: 'correct horse battery', country: 'NG' });
  const headers = { 'bitocard-customer-session': signup.json.session.token };
  assert.equal((await shopper.get('/v1/store/account', headers)).json.phone_verification_required, false);
  assert.equal((await shopper.get('/v1/store/wallet', headers)).status, 200);
});

test('customers: only their account works until a number is confirmed, then everything does', async () => {
  assert.equal((await admin.put('/v1/admin/switches/phone_verification_required', { country_code: 'NG', enabled: true })).status, 200);
  try {
    const shopper = client(server.base, { autoIdempotency: true });
    const signup = await shopper.post('/v1/store/account/signup', { name: 'Chidi Okeke', email: `required-${Date.now()}@example.com`, password: 'correct horse battery', country: 'NG' });
    const headers = { 'bitocard-customer-session': signup.json.session.token };
    const account = await shopper.get('/v1/store/account', headers);
    assert.deepEqual([account.status, account.json.phone_verification_required], [200, true]);

    const wallet = await shopper.get('/v1/store/wallet', headers);
    assert.deepEqual([wallet.status, wallet.json.error.code, wallet.json.error.param], [403, 'phone_verification_required', 'phone']);
    assert.equal((await shopper.get('/v1/store/checkouts', headers)).json.error.code, 'phone_verification_required');

    // Their account's own routes still answer: the number, the PIN's status, notifications.
    assert.equal((await shopper.get('/v1/store/account/phones', headers)).status, 200);
    assert.equal((await shopper.get('/v1/store/account/transaction-pin', headers)).status, 200);
    const phone = '+2348031230001';
    assert.equal((await shopper.post('/v1/store/account/phone', { phone }, headers)).status, 202);
    const confirmed = await shopper.post('/v1/store/account/phone/verify', { code: await lastSmsCode(server.app, phone) }, headers);
    assert.equal(confirmed.status, 200);

    assert.equal((await shopper.get('/v1/store/account', headers)).json.phone_verification_required, false);
    assert.equal((await shopper.get('/v1/store/wallet', headers)).status, 200);

    // Never asked where the market texts no codes.
    assert.equal((await admin.patch('/v1/admin/countries/NG', { sms_providers: [] })).status, 200);
    const other = client(server.base, { autoIdempotency: true });
    const later = await other.post('/v1/store/account/signup', { name: 'Bola Ade', email: `no-sms-${Date.now()}@example.com`, password: 'correct horse battery', country: 'NG' });
    const laterHeaders = { 'bitocard-customer-session': later.json.session.token };
    assert.equal((await other.get('/v1/store/wallet', laterHeaders)).status, 200);
  } finally {
    await admin.patch('/v1/admin/countries/NG', { sms_providers: ['termii'] });
    await admin.put('/v1/admin/switches/phone_verification_required', { country_code: 'NG', enabled: null });
  }
});

test('Seller HQ: a team member waits for a confirmed number on the accounts that require it', async () => {
  const { browser, resellerId } = await resellerClient(server, { country: 'NG' });
  assert.equal((await admin.put('/v1/admin/switches/phone_verification_required', { reseller_id: resellerId, enabled: true })).status, 200);
  const session = await browser.get('/v1/auth/session');
  assert.deepEqual(session.json.phone_required_for, [resellerId]);
  const wallet = await browser.get('/v1/wallet');
  assert.deepEqual([wallet.status, wallet.json.error.code], [403, 'phone_verification_required']);
  // The docs "Try it" token acts like an API key, so it waits too.
  assert.equal((await browser.post('/v1/auth/docs-token', { mode: 'test' })).json.error.code, 'phone_verification_required');

  const phone = '+2348031230002';
  assert.equal((await browser.post('/v1/auth/phones', { phone })).status, 202);
  assert.equal((await browser.post('/v1/auth/phones/verify', { code: await lastSmsCode(server.app, phone) })).status, 200);
  assert.deepEqual((await browser.get('/v1/auth/session')).json.phone_required_for, []);
  assert.equal((await browser.get('/v1/wallet')).status, 200);
});

test('markets rank their SMS providers; the admin view lists them and sms_provider is the first', async () => {
  const ranked = await admin.patch('/v1/admin/countries/GH', { sms_providers: ['africas_talking', 'termii'] });
  assert.equal(ranked.status, 200);
  const ghana = (await admin.get('/v1/admin/countries')).json.data.find(item => item.code === 'GH');
  assert.deepEqual([ghana.sms_providers, ghana.sms_provider], [['africas_talking', 'termii'], 'africas_talking']);
  const unknown = await admin.patch('/v1/admin/countries/GH', { sms_providers: ['carrier_pigeon'] });
  assert.equal(unknown.status, 400);
  // The single setting still works: it ranks that provider alone.
  await admin.patch('/v1/admin/countries/GH', { sms_provider: 'termii' });
  assert.deepEqual((await admin.get('/v1/admin/countries')).json.data.find(item => item.code === 'GH').sms_providers, ['termii']);
});

test('a code goes through the first provider that is set up, and the next when it refuses', async () => {
  const { SmsService } = await import('../dist/notifications/sms.service.js');
  const make = smsProviders =>
    new SmsService(
      { config: { APP_PRODUCT: 'bitocard', AFRICASTALKING_USERNAME: 'sandbox', AFRICASTALKING_API_KEY: 'at-key', TERMII_API_KEY: 'termii-key', TERMII_API_URL: 'https://termii.test' } },
      { country: { findUnique: async () => ({ smsProvider: smsProviders[0] ?? null, smsProviders }) } },
    );
  const original = globalThis.fetch;
  const calls = [];
  let africasTalkingFails = true;
  globalThis.fetch = async url => {
    calls.push(String(url));
    if (String(url).includes('africastalking')) {
      return africasTalkingFails ? { ok: false, status: 500, text: async () => 'down' } : { ok: true, text: async () => JSON.stringify({ SMSMessageData: { Recipients: [{ statusCode: 101 }] } }) };
    }
    return { ok: true, text: async () => '{}' };
  };
  try {
    assert.equal(await make(['africas_talking', 'termii']).sendForCountry('NG', { to: '+2348031230003', text: 'Code 123456' }), 'termii');
    assert.deepEqual(calls.map(url => (url.includes('africastalking') ? 'africas_talking' : 'termii')), ['africas_talking', 'termii']);

    calls.length = 0;
    africasTalkingFails = false;
    assert.equal(await make(['africas_talking', 'termii']).sendForCountry('NG', { to: '+2348031230003', text: 'Code 123456' }), 'africas_talking');
    assert.equal(calls.length, 1, 'the next provider is not asked once one takes it');

    calls.length = 0;
    assert.equal(await make(['termii', 'africas_talking']).sendForCountry('NG', { to: '+2348031230003', text: 'Code 123456' }), 'termii');
    assert.equal(calls.length, 1);

    await assert.rejects(make([]).sendForCountry('NG', { to: '+2348031230003', text: 'Code 123456' }), error => error.code === 'phone_verification_unavailable');
  } finally {
    globalThis.fetch = original;
  }
});
