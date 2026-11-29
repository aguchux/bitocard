// Customers' receipts: every paid order has one to download (a receipt once delivered, a payment receipt while it is
// on its way or after a refund), every top-up that reached the wallet and every credited bank deposit has a payment
// receipt, each as JSON and as a PDF, only for the customer it belongs to; and the app opens them through a
// five-minute signed link tied to the session.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, lastEmailCode, startApp } from './helpers.mjs';

let server;
let admin;
let prisma;

before(async () => {
  server = await startApp({ env: { CRON_SECRET: 'cron-secret', CHECKOUT_SANDBOX: 'on' } });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  admin = await adminClient(server, ['finance', 'operations']);
  // Paying at checkout from the sandbox (the Customer checkout integration's Sandbox is on in tests).
  await prisma.featureSwitch.create({ data: { key: 'customer_wallets', enabled: false } });
  await prisma.countryCategory.upsert({
    where: { countryCode_category: { countryCode: 'NG', category: 'gift_cards' } },
    create: { countryCode: 'NG', category: 'gift_cards', enabled: true },
    update: { enabled: true, customerVerification: false },
  });
  // BitoCard's checkout methods in Nigeria (the sandbox stands in for them).
  assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'checkout', enabled: ['stripe'] })).status, 200);
  for (const source of ['open_exchange_rates', 'flutterwave']) {
    await prisma.exchangeRate.create({ data: { currency: 'NGN', source, unitsPerUsd: 1500, fetchedAt: new Date(Date.now() + 3600_000) } });
  }
});

after(async () => {
  await server?.close();
});

const pin = '246802';

/** A store's server for one customer: their session and PIN in headers; `raw` returns the response itself (PDFs). */
function storeServer() {
  let token = null;
  const send = (method, path, body) =>
    fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': pin } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `store-${Date.now()}-${Math.random()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const request = async (method, path, body) => {
    const res = await send(method, path, body);
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  return { get: path => request('GET', path), post: (path, body = {}) => request('POST', path, body), raw: path => send('GET', path) };
}

