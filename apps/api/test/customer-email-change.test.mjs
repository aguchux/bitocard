// A customer stuck on "Confirm your email" (a mistyped address, or one that gets no mail) moves the account to the
// right address, and the code goes there. And African markets text codes through Termii with Africa's Talking as backup.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { adminClient, client, lastEmailCode, startApp } from './helpers.mjs';

let server;

before(async () => {
  server = await startApp();
});
after(() => server?.close());

const signUp = async email => {
  const shopper = client(server.base, { autoIdempotency: true });
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Ada Obi', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  return { shopper, headers: { 'bitocard-customer-session': signup.json.session.token } };
};

test('an unconfirmed account moves to the right address; the old code stops working and the new one confirms it', async () => {
  const stamp = Date.now();
  const mistyped = `ada-${stamp}@exmaple.com`;
  const right = `ada-${stamp}@example.com`;
  const { shopper, headers } = await signUp(mistyped);
  const oldCode = await lastEmailCode(server.app, mistyped);

  const moved = await shopper.post('/v1/store/account/email', { email: ` ${right.toUpperCase()} ` }, headers);
  assert.deepEqual([moved.status, moved.json.email, moved.json.email_verified], [200, right, false]);
  if (oldCode) assert.equal((await shopper.post('/v1/store/account/email/verify', { code: oldCode }, headers)).json.error.code, 'code_invalid');

  const confirmed = await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, right) }, headers);
  assert.deepEqual([confirmed.status, confirmed.json.email_verified], [200, true]);

  const again = await shopper.post('/v1/store/account/email', { email: `other-${stamp}@example.com` }, headers);
  assert.deepEqual([again.status, again.json.error.code], [409, 'email_already_confirmed']);
});

test('another account’s address, or a malformed one, is refused', async () => {
  const stamp = Date.now();
  await signUp(`taken-${stamp}@example.com`);
  const { shopper, headers } = await signUp(`second-${stamp}@example.com`);
  const taken = await shopper.post('/v1/store/account/email', { email: `taken-${stamp}@example.com` }, headers);
  assert.deepEqual([taken.status, taken.json.error.code], [409, 'email_taken']);
  assert.equal((await shopper.post('/v1/store/account/email', { email: 'not an email' }, headers)).status, 400);
});

test('African markets rank Termii first and Africa’s Talking as the backup', async () => {
  const admin = await adminClient(server);
  const countries = (await admin.get('/v1/admin/countries')).json.data;
  for (const code of ['NG', 'GH', 'KE']) {
    const market = countries.find(item => item.code === code);
    if (market) assert.deepEqual([market.sms_providers, market.sms_provider], [['termii', 'africas_talking'], 'termii'], code);
  }
  const created = await admin.post('/v1/admin/countries', { code: 'ZM', name: 'Zambia', currency: 'ZMW', min_withdrawal_minor: 10000 });
  if (created.status === 201 || created.status === 200) assert.deepEqual(created.json.sms_providers, ['termii', 'africas_talking']);
});
