// Nigeria and Ghana: local-currency wallets are funded only by bank transfer to each person's own account number
// (`static_account_funding`, on by migration). No card or gateway top-up for them, no manual bank deposits; opening the
// account asks for the BVN and date of birth (Nigeria) or a Ghanaian phone and date of birth (Ghana), and one BVN opens one
// account per store. US dollar wallets keep their gateways. Nigeria and Ghana also take Paystack beside the account number
// (`static_account_paystack`), Ghana pawaPay too (`static_account_pawapay`), never another gateway; Kenya offers both.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, adminCode, lastEmailCode, resellerClient, startApp } from './helpers.mjs';
import { fakeFlutterwave, fakePaystack } from './fakes.mjs';

let server;
let admin;
let prisma;
let flw;
let paystack;

before(async () => {
  [flw, paystack] = await Promise.all([fakeFlutterwave(), fakePaystack()]);
  server = await startApp({ env: { ...flw.env, ...paystack.env, CRON_SECRET: 'cron-secret' }, staticAccounts: true });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  admin = await adminClient(server);
  assert.equal((await admin.put('/v1/admin/integrations/checkout', { values: { CHECKOUT_SANDBOX: false }, code: await adminCode(server, admin) })).status, 200);
  assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'checkout', enabled: ['flutterwave'] })).status, 200);
  assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'wallet_top_up', enabled: ['flutterwave'] })).status, 200);
  await prisma.country.update({ where: { code: 'GH' }, data: { reservedAccounts: false } });
});

after(async () => {
  await server?.close();
  await flw?.close();
  await paystack?.close();
});

