// BitoCard's own customers' promotions: a welcome bonus (once per email, set for web and app sign-ups apart), a top-up
// bonus (a share of each top-up while it runs, capped) and referral bonuses (to the inviter, within limits), all paid
// as store credit to the customer's wallet once and only once. Never for resellers' stores' customers.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, lastEmailCode, resellerClient, startApp } from './helpers.mjs';

let server;
let admin;
let support;
let prisma;

before(async () => {
  server = await startApp({ env: { CHECKOUT_SANDBOX: 'on' } });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  admin = await adminClient(server, ['finance', 'operations']);
  support = await adminClient(server, ['support']);
});

after(async () => {
  await server?.close();
});

function storeServer({ app = false, store } = {}) {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': '246802' } : {}),
        ...(app ? { 'bitocard-app': 'android/1.4.0' } : {}),
        ...(store ? { 'bitocard-store': store } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `store-${Date.now()}-${Math.random()}` } : {}),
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
async function signUp({ app = false, referral_code, store, confirm = true, email } = {}) {
  const shopper = storeServer({ app, store });
  shopper.email = email ?? `promo${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Ada Obi', email: shopper.email, password: 'correct horse battery', country: 'NG', referral_code });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  shopper.id = signup.json.customer.id;
  if (confirm) await confirmEmail(shopper);
  return shopper;
}

async function confirmEmail(shopper) {
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, shopper.email) })).status, 200);
}

const balance = async (shopper, currency) => (await shopper.get('/v1/store/wallet')).json.wallets.find(item => item.currency === currency)?.balance ?? 0;
const ledgerOk = async () => assert.equal((await admin.get('/v1/admin/ledger/check')).json.ok, true);
const setPromotions = async body => {
  const res = await admin.put('/v1/admin/promotions', body);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json;
};

describe('promotions', () => {
  test('welcome bonus: off by default, then web and app amounts apart, paid once the email is confirmed, once per email', async () => {
    const before = await signUp();
    assert.equal(await balance(before, 'USD'), 0, 'off by default');

    await setPromotions({ welcome: { enabled: true, web: 100, app: 250 } });
    const offers = await fetch(`${server.base}/v1/store/promotions`).then(res => res.json());
    assert.deepEqual(offers.welcome, { currency: 'USD', web: 100, app: 250 });

    const web = await signUp({ confirm: false });
    assert.equal(await balance(web, 'USD'), 0, 'nothing before the email is confirmed');
    await confirmEmail(web);
    assert.equal(await balance(web, 'USD'), 100);
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: web.id } });
    assert.equal(row.signupChannel, 'web');

    const app = await signUp({ app: true });
    assert.equal(await balance(app, 'USD'), 250);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: app.id } })).signupChannel, 'app');

    // The same email on a new account (the first one closed) earns nothing again.
    const email = web.email;
    await prisma.customer.update({ where: { id: web.id }, data: { email: `closed-${web.id}@example.invalid`, deletedAt: new Date() } });
    const again = await signUp({ email });
    assert.equal(await balance(again, 'USD'), 0, 'one welcome bonus per email');

    // A market not in the list gets none.
    await setPromotions({ countries: ['GH'] });
    const outside = await signUp();
    assert.equal(await balance(outside, 'USD'), 0);
    await setPromotions({ countries: [], welcome: { enabled: false } });
    await ledgerOk();
  });

  test("never for a reseller's store's customers, and the store's sign-ups keep no channel", async () => {
    await setPromotions({ welcome: { enabled: true, web: 100, app: 100 } });
    const reseller = await resellerClient(server);
    await reseller.browser.post('/v1/auth/email/verify', { code: await lastEmailCode(server.app, reseller.email) });
    await prisma.reseller.update({ where: { id: reseller.resellerId }, data: { status: 'active' } });
    const created = await reseller.browser.post('/v1/stores', { name: 'Ada Gifts', subdomain: `promo${Date.now().toString(36)}` });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal((await reseller.browser.post(`/v1/stores/${created.json.id}/publish`)).status, 200);
    const shopper = await signUp({ store: created.json.subdomain });
    assert.equal(await balance(shopper, 'USD'), 0);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: shopper.id } })).signupChannel, null);
    assert.equal((await shopper.get('/v1/store/account/referrals')).status, 404, 'referrals are bitocard.com only');
    await setPromotions({ welcome: { enabled: false } });
  });

  test('top-up bonus: a share of each top-up while it runs, capped, once per top-up', async () => {
    const fresh = new Date(Date.now() + 3600_000);
    for (const source of ['open_exchange_rates', 'flutterwave']) await prisma.exchangeRate.create({ data: { currency: 'NGN', source, unitsPerUsd: 1500, fetchedAt: fresh } });
    const fx = server.app.get((await import('../dist/fx/fx.service.js')).FxService);
    const shopper = await signUp();
    assert.equal((await shopper.post('/v1/store/account/transaction-pin/code')).status, 200);
    assert.equal((await shopper.post('/v1/store/account/transaction-pin', { code: await lastEmailCode(server.app, shopper.email), pin: '246802' })).status, 200);
    const topUp = async amount => {
      const started = await shopper.post('/v1/store/wallet/top-ups', { amount, return_url: 'https://shop.example/account/wallet' });
      assert.equal(started.status, 201, JSON.stringify(started.json));
      assert.equal((await shopper.post(`/v1/store/wallet/top-ups/${started.json.id}/simulate`, { outcome: 'succeeded' })).json.status, 'succeeded');
      return started.json.id;
    };
    await topUp(100_000);
    assert.equal(await balance(shopper, 'NGN'), 100_000, 'no bonus while it is off');

    const refused = await admin.put('/v1/admin/promotions', { top_up: { starts_at: '2026-12-02T00:00:00.000Z', ends_at: '2026-12-01T00:00:00.000Z' } });
    assert.deepEqual([refused.status, refused.json.error.code], [400, 'parameter_invalid']);

    // Running: 10%, at most US$2 a top-up (in naira at the wallet rate).
    const settings = await setPromotions({ top_up: { enabled: true, percent: 10, max_usd: 200, starts_at: new Date(Date.now() - 60_000).toISOString(), ends_at: new Date(Date.now() + 3600_000).toISOString() } });
    assert.equal(settings.top_up.running, true);
    const id = await topUp(100_000);
    let expected = 100_000 + 100_000 + 10_000;
    assert.equal(await balance(shopper, 'NGN'), expected);
    const cap = Number((await fx.exchange(200n, 'USD', 'NGN')).amount);
    await topUp(5_000_000);
    expected += 5_000_000 + cap;
    assert.equal(await balance(shopper, 'NGN'), expected, 'capped at US$2');
    // The same payment never earns twice.
    const promotions = server.app.get((await import('../dist/promotions/promotions.service.js')).PromotionsService);
    await promotions.topUpBonus({ sourceId: id, customerId: shopper.id, mode: 'test', currency: 'NGN', amountMinor: 100_000n });
    assert.equal(await balance(shopper, 'NGN'), expected);

    // Ended: nothing more.
    await setPromotions({ top_up: { starts_at: new Date(Date.now() - 60_000).toISOString(), ends_at: new Date(Date.now() - 1000).toISOString() } });
    await topUp(100_000);
    assert.equal(await balance(shopper, 'NGN'), expected + 100_000);
    await setPromotions({ top_up: { enabled: false, starts_at: null, ends_at: null } });
    await ledgerOk();
  });

  test('referrals: the link and code, visits counted, the inviter paid when an invitee confirms, within the daily limit', async () => {
    const inviter = await signUp();
    const mine = await inviter.get('/v1/store/account/referrals');
    assert.equal(mine.status, 200, JSON.stringify(mine.json));
    assert.match(mine.json.code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.equal(mine.json.link.endsWith(`/r/${mine.json.code}`), true);
    assert.equal(mine.json.enabled, false);
    assert.equal((await inviter.get('/v1/store/account/referrals')).json.code, mine.json.code, 'the same code every time');

    // Visits from the web and the app; unknown codes are ignored.
    const visit = (code, app) => fetch(`${server.base}/v1/store/promotions/referral-visits`, { method: 'POST', headers: { 'content-type': 'application/json', ...(app ? { 'bitocard-app': 'ios/1.0.0' } : {}) }, body: JSON.stringify({ code }) });
    assert.equal((await visit(mine.json.code)).status, 204);
    assert.equal((await visit(mine.json.code.toLowerCase(), true)).status, 204);
    assert.equal((await visit('NOBODY99')).status, 204);

    await setPromotions({ referral: { enabled: true, amount: 300, daily_limit: 2 } });
    const first = await signUp({ referral_code: mine.json.code.toLowerCase(), confirm: false });
    assert.equal(await balance(inviter, 'USD'), 0, 'nothing until the invitee confirms their email');
    await confirmEmail(first);
    assert.equal(await balance(inviter, 'USD'), 300);
    await signUp({ referral_code: mine.json.code, app: true });
    await signUp({ referral_code: mine.json.code });
    assert.equal(await balance(inviter, 'USD'), 600, 'two a day at most');
    // A wrong code never stops anyone signing up.
    const stranger = await signUp({ referral_code: 'WRONGCODE' });
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: stranger.id } })).referredById, null);

    const view = (await inviter.get('/v1/store/account/referrals')).json;
    assert.equal(view.enabled, true);
    assert.deepEqual([view.stats.visits, view.stats.visits_web, view.stats.visits_app, view.stats.joined, view.stats.rewarded], [2, 1, 1, 3, 2]);
    assert.deepEqual(view.stats.earned, [{ currency: 'USD', amount: 600 }]);
    assert.deepEqual(view.invited.map(person => person.status).sort(), ['confirmed', 'rewarded', 'rewarded']);
    assert.equal(view.invited[0].name, 'Ada O.', 'only the first name and an initial');

    const overview = await support.get('/v1/admin/promotions');
    assert.equal(overview.status, 200);
    assert.equal(overview.json.referrals.top.some(row => row.customer_id === inviter.id && row.rewarded === 2), true);
    const grants = await support.get('/v1/admin/promotions/grants?kind=referral');
    assert.equal(grants.json.data.filter(row => row.customer.id === inviter.id).length, 2);
    assert.equal((await support.put('/v1/admin/promotions', { referral: { enabled: false } })).status, 403, 'support only reads');
    await setPromotions({ referral: { enabled: false } });
    await ledgerOk();
  });
});