let counter = 0;
async function customer() {
  const shopper = storeServer();
  const email = `receipts${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Ada Obi', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
  assert.equal((await shopper.post('/v1/store/account/transaction-pin/code')).status, 200);
  assert.equal((await shopper.post('/v1/store/account/transaction-pin', { code: await lastEmailCode(server.app, email), pin })).status, 200);
  shopper.id = signup.json.customer.id;
  shopper.email = email;
  return shopper;
}

async function giftCard(title, codes) {
  const created = await admin.post('/v1/admin/stock', {
    category: 'gift_cards',
    country: 'NG',
    brand: 'amazon',
    title,
    description: 'An Amazon gift card.',
    redeem_instructions: 'Redeem at amazon.com/redeem.',
    currency: 'USD',
    face_value: 2500,
    cost: 2000,
    listed: true,
    codes: codes.map(code => ({ code })),
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json.product;
}

const isPdf = async res => {
  const bytes = Buffer.from(await res.arrayBuffer());
  return res.headers.get('content-type') === 'application/pdf' && bytes.subarray(0, 5).toString() === '%PDF-' && /attachment; filename="(payment-)?receipt-/.test(res.headers.get('content-disposition') ?? '');
};

describe('customer receipts', () => {
  test('an order has no receipt until paid, then a payment receipt, then a numbered receipt once delivered; only for its customer', async () => {
    const product = await giftCard('Amazon Receipt Card', ['RECEIPT-CODE-0001']);
    const shopper = await customer();
    const started = await shopper.post('/v1/store/checkouts', { product_id: product.id, face_value: 2500, country: 'NG', return_url: 'https://shop.example/checkout/return' });
    assert.equal(started.status, 201, JSON.stringify(started.json));
    const id = started.json.id;

    const early = await shopper.get(`/v1/store/checkouts/${id}/receipt`);
    assert.deepEqual([early.status, early.json.error.code], [409, 'receipt_unavailable']);

    // Paid, but the order still on its way: a payment receipt.
    await prisma.checkout.update({ where: { id }, data: { status: 'paid' } });
    const paid = await shopper.get(`/v1/store/checkouts/${id}/receipt`);
    assert.equal(paid.status, 200, JSON.stringify(paid.json));
    assert.deepEqual([paid.json.kind, paid.json.status, paid.json.number.startsWith('PAY-'), paid.json.mode], ['payment_receipt', 'paid', true, 'test']);
    await prisma.checkout.update({ where: { id }, data: { status: 'awaiting_payment' } });

    const done = await shopper.post(`/v1/store/checkouts/${id}/simulate`, { outcome: 'succeeded', order: 'completed' });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    const receipt = await shopper.get(`/v1/store/checkouts/${id}/receipt`);
    assert.equal(receipt.status, 200, JSON.stringify(receipt.json));
    assert.equal(receipt.json.kind, 'receipt');
    assert.equal(receipt.json.number, done.json.order.receipt_number);
    assert.deepEqual([receipt.json.customer.email, receipt.json.total, receipt.json.currency, receipt.json.items[0].description], [shopper.email, started.json.amount, started.json.currency, 'Amazon Receipt Card']);
    assert.deepEqual(receipt.json.seller, { name: 'Bitocard Digital Store', company_number: null, company_number_label: null, registered_address: null }, 'no company number or address');
    assert.doesNotMatch(JSON.stringify(receipt.json), /RECEIPT-CODE|cost|wholesale|supplier/i, 'never the codes, costs or suppliers');

    assert.ok(await isPdf(await shopper.raw(`/v1/store/checkouts/${id}/receipt.pdf`)));
    const stranger = await customer();
    assert.equal((await stranger.get(`/v1/store/checkouts/${id}/receipt`)).status, 404);
    assert.equal((await stranger.raw(`/v1/store/checkouts/${id}/receipt.pdf`)).status, 404);
  });

  test('top-ups and credited bank deposits have payment receipts; the app opens any receipt through a signed link', async () => {
    // Top-ups need store wallets (switched off above for paying at checkout).
    await prisma.featureSwitch.updateMany({ where: { key: 'customer_wallets' }, data: { enabled: true } });
    const shopper = await customer();
    const topUp = await shopper.post('/v1/store/wallet/top-ups', { amount: 500_000, return_url: 'https://shop.example/account/wallet' });
    assert.equal(topUp.status, 201, JSON.stringify(topUp.json));
    assert.equal((await shopper.get(`/v1/store/wallet/top-ups/${topUp.json.id}/receipt`)).json.error.code, 'receipt_unavailable', 'not before it is paid');
    assert.equal((await shopper.post(`/v1/store/wallet/top-ups/${topUp.json.id}/simulate`, { outcome: 'succeeded' })).status, 200);
    const receipt = await shopper.get(`/v1/store/wallet/top-ups/${topUp.json.id}/receipt`);
    assert.equal(receipt.status, 200, JSON.stringify(receipt.json));
    assert.deepEqual([receipt.json.kind, receipt.json.status, receipt.json.total, receipt.json.for.type], ['payment_receipt', 'credited', 500_000, 'top_up']);
    assert.ok(await isPdf(await shopper.raw(`/v1/store/wallet/top-ups/${topUp.json.id}/receipt.pdf`)));
    const activity = await shopper.get('/v1/store/wallet/transactions');
    assert.ok(activity.json.data.some(item => item.top_up_id === topUp.json.id), 'the wallet’s activity names the top-up, for its receipt');

    // A bank deposit finance credited: its receipt shows what arrived.
    assert.equal((await admin.put('/v1/admin/switches/bank_deposits', { country_code: 'NG', enabled: true })).status, 200);
    const account = await admin.post('/v1/admin/bank-deposit-accounts', { country: 'NG', bank_name: 'Zenith Bank', account_name: 'De-Golojan Technologies Ltd', account_number: '1012345678' });
    assert.equal(account.status, 201, JSON.stringify(account.json));
    const deposit = await shopper.post('/v1/store/wallet/bank-deposits', { amount: 300_000 });
    assert.equal(deposit.status, 201, JSON.stringify(deposit.json));
    assert.equal((await shopper.get(`/v1/store/wallet/bank-deposits/${deposit.json.id}/receipt`)).status, 409);
    const credited = await admin.post(`/v1/admin/bank-deposits/${deposit.json.id}/credit`, { amount: 290_000, external_reference: 'ZEN-123' });
    assert.equal(credited.status, 200, JSON.stringify(credited.json));
    const depositReceipt = await shopper.get(`/v1/store/wallet/bank-deposits/${deposit.json.id}/receipt`);
    assert.deepEqual([depositReceipt.json.number, depositReceipt.json.total, depositReceipt.json.paid.reference], [deposit.json.number, 290_000, 'ZEN-123']);
    const credit = (await shopper.get('/v1/store/wallet/transactions')).json.data.find(item => item.bank_deposit_id === deposit.json.id);
    assert.ok(credit, 'the credit names its deposit');

    // The app: a signed link, opened without the session header, tied to the session that asked.
    const link = await shopper.post('/v1/store/receipts/links', { kind: 'top-ups', id: topUp.json.id });
    assert.equal(link.status, 200, JSON.stringify(link.json));
    assert.match(link.json.path, /^\/v1\/store\/receipts\/bcr_/);
    const opened = await fetch(`${server.base}${link.json.path}`);
    assert.ok(await isPdf(opened));
    const tampered = link.json.path.replace(topUp.json.id, deposit.json.id);
    assert.equal((await fetch(`${server.base}${tampered}`)).status, 404, 'a link names one receipt');
    const stranger = await customer();
    assert.equal((await stranger.post('/v1/store/receipts/links', { kind: 'top-ups', id: topUp.json.id })).status, 404, 'only for its own receipts');
    assert.equal((await shopper.post('/v1/store/account/signout')).status, 200);
    assert.equal((await fetch(`${server.base}${link.json.path}`)).status, 404, 'signing out ends the link');
  });
});
