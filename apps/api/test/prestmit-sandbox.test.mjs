// Admins' Prestmit sandbox tests: refused while Prestmit is live, then real calls to (a fake of) Prestmit's sandbox for a
// sell trade to approve and one to reject, a buy, a bank account and a Naira withdrawal, each recorded with Prestmit's
// reference; Check with Prestmit reads them back; webhooks about them are recorded on them and go nowhere else.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import { adminClient, adminCode, fakeService, startApp } from './helpers.mjs';

const field = (raw, name) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(raw.toString('latin1'))?.[1];

const state = { sells: new Map(), buys: [], withdrawals: [], accounts: [{ id: 7, bank: 'Access Bank', accountNumber: '0123456789', accountName: 'GOLOJAN TEST', status: 'ACTIVE', nigerianBank: { id: 1, name: 'Access Bank' } }], withdrawalFields: null };

let fake;
let server;
let admin;
let readOnly;

before(async () => {
  fake = await fakeService(call => {
    const url = new URL(call.url, 'http://x');
    const path = url.pathname;
    if (call.headers['api-key'] !== 'pk_test') return { status: 401, body: { message: 'Invalid API key' } };
    if (path.endsWith('/general/user')) return { body: { data: { nairaBalance: 500000, hasAccountPIN: true, withdrawal2fa: false, isFrozen: false } } };
    if (path.endsWith('/general/nigerian-banks')) return { body: { data: [{ id: 1, name: 'Access Bank', available: true }, { id: 2, name: 'Closed Bank', available: false }] } };
    if (path.endsWith('/giftcard-trade/sell/rate-calculator-data')) {
      return { body: { data: { sellableGiftcards: [{ id: 12, name: 'iTunes UK', rate: 950.5, minimum: 10, form: 'Ecode', country: 'UK', category: { name: 'iTunes' } }, { id: 13, name: 'Mystery', rate: 100, minimum: 5, form: 'Physical', country: 'USA', category: { name: 'X' } }] } } };
    }
    if (path.endsWith('/giftcard-trade/sell/create')) {
      const id = field(call.raw, 'uniqueIdentifier');
      const reference = `PM-S${state.sells.size + 1}`;
      state.sells.set(id, { reference, status: 'PENDING', comments: field(call.raw, 'comments') });
      return { status: 201, body: { success: true, trade: { reference, status: 'PENDING' } } };
    }
    if (path.endsWith('/giftcard-trade/sell/history')) {
      const id = url.searchParams.get('uniqueIdentifier');
      const trade = state.sells.get(id);
      return { body: { data: { data: trade ? [{ ...trade, uniqueIdentifier: id }] : [] } } };
    }
    if (path.endsWith('/giftcard-trade/buy/fetch-buyable-giftcards')) {
      return { body: { data: [{ sku: 'AMZ-US', title: 'Amazon US', minPrice: 5, maxPrice: 500, currency: { code: 'USD' }, regions: [{ code: 'US' }], categories: [{ name: 'Amazon' }] }], meta: { last_page: 1 } } };
    }
    if (path.endsWith('/giftcard-trade/buy/calculate-payment')) return { body: { NAIRA: 16500, isAvailable: true } };
    if (path.endsWith('/giftcard-trade/buy/create')) {
      const trade = { reference: `PM-B${state.buys.length + 1}`, status: 'COMPLETED', uniqueIdentifier: field(call.raw, 'uniqueIdentifier'), totalPaymentAmount: 16500, paymentMethod: 'NAIRA', cards: [{ cardNumber: 'SECRET-CODE-1' }] };
      state.buys.push(trade);
      return { body: { data: trade } };
    }
    if (path.endsWith('/giftcard-trade/buy/history')) return { body: { data: state.buys, meta: { last_page: 1 } } };
    if (path.endsWith('/bank-accounts/naira/list')) return { body: { data: state.accounts, meta: { last_page: 1 } } };
    if (path.endsWith('/bank-accounts/naira/create')) {
      const account = { id: 8, bank: 'Access Bank', accountNumber: field(call.raw, 'accountNumber'), accountName: 'GOLOJAN TWO', status: 'ACTIVE', nigerianBank: { id: 1, name: 'Access Bank' } };
      state.accounts.push(account);
      return { status: 201, body: { data: account } };
    }
    if (path.endsWith('/wallet/fiat/create-withdrawal')) {
      state.withdrawalFields = Object.fromEntries(['bankAccountId', 'amount', 'wallet', 'currentAccountPIN', '2fa_code', 'uniqueIdentifier'].map(name => [name, field(call.raw, name)]));
      const withdrawal = { id: 89 + state.withdrawals.length, amount: `${state.withdrawalFields.amount}.00`, wallet: 'NAIRA', status: 'PENDING', partnersApiIdentifier: state.withdrawalFields.uniqueIdentifier };
      state.withdrawals.push(withdrawal);
      return { body: { success: true, details: 'Withdrawal request created', withdrawalRequest: withdrawal } };
    }
    if (path.endsWith('/wallet/fiat/withdrawal-history')) return { body: { success: true, data: { withdrawals: state.withdrawals.map(item => ({ ...item, status: 'COMPLETED' })) } } };
    return { status: 404, body: { message: 'unknown' } };
  });
  server = await startApp({ env: { PRESTMIT_API_KEY: 'pk_test', PRESTMIT_API_SECRET: 'sk_test', PRESTMIT_API_URL: fake.url, PRESTMIT_WEBHOOK_SECRET: 'whsec_test', PRESTMIT_ACCOUNT_PIN: '1001' } });
  admin = await adminClient(server, ['operations']);
  readOnly = await adminClient(server, ['support']);
});

