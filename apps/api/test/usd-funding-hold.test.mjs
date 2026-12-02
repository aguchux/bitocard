// US dollar funding waits before it can be spent (2 December 2026, the owner's rule): a live US dollar top-up, a
// reseller's or a store customer's, is credited to a held account for USD_FUNDING_HOLD_HOURS (48 by default, set by
// admins in Settings > Integrations > Customer checkout), then released to the wallet by the `payments` job, once.
// Local-currency top-ups and the sandbox are never held. A chargeback during the hold takes the held money.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminClient, adminCode, lastEmailCode, resellerClient, startApp } from './helpers.mjs';
import { fakeFlutterwave, fakeStripe } from './fakes.mjs';

let server;
let admin;
let prisma;
let stripe;
let flw;

before(async () => {
  [stripe, flw] = await Promise.all([fakeStripe(), fakeFlutterwave()]);
  server = await startApp({ env: { ...stripe.env, ...flw.env, CRON_SECRET: 'cron-secret' } });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  admin = await adminClient(server);
  const sandboxOff = await admin.put('/v1/admin/integrations/checkout', { values: { CHECKOUT_SANDBOX: false }, code: await adminCode(server, admin) });
  assert.equal(sandboxOff.status, 200, JSON.stringify(sandboxOff.json));
  for (const purpose of ['wallet_top_up', 'checkout']) {
    assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose, enabled: ['stripe', 'flutterwave'] })).status, 200);
  }
});

after(async () => {
  await server?.close();
  await Promise.all([stripe?.close(), flw?.close()]);
});

const hour = 3_600_000;
const returnUrl = 'https://shop.example/account/wallet';
const ledgerOk = async () => assert.equal((await admin.get('/v1/admin/ledger/check')).json.ok, true);
const runPayments = async () => assert.equal((await fetch(`${server.base}/v1/cron/payments`, { headers: { authorization: 'Bearer cron-secret' } })).status, 200);
/** As if the hold had run its course. */
const holdEnded = paymentId => prisma.payment.update({ where: { id: paymentId }, data: { heldUntil: new Date(Date.now() - 1000) } });

