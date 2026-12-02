// PayPal as a payment gateway: its payment page, capturing once the payer approved (never twice, never once the payment
// was given up on), US dollars for currencies PayPal does not take, notifications checked with PayPal, and refunds.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ProviderError } from '../dist/payments/provider-error.js';
import { forgetPaypalTokens, fromPaypal, PaypalProvider, paypalOrderOf, paypalValue } from '../dist/payments/paypal.provider.js';
import { fakePaypal } from './fakes.mjs';
import { adminClient, lastEmailCode, startApp } from './helpers.mjs';

let paypal;
let provider;

before(async () => {
  paypal = await fakePaypal();
  provider = new PaypalProvider('client-fake', 'secret-fake', paypal.url, 'WH-fake');
});

after(async () => {
  await paypal.close();
});

const input = (reference, amount = 2_500n, currency = 'USD') => ({
  reference,
  amount,
  currency,
  country: 'NG',
  name: 'Ada Obi',
  email: 'ada@example.com',
  description: 'Wallet top-up',
  returnUrl: 'https://bitocard.com/account/wallet?top_up=1',
});

const ref = (reference, providerTransactionId, amount = 2_500n) => ({ reference, providerTransactionId, amount, currency: 'USD' });

describe('PayPal payment pages', () => {
  test('amounts: hundredths as decimals, whole units where PayPal takes no decimals', () => {
    assert.equal(paypalValue(2_500n, 'USD'), '25.00');
    assert.equal(paypalValue(150_000n, 'JPY'), '1500');
    assert.throws(() => paypalValue(150_050n, 'JPY'), ProviderError);
    assert.equal(fromPaypal('25.00'), 2_500n);
    assert.equal(fromPaypal('25.5'), 2_550n);
    assert.equal(fromPaypal('abc'), null);
  });

  test('opens the order with our reference, the amount and the return address; the order ID is the provider ID', async () => {
    const opened = await provider.createCheckout(input('bc_top_pp1'));
    assert.match(opened.checkoutUrl, /^https:\/\/www\.paypal\.com\/checkoutnow\?token=ORD/);
    const order = paypal.state.orders[opened.providerTransactionId];
    const unit = order.body.purchase_units[0];
    assert.deepEqual([unit.custom_id, unit.invoice_id, unit.amount.currency_code, unit.amount.value], ['bc_top_pp1', 'bc_top_pp1', 'USD', '25.00']);
    assert.equal(order.body.payment_source.paypal.experience_context.return_url, 'https://bitocard.com/account/wallet?top_up=1');
    // The same reference opens the same order (PayPal-Request-Id).
    assert.equal((await provider.createCheckout(input('bc_top_pp1'))).providerTransactionId, opened.providerTransactionId);
  });

  test('currencies PayPal does not take are refused as currency_unsupported, so the payment is charged in US dollars', async () => {
    assert.equal(provider.takesCurrency('NGN'), false);
    assert.equal(provider.takesCurrency('GBP'), true);
    assert.equal(provider.fallbackCurrency, 'USD');
    await assert.rejects(provider.createCheckout(input('bc_top_ngn', 1_000_000n, 'NGN')), error => error instanceof ProviderError && error.code === 'currency_unsupported');
  });

  test('not approved: not paid; approved: captured once, with PayPal’s fee; a repeat check never captures again', async () => {
    const { providerTransactionId: id } = await provider.createCheckout(input('bc_top_pp2'));
    assert.equal(await provider.verify(ref('bc_top_pp2', id)), null);
    Object.assign(paypal.state.orders[id], { status: 'APPROVED', fee: '1.12' });
    const before = paypal.state.captures;
    const paid = await provider.verify(ref('bc_top_pp2', id));
    assert.deepEqual([paid.status, paid.reference, paid.amount, paid.currency, paid.fee, paid.providerTransactionId], ['succeeded', 'bc_top_pp2', 2_500n, 'USD', 112n, id]);
    assert.equal((await provider.verify(ref('bc_top_pp2', id))).status, 'succeeded');
    assert.equal(paypal.state.captures, before + 1, 'captured once');
  });

  test('a payment already given up on leaves an approval to lapse instead of taking the money', async () => {
    const { providerTransactionId: id } = await provider.createCheckout(input('bc_top_pp3'));
    paypal.state.orders[id].status = 'APPROVED';
    assert.equal(await provider.verify(ref('bc_top_pp3', id), { closed: true }), null);
    assert.equal(paypal.state.orders[id].status, 'APPROVED', 'not captured');
  });

  test('a declined card leaves the page open; PayPal holding the capture waits; a voided order fails', async () => {
    const { providerTransactionId: declined } = await provider.createCheckout(input('bc_top_pp4'));
    paypal.state.orders[declined].status = 'APPROVED';
    paypal.state.declineNext = true;
    assert.equal(await provider.verify(ref('bc_top_pp4', declined)), null);

    const { providerTransactionId: held } = await provider.createCheckout(input('bc_top_pp5'));
    Object.assign(paypal.state.orders[held], { status: 'APPROVED', captureStatus: 'PENDING' });
    assert.equal((await provider.verify(ref('bc_top_pp5', held))).status, 'pending');

    const { providerTransactionId: voided } = await provider.createCheckout(input('bc_top_pp6'));
    paypal.state.orders[voided].status = 'VOIDED';
    assert.equal((await provider.verify(ref('bc_top_pp6', voided))).status, 'failed');
    assert.equal(await provider.verify(ref('bc_top_none', 'ORD-unknown')), null, 'an unknown order is not paid');
  });

  test('a refused client is an error, never "not paid"', async () => {
    forgetPaypalTokens();
    await assert.rejects(new PaypalProvider('client-fake', 'wrong', paypal.url).verify(ref('bc_top_x', 'ORD1')), error => error instanceof ProviderError && error.status === 401 && /invalid_client/.test(error.message));
  });

  test('refunds go against the capture, once per refund reference', async () => {
    const { providerTransactionId: id } = await provider.createCheckout(input('bc_top_pp7'));
    paypal.state.orders[id].status = 'APPROVED';
    await provider.verify(ref('bc_top_pp7', id));
    const first = await provider.refund({ ...ref('bc_top_pp7', id), refundReference: 'bc_rf_pp7' });
    const again = await provider.refund({ ...ref('bc_top_pp7', id), refundReference: 'bc_rf_pp7' });
    assert.deepEqual([first.status, again.providerRefundId], ['refunded', first.providerRefundId]);
    assert.equal(Object.keys(paypal.state.refunds).length, 1);
    assert.equal(paypal.state.refunds[first.providerRefundId].capture, paypal.state.orders[id].capture.id);
    assert.equal((await provider.refundStatus({ providerRefundId: first.providerRefundId })).status, 'refunded');
  });

  test('notifications are checked with PayPal under the webhook ID, and name their order', async () => {
    const raw = Buffer.from(JSON.stringify({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORD9' } }));
    const headers = { 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-id': 't1', 'paypal-transmission-sig': 'sig', 'paypal-transmission-time': '2026-11-29T00:00:00Z' };
    assert.equal(await provider.webhookTrusted(headers, raw), true);
    assert.equal(paypal.state.verifyCalls.at(-1).webhook_event.resource.id, 'ORD9');
    assert.equal(await provider.webhookTrusted({ ...headers, 'paypal-transmission-sig': undefined }, raw), false);
    assert.equal(await new PaypalProvider('client-fake', 'secret-fake', paypal.url).webhookTrusted(headers, raw), false, 'no webhook ID, nothing trusted');
    paypal.state.webhookValid = false;
    assert.equal(await provider.webhookTrusted(headers, raw), false);
    paypal.state.webhookValid = true;
    assert.equal(paypalOrderOf({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORD9' } }), 'ORD9');
    assert.equal(paypalOrderOf({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP1', supplementary_data: { related_ids: { order_id: 'ORD9' } } } }), 'ORD9');
    assert.equal(paypalOrderOf({ event_type: 'CUSTOMER.DISPUTE.CREATED', resource: { id: 'PP-D-1' } }), null);
  });
});

describe('PayPal through the API', () => {
  let server;
  let admin;

  before(async () => {
    server = await startApp({ env: { ...paypal.env, USD_FUNDING_HOLD_HOURS: '0' } });
    admin = await adminClient(server, ['operations', 'finance']);
  });

  after(async () => {
    await server?.close();
  });

  test('a bitocard.com customer tops up their US dollar wallet with PayPal (never naira): credited once captured on their return', async () => {
    const prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
    const fresh = new Date(Date.now() + 3600_000);
    for (const source of ['open_exchange_rates', 'flutterwave']) await prisma.exchangeRate.create({ data: { currency: 'NGN', source, unitsPerUsd: 1500, fetchedAt: fresh } });
    const methods = await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'checkout', enabled: ['paypal'] });
    assert.equal(methods.status, 200, JSON.stringify(methods.json));

    let token = null;
    const shopper = async (method, path, body) => {
      const res = await fetch(`${server.base}${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': '246802' } : {}), ...(method === 'POST' ? { 'idempotency-key': `pp-${Math.random()}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => null);
      if (json?.session?.token) token = json.session.token;
      return { status: res.status, json };
    };
    const email = `paypal-${Date.now()}@example.com`;
    assert.equal((await shopper('POST', '/v1/store/account/signup', { name: 'Ada Obi', email, password: 'correct horse battery', country: 'NG' })).status, 201);
    assert.equal((await shopper('POST', '/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
    assert.equal((await shopper('POST', '/v1/store/account/transaction-pin/code')).status, 200);
    assert.equal((await shopper('POST', '/v1/store/account/transaction-pin', { code: await lastEmailCode(server.app, email), pin: '246802' })).status, 200);

    const naira = await shopper('POST', '/v1/store/wallet/top-ups', { amount: 1_500_000, method: 'paypal', return_url: 'https://bitocard.com/account/wallet' });
    assert.deepEqual([naira.status, naira.json.error?.code], [400, 'payment_method_unavailable'], 'a local currency never goes through PayPal');
    const started = await shopper('POST', '/v1/store/wallet/top-ups', { amount: 1_000, currency: 'USD', method: 'paypal', return_url: 'https://bitocard.com/account/wallet' });
    assert.equal(started.status, 201, JSON.stringify(started.json));
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: started.json.id } });
    assert.deepEqual([payment.provider, payment.currency, payment.chargeCurrency], ['paypal', 'USD', null], 'charged in its own currency');
    const sent = paypal.state.orders[payment.providerTransactionId].body.purchase_units[0].amount;
    assert.deepEqual([sent.currency_code, sent.value], ['USD', '10.00']);

    // The payer approves on PayPal and comes back: reading the top-up captures it and credits the dollars.
    paypal.state.orders[payment.providerTransactionId].status = 'APPROVED';
    const back = await shopper('GET', `/v1/store/wallet/top-ups/${started.json.id}`);
    assert.equal(back.json.status, 'succeeded', JSON.stringify(back.json));
    const wallet = await shopper('GET', '/v1/store/wallet?currency=USD');
    assert.equal(wallet.json.wallets.find(item => item.currency === 'USD').balance, 1_000);
    assert.equal((await admin.get('/v1/admin/ledger/check')).json.ok, true);
  });

  test('a notification that PayPal does not confirm is refused; a confirmed one settles the order it names', async () => {
    const raw = JSON.stringify({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORD-nobody' } });
    const headers = { 'content-type': 'application/json', 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-id': 't2', 'paypal-transmission-sig': 'sig', 'paypal-transmission-time': '2026-11-29T00:00:00Z' };
    paypal.state.webhookValid = false;
    assert.equal((await fetch(`${server.base}/v1/webhooks/paypal`, { method: 'POST', headers, body: raw })).status, 401);
    paypal.state.webhookValid = true;
    const ok = await fetch(`${server.base}/v1/webhooks/paypal`, { method: 'POST', headers, body: raw });
    assert.deepEqual([ok.status, (await ok.json()).reason], [200, 'unknown_payment']);
  });

  test('Settings > Integrations has PayPal with its Sandbox switch, and Test connection gets a token', async () => {
    // (Test connection itself is covered by the reseller connection check, which it runs.)
    const superAdmin = await adminClient(server, ['super_admin']);
    const list = await superAdmin.get('/v1/admin/integrations');
    const group = list.json.data.find(item => item.id === 'paypal');
    assert.ok(group, 'PayPal is listed');
    assert.deepEqual(group.fields.map(field => field.key).sort(), ['PAYPAL_API_URL', 'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_SANDBOX', 'PAYPAL_WEBHOOK_ID']);
  });
});