after(async () => {
  await server?.close();
  await fake?.close();
});

test('refused while Prestmit is live, and for support', async () => {
  const overview = (await admin.get('/v1/admin/prestmit-sandbox')).json;
  assert.equal(overview.sandbox, false);
  assert.deepEqual(overview.sell_cards, []);
  const refused = await admin.post('/v1/admin/prestmit-sandbox/sell', { kind: 'sell_approved', card_id: '12', amount: 25, code: 'TEST-1111' });
  assert.equal(refused.json.error.code, 'prestmit_not_in_sandbox');
  assert.equal((await readOnly.get('/v1/admin/prestmit-sandbox')).status, 403);
  const super_ = await adminClient(server);
  const saved = await super_.put('/v1/admin/integrations/prestmit', { values: { PRESTMIT_SANDBOX: true }, code: await adminCode(server, super_) });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
});

test('the overview lists the sandbox account, e-code cards, cards to buy and bank accounts', async () => {
  const overview = (await admin.get('/v1/admin/prestmit-sandbox')).json;
  assert.equal(overview.sandbox, true);
  assert.deepEqual(overview.errors, []);
  assert.equal(overview.account.naira_balance, 500000);
  assert.deepEqual(overview.sell_cards.map(card => card.id), ['12'], 'physical-only cards are left out');
  assert.deepEqual(overview.buy_cards.map(card => card.sku), ['AMZ-US']);
  assert.deepEqual(overview.bank_accounts.map(item => [item.id, item.last4]), [['7', '6789']]);
  assert.deepEqual(overview.banks.map(bank => bank.name), ['Access Bank']);
  assert.match(overview.webhook_url, /\/v1\/webhooks\/prestmit$/);
});

test('sell trades are sent with an e-code and BitoCard’s reference, and read back', async () => {
  const approve = await admin.post('/v1/admin/prestmit-sandbox/sell', { kind: 'sell_approved', card_id: '12', amount: 25, code: 'TEST-CODE-1111' });
  assert.equal(approve.status, 201, JSON.stringify(approve.json));
  assert.match(approve.json.unique_identifier, /^bc_pt_[0-9a-f]{32}$/);
  assert.deepEqual([approve.json.provider_reference, approve.json.status, approve.json.label], ['PM-S1', 'PENDING', 'Sell gift card: approved']);
  assert.equal(approve.json.details.code_last4, '1111');
  assert.equal(JSON.stringify(approve.json).includes('TEST-CODE-1111'), false, 'the code is never kept');
  assert.equal(state.sells.get(approve.json.unique_identifier).comments, 'TEST-CODE-1111');
  const small = await admin.post('/v1/admin/prestmit-sandbox/sell', { kind: 'sell_rejected', card_id: '12', amount: 5, code: 'TEST-2222' });
  assert.equal(small.json.error.code, 'amount_too_small');
  const reject = await admin.post('/v1/admin/prestmit-sandbox/sell', { kind: 'sell_rejected', card_id: '12', amount: 20, code: 'TEST-2222' });
  assert.equal(reject.json.provider_reference, 'PM-S2');
  state.sells.get(reject.json.unique_identifier).status = 'REJECTED';
  state.sells.get(reject.json.unique_identifier).rejectionReason = 'Code already used';
  const checked = (await admin.post(`/v1/admin/prestmit-sandbox/tests/${reject.json.id}/refresh`)).json;
  assert.deepEqual([checked.status, checked.note], ['REJECTED', 'Code already used']);
});

test('a buy keeps Prestmit’s reference and how many codes came, never the codes', async () => {
  const out = await admin.post('/v1/admin/prestmit-sandbox/buy', { sku: 'AMZ-US', price: 600 });
  assert.equal(out.json.error.code, 'price_out_of_range');
  const bought = await admin.post('/v1/admin/prestmit-sandbox/buy', { sku: 'AMZ-US', price: 10 });
  assert.deepEqual([bought.json.provider_reference, bought.json.status, bought.json.details.codes_delivered, bought.json.details.naira_cost], ['PM-B1', 'COMPLETED', 1, 16500]);
  assert.equal(JSON.stringify(bought.json).includes('SECRET-CODE'), false);
  assert.equal((await admin.post(`/v1/admin/prestmit-sandbox/tests/${bought.json.id}/refresh`)).json.status, 'COMPLETED');
});