function stripeWebhook(body) {
  const raw = JSON.stringify(body);
  const at = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', 'whsec_fake').update(`${at}.${raw}`).digest('hex');
  return fetch(`${server.base}/v1/webhooks/stripe`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${at},v1=${signature}` }, body: raw });
}

async function reseller() {
  const created = await resellerClient(server);
  await prisma.reseller.update({ where: { id: created.resellerId }, data: { status: 'active', verifiedAt: new Date(), verifiedName: 'Ada Obi' } });
  return created;
}

/** A reseller's US dollar top-up through Stripe, paid and read back (which credits it). */
async function dollarTopUp(browser, amount) {
  const created = await browser.post('/v1/wallet/top-ups', { amount, method: 'stripe', currency: 'USD' });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: created.json.id } });
  Object.assign(stripe.state.sessions[payment.providerTransactionId], { status: 'complete', payment_status: 'paid' });
  assert.equal((await browser.get(`/v1/wallet/top-ups/${payment.id}`)).json.status, 'succeeded');
  return payment;
}

function storeServer() {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': '246802' } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `hold-${Date.now()}-${Math.random()}` } : {}),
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
async function customer() {
  const shopper = storeServer();
  const email = `held${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Chi Okafor', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
  shopper.id = signup.json.customer.id;
  return shopper;
}

describe('the US dollar funding hold', () => {
  test('a reseller’s dollar top-up waits 48 hours on hold, is told so, then is released by the job, once', async () => {
    const { browser, resellerId } = await reseller();
    const payment = await dollarTopUp(browser, 50_000);
    const held = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    const expected = Date.now() + 48 * hour;
    assert.ok(held.heldUntil && Math.abs(held.heldUntil.getTime() - expected) < 5 * 60_000, 'held for the default 48 hours');
    const wallet = (await browser.get('/v1/wallet?currency=USD')).json;
    assert.deepEqual([wallet.available, wallet.funding_on_hold, wallet.funding_release_at], [0, 50_000, held.heldUntil.toISOString()], 'not spendable yet');
    const notice = await prisma.notification.findFirst({ where: { resellerId, type: 'top_up.credited' }, orderBy: { createdAt: 'desc' } });
    assert.match(notice.title, /on hold/);

    await runPayments();
    assert.equal((await browser.get('/v1/wallet?currency=USD')).json.available, 0, 'not before its time');
    await holdEnded(payment.id);
    await runPayments();
    await runPayments();
    const released = (await browser.get('/v1/wallet?currency=USD')).json;
    assert.deepEqual([released.available, released.funding_on_hold, released.funding_release_at], [50_000, 0, null], 'released once');
    assert.ok((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).releasedAt);
    assert.equal(await prisma.journalEntry.count({ where: { reference: `payment:${payment.id}:release` } }), 1);
    await ledgerOk();
  });

  test('local-currency top-ups and the sandbox are never held', async () => {
    const { browser } = await reseller();
    const naira = await browser.post('/v1/wallet/top-ups', { amount: 200_000, method: 'flutterwave' });
    assert.equal(naira.status, 201, JSON.stringify(naira.json));
    const reference = flw.calls.findLast(call => call.url === '/payments').body.tx_ref;
    flw.state.charges[reference] = { id: 88_001, status: 'successful', amount: 2000, currency: 'NGN', app_fee: 0 };
    await browser.get(`/v1/wallet/top-ups/${naira.json.id}`);
    assert.equal((await browser.get('/v1/wallet')).json.available, 200_000, 'naira at once');

    const sandbox = { 'bitocard-mode': 'test' };
    const started = await browser.post('/v1/wallet/top-ups', { amount: 5_000, currency: 'USD' }, sandbox);
    assert.equal((await browser.post(`/v1/wallet/top-ups/${started.json.id}/simulate`, { outcome: 'succeeded' }, sandbox)).status, 200);
    assert.equal((await browser.get('/v1/wallet?currency=USD', sandbox)).json.available, 5_000, 'sandbox dollars at once');
  });

  test('a store customer’s dollar top-up is held too, shown on their wallet, then released', async () => {
    const shopper = await customer();
    const started = await shopper.post('/v1/store/wallet/top-ups', { amount: 3_000, method: 'stripe', currency: 'USD', return_url: returnUrl });
    assert.equal(started.status, 201, JSON.stringify(started.json));
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: started.json.id } });
    Object.assign(stripe.state.sessions[payment.providerTransactionId], { status: 'complete', payment_status: 'paid' });
    assert.equal((await shopper.get(`/v1/store/wallet/top-ups/${payment.id}`)).json.status, 'succeeded');
    const wallet = (await shopper.get('/v1/store/wallet?currency=USD')).json;
    assert.deepEqual([wallet.balance, wallet.on_hold], [0, 3_000]);
    assert.ok(wallet.on_hold_until);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: shopper.id, type: 'customer.wallet.credited', title: { contains: 'on hold' } } }));

    await holdEnded(payment.id);
    await runPayments();
    const released = (await shopper.get('/v1/store/wallet?currency=USD')).json;
    assert.deepEqual([released.balance, released.on_hold, released.on_hold_until], [3_000, 0, null]);
    await ledgerOk();
  });

  test('a chargeback during the hold: a reseller’s held dollars are released into the dispute’s hold; a customer’s stay held', async () => {
    const { browser } = await reseller();
    const payment = await dollarTopUp(browser, 40_000);
    const intent = stripe.state.sessions[payment.providerTransactionId].payment_intent;
    const id = `dp_hold_${Date.now()}`;
    stripe.state.disputes[id] = { amount: 40_000, currency: 'usd', status: 'needs_response', payment_intent: intent, reason: 'fraudulent' };
    assert.equal((await stripeWebhook({ type: 'charge.dispute.created', data: { object: { id, object: 'dispute' } } })).status, 200);
    const chargeback = await prisma.chargeback.findFirstOrThrow({ where: { providerDisputeId: id } });
    assert.deepEqual([chargeback.currency, chargeback.heldMinor, chargeback.shortfallMinor], ['USD', 40_000n, 0n], 'the held money covers it');
    const wallet = (await browser.get('/v1/wallet?currency=USD')).json;
    assert.deepEqual([wallet.available, wallet.reserved, wallet.funding_on_hold], [0, 40_000, 0]);
    await holdEnded(payment.id);
    await runPayments();
    assert.equal((await browser.get('/v1/wallet?currency=USD')).json.available, 0, 'never released a second time');

    // A customer's: the seller bears the dispute; the customer's held dollars are not released while it is open.
    const shopper = await customer();
    const started = await shopper.post('/v1/store/wallet/top-ups', { amount: 2_000, method: 'stripe', currency: 'USD', return_url: returnUrl });
    const theirs = await prisma.payment.findUniqueOrThrow({ where: { id: started.json.id } });
    Object.assign(stripe.state.sessions[theirs.providerTransactionId], { status: 'complete', payment_status: 'paid' });
    await shopper.get(`/v1/store/wallet/top-ups/${theirs.id}`);
    const disputed = `dp_hold_customer_${Date.now()}`;
    stripe.state.disputes[disputed] = { amount: 2_000, currency: 'usd', status: 'needs_response', payment_intent: stripe.state.sessions[theirs.providerTransactionId].payment_intent, reason: 'fraudulent' };
    await stripeWebhook({ type: 'charge.dispute.created', data: { object: { id: disputed, object: 'dispute' } } });
    await holdEnded(theirs.id);
    await runPayments();
    const kept = (await shopper.get('/v1/store/wallet?currency=USD')).json;
    assert.deepEqual([kept.balance, kept.on_hold], [0, 2_000], 'held while the chargeback is open');
    stripe.state.disputes[disputed].status = 'won';
    await stripeWebhook({ type: 'charge.dispute.closed', data: { object: { id: disputed, object: 'dispute' } } });
    await runPayments();
    assert.equal((await shopper.get('/v1/store/wallet?currency=USD')).json.balance, 2_000, 'won: released');
    await ledgerOk();
  });

  test('admins set the hours (0 to 720): at 0 dollar top-ups are credited at once', async () => {
    const set = async hours => admin.put('/v1/admin/integrations/checkout', { values: { USD_FUNDING_HOLD_HOURS: hours }, code: await adminCode(server, admin) });
    assert.equal((await set(721)).status, 400);
    const support = await adminClient(server, ['support']);
    assert.equal((await support.put('/v1/admin/integrations/checkout', { values: { USD_FUNDING_HOLD_HOURS: 0 }, code: '000000' })).status, 403);
    assert.equal((await set(0)).status, 200);
    try {
      const { browser } = await reseller();
      const payment = await dollarTopUp(browser, 20_000);
      assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).heldUntil, null);
      assert.equal((await browser.get('/v1/wallet?currency=USD')).json.available, 20_000);
    } finally {
      assert.equal((await set(48)).status, 200);
    }
  });
});