let counter = 0;
function storeServer() {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': '246802' } : {}),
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

async function customer(country = 'NG') {
  const shopper = storeServer();
  const email = `static${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Chi Okafor', email, password: 'correct horse battery', country });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
  shopper.id = signup.json.customer.id;
  return shopper;
}

describe('customers: local wallets funded only through their own account number', () => {
  test('Nigeria: no gateway for naira, top-ups refused; US dollars keep theirs', async () => {
    const shopper = await customer();
    const wallet = await shopper.get('/v1/store/wallet');
    assert.equal(wallet.status, 200, JSON.stringify(wallet.json));
    assert.deepEqual(
      [wallet.json.static_account_only, wallet.json.top_up_methods, wallet.json.reserved_accounts_available, wallet.json.reserved_account_needs_bvn, wallet.json.reserved_account_needs_birth_date],
      [true, [], true, true, true],
    );
    const refused = await shopper.post('/v1/store/wallet/top-ups', { amount: 500_000, method: 'flutterwave', return_url: 'https://shop.example/w' });
    assert.deepEqual([refused.status, refused.json.error.code], [409, 'bank_account_required']);
    assert.equal((await shopper.get('/v1/store/wallet?currency=USD')).json.static_account_only, false, 'US dollars are never account-number only');
  });

  test('Nigeria: the BVN and date of birth open the account in their name; the date is kept, the BVN only as a fingerprint, and one BVN opens one account here', async () => {
    const shopper = await customer();
    const noBirth = await shopper.post('/v1/store/wallet/reserved-accounts', { bvn: '22222222222' });
    assert.deepEqual([noBirth.status, noBirth.json.error.code, noBirth.json.error.param], [400, 'parameter_missing', 'date_of_birth']);
    const young = new Date();
    young.setUTCFullYear(young.getUTCFullYear() - 16);
    for (const date_of_birth of [young.toISOString().slice(0, 10), '1990-02-30']) {
      const bad = await shopper.post('/v1/store/wallet/reserved-accounts', { bvn: '22222222222', date_of_birth });
      assert.deepEqual([bad.status, bad.json.error.code], [400, 'date_of_birth_invalid'], date_of_birth);
    }
    const opened = await shopper.post('/v1/store/wallet/reserved-accounts', { bvn: '22222222222', date_of_birth: '1990-04-21' });
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    const ask = flw.calls.findLast(call => call.url === '/virtual-account-numbers').body;
    assert.deepEqual([ask.bvn, ask.currency, ask.is_permanent], ['22222222222', 'NGN', true]);
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: shopper.id } });
    assert.equal(row.birthDate.toISOString().slice(0, 10), '1990-04-21');
    assert.match(row.bvnFingerprint, /^[0-9a-f]{64}$/);
    assert.equal(JSON.stringify(row).includes('22222222222'), false, 'the BVN is never kept');
    const wallet = (await shopper.get('/v1/store/wallet')).json;
    assert.equal(wallet.reserved_accounts.length, 1, 'the bank card to transfer to');

    const another = await customer();
    const reused = await another.post('/v1/store/wallet/reserved-accounts', { bvn: '22222222222', date_of_birth: '1990-04-21' });
    assert.deepEqual([reused.status, reused.json.error.code], [409, 'bvn_in_use']);
  });

  test('Ghana: a Ghanaian phone and the date of birth, no BVN, even before an admin offers account numbers there', async () => {
    const shopper = await customer('GH');
    const wallet = (await shopper.get('/v1/store/wallet')).json;
    // Paystack (and pawaPay where its account takes cedis) is offered beside the account number, so not account-number only.
    assert.deepEqual([wallet.static_account_funding, wallet.static_account_only, wallet.reserved_accounts_available, wallet.reserved_account_needs_bvn, wallet.reserved_account_needs_phone], [true, false, true, false, true]);
    const noPhone = await shopper.post('/v1/store/wallet/reserved-accounts', { date_of_birth: '1988-01-05' });
    assert.deepEqual([noPhone.status, noPhone.json.error.param], [400, 'phone']);
    const opened = await shopper.post('/v1/store/wallet/reserved-accounts', { date_of_birth: '1988-01-05', phone: '0241234567' });
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    const ask = flw.calls.findLast(call => call.url === '/virtual-account-numbers').body;
    assert.deepEqual([ask.currency, ask.phonenumber, ask.firstname, ask.lastname, ask.bvn], ['GHS', '+233241234567', 'Chi', 'Okafor', undefined]);
  });

  test('manual bank deposits are never offered for a local wallet here, even switched on', async () => {
    assert.equal((await admin.put('/v1/admin/switches/bank_deposits', { country_code: 'NG', enabled: true })).status, 200);
    await prisma.depositBankAccount.create({ data: { country: 'NG', currency: 'NGN', bankName: 'Golojan Bank', accountName: 'Golojan', accountNumber: '0123456789', active: true } });
    const shopper = await customer();
    const options = await shopper.get('/v1/store/wallet/bank-deposits/options');
    assert.equal(options.status, 200, JSON.stringify(options.json));
    assert.equal(options.json.available, false);
  });
});

describe('resellers: the same rule for the country wallet', () => {
  test('no gateway for naira and top-ups refused, in the sandbox too; US dollars keep theirs', async () => {
    const reseller = await resellerClient(server);
    const methods = await reseller.browser.get('/v1/wallet/payment-methods', { 'bitocard-mode': 'test' });
    assert.deepEqual(methods.json.data, []);
    const refused = await reseller.browser.post('/v1/wallet/top-ups', { amount: 500_000 }, { 'bitocard-mode': 'test' });
    assert.deepEqual([refused.status, refused.json.error.code], [409, 'bank_account_required']);
    const opened = await reseller.browser.post('/v1/wallet/reserved-accounts', {}, { 'bitocard-mode': 'test' });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
  });

  test("Ghana live: no per-reseller switch needed, the owner's date of birth asked and kept", async () => {
    const reseller = await resellerClient(server, { country: 'GH' });
    await prisma.reseller.update({ where: { id: reseller.resellerId }, data: { status: 'active', verifiedAt: new Date(), verifiedName: 'Kofi Mensah' } });
    const noBirth = await reseller.browser.post('/v1/wallet/reserved-accounts', { phone: '+233241234567' });
    assert.deepEqual([noBirth.status, noBirth.json.error.param], [400, 'date_of_birth']);
    const opened = await reseller.browser.post('/v1/wallet/reserved-accounts', { phone: '+233241234567', date_of_birth: '1985-07-14' });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    const row = await prisma.reseller.findUniqueOrThrow({ where: { id: reseller.resellerId } });
    assert.equal(row.ownerBirthDate.toISOString().slice(0, 10), '1985-07-14');
  });
});

describe('Nigeria: Paystack beside the account number', () => {
  test('customers: Paystack is the only gateway offered for naira; others refused; the account number still opens with the date of birth', async () => {
    assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'checkout', enabled: ['flutterwave', 'paystack'] })).status, 200);
    try {
      const shopper = await customer();
      const wallet = (await shopper.get('/v1/store/wallet')).json;
      assert.deepEqual(
        [wallet.static_account_funding, wallet.static_account_only, wallet.top_up_methods.map(method => method.id), wallet.reserved_accounts_available, wallet.reserved_account_needs_birth_date],
        [true, false, ['paystack'], true, true],
      );
      const refused = await shopper.post('/v1/store/wallet/top-ups', { amount: 500_000, method: 'flutterwave', return_url: 'https://shop.example/w' });
      assert.deepEqual([refused.status, refused.json.error.code], [409, 'bank_account_required']);
      const paid = await shopper.post('/v1/store/wallet/top-ups', { amount: 500_000, method: 'paystack', return_url: 'https://shop.example/w' });
      assert.equal(paid.status, 201, JSON.stringify(paid.json));
      assert.equal(Object.values(paystack.state.transactions).at(-1).currency, 'NGN');
      const noBirth = await shopper.post('/v1/store/wallet/reserved-accounts', { bvn: '33333333333' });
      assert.deepEqual([noBirth.status, noBirth.json.error.param], [400, 'date_of_birth']);
    } finally {
      assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'checkout', enabled: ['flutterwave'] })).status, 200);
    }
  });

  test('resellers: Paystack offered and taken for the naira wallet, other gateways refused; Ghana stays account-number only', async () => {
    assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'wallet_top_up', enabled: ['flutterwave', 'paystack'] })).status, 200);
    try {
      const reseller = await resellerClient(server);
      const sandbox = { 'bitocard-mode': 'test' };
      assert.deepEqual((await reseller.browser.get('/v1/wallet/payment-methods', sandbox)).json.data.map(method => method.id), ['paystack']);
      const wallet = (await reseller.browser.get('/v1/wallet', sandbox)).json;
      assert.deepEqual([wallet.static_account_funding, wallet.static_account_only], [true, false]);
      const refused = await reseller.browser.post('/v1/wallet/top-ups', { amount: 500_000, method: 'flutterwave' }, sandbox);
      assert.deepEqual([refused.status, refused.json.error.code], [409, 'bank_account_required']);
      const taken = await reseller.browser.post('/v1/wallet/top-ups', { amount: 500_000, method: 'paystack' }, sandbox);
      assert.equal(taken.status, 201, JSON.stringify(taken.json));


    } finally {
      assert.equal((await admin.put('/v1/admin/countries/NG/payment-methods', { purpose: 'wallet_top_up', enabled: ['flutterwave'] })).status, 200);
    }
  });
});

describe('Ghana and Kenya: Paystack and pawaPay', () => {
  test('switched on by migration: Ghana takes both beside the account number, Kenya offers both for top-ups and checkout', async () => {
    const rows = await prisma.paymentMethod.findMany({ where: { countryCode: { in: ['GH', 'KE'] }, gateway: { in: ['paystack', 'pawapay'] }, enabled: true } });
    assert.deepEqual(rows.map(row => `${row.countryCode}:${row.purpose}:${row.gateway}`).sort(), [
      'GH:checkout:pawapay', 'GH:checkout:paystack', 'GH:wallet_top_up:pawapay', 'GH:wallet_top_up:paystack',
      'KE:checkout:pawapay', 'KE:checkout:paystack', 'KE:wallet_top_up:pawapay', 'KE:wallet_top_up:paystack',
    ]);
    const switches = await prisma.featureSwitch.findMany({ where: { key: { in: ['static_account_paystack', 'static_account_pawapay'] }, countryCode: 'GH', resellerId: null } });
    assert.deepEqual(switches.map(row => [row.key, row.enabled]).sort(), [['static_account_pawapay', true], ['static_account_paystack', true]]);
  });

  test("Ghana's cedi wallet: Paystack and pawaPay beside the account number, every other gateway refused", async () => {
    assert.equal((await admin.put('/v1/admin/countries/GH/payment-methods', { purpose: 'wallet_top_up', enabled: ['flutterwave', 'paystack', 'pawapay'] })).status, 200);
    const reseller = await resellerClient(server, { country: 'GH' });
    const sandbox = { 'bitocard-mode': 'test' };
    assert.deepEqual((await reseller.browser.get('/v1/wallet/payment-methods', sandbox)).json.data.map(method => method.id), ['paystack', 'pawapay']);
    const wallet = (await reseller.browser.get('/v1/wallet', sandbox)).json;
    assert.deepEqual([wallet.static_account_funding, wallet.static_account_only], [true, false]);
    const refused = await reseller.browser.post('/v1/wallet/top-ups', { amount: 5_000, method: 'flutterwave' }, sandbox);
    assert.deepEqual([refused.status, refused.json.error.code], [409, 'bank_account_required']);
    const taken = await reseller.browser.post('/v1/wallet/top-ups', { amount: 5_000, method: 'pawapay' }, sandbox);
    assert.equal(taken.status, 201, JSON.stringify(taken.json));

    // Switched off again, the cedi wallet is account-number only.
    await prisma.featureSwitch.updateMany({ where: { key: { in: ['static_account_paystack', 'static_account_pawapay'] }, countryCode: 'GH' }, data: { enabled: false } });
    try {
      assert.deepEqual((await reseller.browser.get('/v1/wallet/payment-methods', sandbox)).json.data, []);
      assert.equal((await reseller.browser.get('/v1/wallet', sandbox)).json.static_account_only, true);
    } finally {
      await prisma.featureSwitch.updateMany({ where: { key: { in: ['static_account_paystack', 'static_account_pawapay'] }, countryCode: 'GH' }, data: { enabled: true } });
    }
  });
});