test('withdrawals go to a sandbox bank account with the PIN and six zeroes, and are read back', async () => {
  const added = await admin.post('/v1/admin/prestmit-sandbox/bank-accounts', { bank_id: '1', account_number: '0987654321' });
  assert.deepEqual([added.json.id, added.json.last4], ['8', '4321']);
  assert.equal((await admin.post('/v1/admin/prestmit-sandbox/withdrawal', { bank_account_id: '8', amount: 999 })).status, 400, 'at least ₦1,000');
  assert.equal((await admin.post('/v1/admin/prestmit-sandbox/withdrawal', { bank_account_id: '99', amount: 1000 })).json.error.code, 'bank_account_unknown');
  const sent = await admin.post('/v1/admin/prestmit-sandbox/withdrawal', { bank_account_id: '8', amount: 2700 });
  assert.deepEqual([sent.json.provider_reference, sent.json.status, sent.json.details.bank, sent.json.details.last4], ['89', 'PENDING', 'Access Bank', '4321']);
  assert.deepEqual(state.withdrawalFields, { bankAccountId: '8', amount: '2700', wallet: 'NAIRA', currentAccountPIN: '1001', '2fa_code': '000000', uniqueIdentifier: sent.json.unique_identifier });
  assert.equal((await admin.post(`/v1/admin/prestmit-sandbox/tests/${sent.json.id}/refresh`)).json.status, 'COMPLETED');
});

test('webhooks about a test are recorded on it, by BitoCard’s reference or Prestmit’s', async () => {
  const sign = body => createHmac('sha256', 'whsec_test').update(body).digest('base64');
  const post = async payload => {
    const body = JSON.stringify(payload);
    return fetch(`${server.base}/v1/webhooks/prestmit`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-prestmit-signature': sign(body) }, body });
  };
  const tests = (await admin.get('/v1/admin/prestmit-sandbox')).json.tests;
  const sell = tests.find(item => item.kind === 'sell_approved');
  const withdrawal = tests.find(item => item.kind === 'withdrawal');
  assert.equal((await post({ event: 'giftcard-trade.sell.approved', data: { reference: 'PM-S1', status: 'COMPLETED', uniqueIdentifier: sell.unique_identifier } })).status, 200);
  assert.equal((await post({ event: 'withdrawal-request.rejected', data: { id: 89, status: 'REJECTED', partnersApiIdentifier: withdrawal.unique_identifier, rejectReason: 'Bank unavailable' } })).status, 200);
  const after = (await admin.get('/v1/admin/prestmit-sandbox')).json.tests;
  const sellAfter = after.find(item => item.id === sell.id);
  assert.deepEqual([sellAfter.status, sellAfter.webhooks.map(hook => hook.event)], ['COMPLETED', ['giftcard-trade.sell.approved']]);
  const withdrawalAfter = after.find(item => item.id === withdrawal.id);
  assert.deepEqual([withdrawalAfter.status, withdrawalAfter.note, withdrawalAfter.webhooks[0].event], ['REJECTED', 'Bank unavailable', 'withdrawal-request.rejected']);
  assert.equal((await fetch(`${server.base}/v1/webhooks/prestmit`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-prestmit-signature': 'wrong' }, body: '{}' })).status, 401);
});

test('a request that never got an answer says why, not only "fetch failed"', async () => {
  const { networkError } = await import('../dist/gift-card-sales/prestmit.js');
  const url = new URL('https://dev-api.prestmit.io/partners/v1/general/user');
  const refused = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND dev-api.prestmit.io'), { code: 'ENOTFOUND' }) });
  assert.equal(networkError(refused, url), 'fetch failed: ENOTFOUND getaddrinfo ENOTFOUND dev-api.prestmit.io (dev-api.prestmit.io)');
  assert.equal(networkError(new TypeError('fetch failed', { cause: new Error('unexpected redirect') }), url), 'fetch failed: unexpected redirect (dev-api.prestmit.io)');
  assert.equal(networkError(new DOMException('timed out', 'TimeoutError'), url), 'no answer in time (dev-api.prestmit.io)');
});

test('a Prestmit address typed without /partners/v1 still reaches the partner API', async () => {
  const { urlsFor } = await import('../dist/integrations/endpoints.js');
  const at = (url, environment) => urlsFor({ PRESTMIT_API_URL: url, PRESTMIT_SANDBOX: environment === 'sandbox' }, environment).PRESTMIT_API_URL;
  assert.equal(at('https://dev-api.prestmit.io', 'sandbox'), 'https://dev-api.prestmit.io/partners/v1');
  assert.equal(at('https://dev-api.prestmit.io/partners/', 'sandbox'), 'https://dev-api.prestmit.io/partners/v1');
  assert.equal(at('https://dev-api.prestmit.io/partners/v1/', 'sandbox'), 'https://dev-api.prestmit.io/partners/v1/');
  assert.equal(at('https://api.prestmit.io', 'live'), 'https://api.prestmit.io/partners/v1');
  assert.equal(at('https://api.prestmit.io/partners/v1', 'sandbox'), 'https://dev-api.prestmit.io/partners/v1');
  assert.equal(at('http://127.0.0.1:9999/fake', 'sandbox'), 'http://127.0.0.1:9999/fake');
});
