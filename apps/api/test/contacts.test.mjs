// The app's contact picker: the app sends SHA-256 hashes of its contacts' numbers (E.164) and learns which belong to an
// active bitocard.com account with that number confirmed; nothing else, never another store's customers, at most
// 1,000 a request and 3,000 a day per customer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { lastEmailCode, lastSmsCode, startApp } from './helpers.mjs';

let server;
let prisma;

before(async () => {
  server = await startApp();
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
});

after(async () => {
  await server?.close();
});

const hash = phone => createHash('sha256').update(phone).digest('hex');

function storeServer() {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token } : {}),
        ...(method !== 'GET' ? { 'idempotency-key': `store-${Date.now()}-${Math.random()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  return { post: (path, body = {}) => request('POST', path, body) };
}

let counter = 0;
async function customer(phone) {
  const shopper = storeServer();
  const email = `contacts${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Ada Obi', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) });
  shopper.id = signup.json.customer.id;
  if (phone) {
    assert.equal((await shopper.post('/v1/store/account/phones', { phone })).status, 202);
    const verified = await shopper.post('/v1/store/account/phones/verify', { code: await lastSmsCode(server.app, phone.replace(/^0/, '+234')) });
    assert.equal(verified.status, 200, JSON.stringify(verified.json));
  }
  return shopper;
}

describe('contacts on BitoCard', () => {
  test('only confirmed numbers of active bitocard.com accounts match, by hash', async () => {
    await customer('08035550001');
    const unconfirmed = await customer();
    await unconfirmed.post('/v1/store/account/phones', { phone: '08035550002' });
    const suspended = await customer('08035550003');
    await prisma.customer.update({ where: { id: suspended.id }, data: { status: 'disabled' } });

    const asker = await customer();
    const sent = ['+2348035550001', '+2348035550002', '+2348035550003', '+2348035559999'].map(hash);
    const matched = await asker.post('/v1/store/contacts/match', { hashes: sent });
    assert.equal(matched.status, 200, JSON.stringify(matched.json));
    assert.deepEqual(matched.json, { object: 'contact_matches', matches: [hash('+2348035550001')] });
    assert.equal(await prisma.contactLookupDay.count({ where: { customerId: asker.id } }), 1, 'only a count is kept');
  });

  test('signed in only, hashes only, 1,000 a request and 3,000 a day', async () => {
    const stranger = storeServer();
    assert.equal((await stranger.post('/v1/store/contacts/match', { hashes: [hash('+2348035550001')] })).status, 401);
    const asker = await customer();
    assert.equal((await asker.post('/v1/store/contacts/match', { hashes: ['+2348035550001'] })).status, 400, 'never a number itself');
    const many = count => Array.from({ length: count }, (_, i) => hash(`+23480${String(i).padStart(8, '0')}${count}`));
    assert.equal((await asker.post('/v1/store/contacts/match', { hashes: many(1001) })).status, 400);
    for (let i = 0; i < 3; i += 1) assert.equal((await asker.post('/v1/store/contacts/match', { hashes: many(1000).map(h => h.slice(0, 60) + String(i).padStart(4, '0')) })).status, 200);
    const over = await asker.post('/v1/store/contacts/match', { hashes: many(1) });
    assert.deepEqual([over.status, over.json.error.code], [429, 'contact_lookup_limit']);
  });
});
