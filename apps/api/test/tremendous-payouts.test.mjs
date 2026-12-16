// Resellers' withdrawals paid as a Tremendous reward: emailed to the owner's own confirmed address, with the bank payout
// rules (verified, 24-hour wait, minimum), our reference as the order's external_id (so a repeat or an unclear answer
// never pays twice), outcomes applied once, and Tremendous's signed webhook only prompting a check.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminClient, adminCode, fakeService, lastEmailCode, resellerClient, startApp } from './helpers.mjs';

let server;
let tremendous;
let prisma;
let wallets;

const state = { orders: {}, reply: 'EXECUTED', refuse: null, timeout: false, rewards: {}, resent: [], cancelled: [], redeemed: new Set() };

before(async () => {
  tremendous = await fakeService(({ method, url, headers, body }) => {
    if (headers.authorization !== 'Bearer tremendous-key') return { status: 401, body: { errors: { message: 'Unauthorized', payload: {} } } };
    const path = url.replace(/^\/api\/v2/, '');
    if (method === 'GET' && path === '/funding_sources/BALANCE') {
      return { body: { funding_source: { method: 'balance', id: 'GCTHLCMFVYMD', status: 'active', meta: { available_amount: 6000, pending_amount: 125.5, currency_code: 'USD' } } } };
    }
    const reward = path.match(/^\/rewards\/([^/]+)(\/(resend|cancel))?$/);
    if (reward) {
      const [, id, , action] = reward;
      if (!(id in state.rewards)) return { status: 404, body: { errors: { message: 'No resource could be found for the provided ID.' } } };
      if (method === 'GET' && !action) return { body: { reward: { id, delivery: { method: 'EMAIL', status: state.rewards[id] } } } };
      if (method === 'POST' && action === 'resend') {
        if (state.rewards[id] !== 'FAILED') return { status: 422, body: { errors: { message: 'Only rewards with a previous delivery failure can be resent.' } } };
        state.resent.push(id);
        state.rewards[id] = 'SCHEDULED';
        return { body: {} };
      }
      if (method === 'POST' && action === 'cancel') {
        if (state.redeemed.has(id) || state.rewards[id] !== 'FAILED') return { status: 422, body: { errors: { message: 'Reward cannot be canceled.' } } };
        state.cancelled.push(id);
        state.rewards[id] = 'CANCELED';
        return { body: {} };
      }
    }
    if (method === 'GET' && path === '/funding_sources') {
      return { body: { funding_sources: [{ method: 'balance', id: 'GCTHLCMFVYMD', usage_permissions: ['api_orders'], status: 'active', meta: { available_cents: 600000, pending_cents: 0 } }] } };
    }
    if (method === 'POST' && path === '/orders') {
      if (state.refuse) return { status: state.refuse, body: { errors: { message: 'Order failed: validation failure', payload: { reward: { value: 'too large' } } } } };
      const existing = state.orders[body.external_id];
      if (existing) return { status: 201, body: { order: existing.order } };
      const rewardId = `RWD${Object.keys(state.orders).length + 1}`.padEnd(12, 'X');
      state.rewards[rewardId] = 'SCHEDULED';
      const order = {
        id: `ORD${Object.keys(state.orders).length + 1}`.padEnd(12, 'X'),
        external_id: body.external_id,
        status: state.reply,
        created_at: new Date().toISOString(),
        payment: { subtotal: body.reward.value.denomination, total: body.reward.value.denomination, fees: 0, currency_code: body.reward.value.currency_code },
        rewards: [{ id: rewardId, delivery: { method: 'EMAIL', status: 'SCHEDULED' } }],
      };
      state.orders[body.external_id] = { body, order };
      if (state.timeout) return { status: 504, body: { errors: { message: 'Gateway timeout' } } };
      return { body: { order } };
    }
    if (method === 'GET' && path.startsWith('/orders/')) {
      const id = decodeURIComponent(path.slice('/orders/'.length));
      const found = state.orders[id] ?? Object.values(state.orders).find(item => item.order.id === id);
      if (!found) return { status: 404, body: { errors: { message: 'No resource could be found for the provided ID.' } } };
      return { body: { order: found.order } };
    }
    return { status: 404, body: { errors: { message: 'Not found' } } };
  });
  server = await startApp({
    env: {
      CRON_SECRET: 'cron-secret',
      TREMENDOUS_API_KEY: 'tremendous-key',
      TREMENDOUS_API_URL: `${tremendous.url}/api/v2`,
      TREMENDOUS_CAMPAIGN_ID: 'CAMPAIGN1',
      TREMENDOUS_WEBHOOK_SECRET: 'whsec-private-key',
    },
  });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  wallets = server.app.get((await import('../dist/ledger/wallet.service.js')).WalletService);
});

after(async () => {
  await server?.close();
  await tremendous?.close();
});

const sandbox = { 'bitocard-mode': 'test' };

/** A Nigerian reseller with withdrawable earnings, verified for live. */
async function earner({ mode = 'test', earnings = 5_000_000 } = {}) {
  const reseller = await resellerClient(server, { country: 'NG' });
  if (mode === 'live') await prisma.reseller.update({ where: { id: reseller.resellerId }, data: { status: 'active', verifiedAt: new Date(), verifiedName: 'Ada Okafor' } });
  if (earnings) await wallets.adjust(null, { resellerId: reseller.resellerId, mode, balance: 'earnings', amount: earnings, reason: 'Matured test earnings' });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: reseller.userId } });
  return { ...reseller, email: user.email };
}

const earnings = async (resellerId, mode) => BigInt((await wallets.wallet(resellerId, mode)).earnings.withdrawable);

/** A live Tremendous account past its 24-hour wait. */
async function readyAccount(browser) {
  const account = (await browser.post('/v1/tremendous-accounts', {})).json;
  await prisma.bankAccount.update({ where: { id: account.id }, data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });
  return account;
}

describe('Tremendous payout accounts', () => {
  test('the owner’s own confirmed email, masked in lists and encrypted at rest, once per address', async () => {
    const { browser, email, resellerId } = await earner();
    const added = await browser.post('/v1/tremendous-accounts', {}, sandbox);
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.deepEqual([added.json.kind, added.json.bank_code, added.json.bank_name], ['tremendous', 'tremendous', 'Tremendous']);
    assert.equal(added.json.account_number_last4, `${email[0]}•••@${email.split('@')[1]}`);
    assert.equal((await browser.post('/v1/tremendous-accounts', {}, sandbox)).json.error.code, 'bank_account_exists');
    assert.equal((await browser.get('/v1/bank-accounts', sandbox)).json.data[0].kind, 'tremendous');
    const stored = await prisma.bankAccount.findFirst({ where: { resellerId } });
    assert.ok(!JSON.stringify(stored).includes(email), 'the address is encrypted');
  });

  test('live: an unverified reseller and an unconfirmed email are refused; the verified name is used, after a 24-hour wait', async () => {
    const unverified = await earner({ earnings: 0 });
    assert.equal((await unverified.browser.post('/v1/tremendous-accounts', {})).status, 403);

    const { browser, userId } = await earner({ mode: 'live', earnings: 0 });
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: null } });
    assert.equal((await browser.post('/v1/tremendous-accounts', {})).json.error.code, 'email_not_verified');
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    const added = await browser.post('/v1/tremendous-accounts', {});
    assert.deepEqual([added.status, added.json.account_name], [201, 'Ada Okafor']);
    assert.ok(new Date(added.json.payouts_available_from) > new Date(Date.now() + 23 * 3600_000), '24-hour wait');
  });

  test('Test connection reads the balance funding source', async () => {
    const { adminClient } = await import('./helpers.mjs');
    const admin = await adminClient(server, ['super_admin']);
    const tested = await admin.post('/v1/admin/integrations/tremendous/test', {});
    assert.deepEqual([tested.json.ok, tested.json.message], [true, 'Balance available: US$6000.00.'], JSON.stringify(tested.json));
  });
});

describe('withdrawing through Tremendous', () => {
  test('sandbox: earnings set aside, settled by simulate', async () => {
    const { browser, resellerId } = await earner();
    const account = (await browser.post('/v1/tremendous-accounts', {}, sandbox)).json;
    const payout = await browser.post('/v1/payouts', { amount: 2_000_000, bank_account_id: account.id }, sandbox);
    assert.deepEqual([payout.status, payout.json.status, payout.json.fee, payout.json.bank_account.kind], [201, 'processing', 0, 'tremendous']);
    assert.equal(await earnings(resellerId, 'test'), 3_000_000n);
    assert.equal((await browser.post(`/v1/payouts/${payout.json.id}/simulate`, { outcome: 'failed' }, sandbox)).json.status, 'failed');
    assert.equal(await earnings(resellerId, 'test'), 5_000_000n);
  });

  test('live: the reward is emailed to the owner in their currency under our reference, and an executed order is paid', async () => {
    const { browser, email, resellerId } = await earner({ mode: 'live' });
    const account = (await browser.post('/v1/tremendous-accounts', {})).json;
    assert.equal((await browser.post('/v1/payouts', { amount: 2_000_000, bank_account_id: account.id })).json.error.code, 'bank_account_cooling_off');
    await prisma.bankAccount.update({ where: { id: account.id }, data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });

    state.reply = 'EXECUTED';
    const payout = (await browser.post('/v1/payouts', { amount: 2_000_000, bank_account_id: account.id })).json;
    assert.equal(payout.status, 'paid', JSON.stringify(payout));
    const stored = await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } });
    const sent = state.orders[stored.reference].body;
    assert.deepEqual(
      [sent.payment.funding_source_id, sent.reward.value, sent.reward.recipient, sent.reward.delivery.method, sent.reward.campaign_id],
      ['BALANCE', { denomination: 20_000, currency_code: 'NGN' }, { name: 'Ada Okafor', email }, 'EMAIL', 'CAMPAIGN1'],
    );
    assert.equal(stored.provider, 'tremendous');
    assert.equal(await earnings(resellerId, 'live'), 3_000_000n);
    const entry = await prisma.journalEntry.findUnique({ where: { reference: `payout_paid:${payout.id}` } });
    assert.ok(entry, 'paid out of payouts in progress');
  });

  test('live: a refused order returns the money; an approval wait is settled by the signed webhook', async () => {
    const { browser, resellerId } = await earner({ mode: 'live' });
    const account = await readyAccount(browser);

    state.refuse = 400;
    const refused = (await browser.post('/v1/payouts', { amount: 1_500_000, bank_account_id: account.id })).json;
    assert.deepEqual([refused.status, refused.failure_reason], ['failed', 'Tremendous refused the payout.']);
    assert.equal(await earnings(resellerId, 'live'), 5_000_000n);
    state.refuse = null;

    state.reply = 'PENDING APPROVAL';
    const waiting = (await browser.post('/v1/payouts', { amount: 1_500_000, bank_account_id: account.id })).json;
    assert.equal(waiting.status, 'processing');
    const stored = await prisma.payout.findUniqueOrThrow({ where: { id: waiting.id } });
    state.orders[stored.reference].order.status = 'EXECUTED';

    const body = JSON.stringify({ event: 'ORDERS.APPROVED', uuid: 'evt-1', created_utc: new Date().toISOString(), payload: { resource: { id: state.orders[stored.reference].order.id, type: 'orders' }, meta: {} } });
    const forged = await fetch(`${server.base}/v1/webhooks/tremendous`, { method: 'POST', headers: { 'content-type': 'application/json', 'tremendous-webhook-signature': 'sha256=00' }, body });
    assert.equal(forged.status, 401);
    assert.equal((await browser.get(`/v1/payouts/${waiting.id}`)).json.status, 'processing');

    const signature = createHmac('sha256', 'whsec-private-key').update(body).digest('hex');
    const notice = await fetch(`${server.base}/v1/webhooks/tremendous`, { method: 'POST', headers: { 'content-type': 'application/json', 'tremendous-webhook-signature': `sha256=${signature}` }, body });
    assert.equal(notice.status, 200);
    assert.equal((await browser.get(`/v1/payouts/${waiting.id}`)).json.status, 'paid');
    assert.equal(await earnings(resellerId, 'live'), 3_500_000n);
    state.reply = 'EXECUTED';
  });

  test('live: an unclear answer is never sent again; the payments job reads it back by our reference', async () => {
    const { browser, resellerId } = await earner({ mode: 'live' });
    const account = await readyAccount(browser);
    state.reply = 'PENDING APPROVAL';
    state.timeout = true;
    const unclear = (await browser.post('/v1/payouts', { amount: 1_600_000, bank_account_id: account.id })).json;
    state.timeout = false;
    assert.equal(unclear.status, 'processing', 'the order was found by its external_id');
    const stored = await prisma.payout.findUniqueOrThrow({ where: { id: unclear.id } });
    assert.equal(Object.values(state.orders).filter(item => item.body.external_id === stored.reference).length, 1);

    state.orders[stored.reference].order.status = 'CANCELED';
    await prisma.payout.update({ where: { id: unclear.id }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    const run = await fetch(`${server.base}/v1/cron/payments`, { headers: { authorization: 'Bearer cron-secret' } });
    assert.equal(run.status, 200);
    const settled = (await browser.get(`/v1/payouts/${unclear.id}`)).json;
    assert.deepEqual([settled.status, settled.failure_reason], ['failed', 'Tremendous cancelled the payout.']);
    assert.equal(await earnings(resellerId, 'live'), 5_000_000n);
    state.reply = 'EXECUTED';
  });
});

// -- Customers: wallet money from top-ups and sales, past the payout hold ----------------------------------------------

function shopperClient() {
  let token = null;
  let pin = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, ...(pin ? { 'bitocard-transaction-pin': pin } : {}) } : {}),
        ...(method !== 'GET' ? { 'idempotency-key': `tw-${Date.now()}-${Math.random()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  return { get: path => request('GET', path), post: (path, body = {}) => request('POST', path, body), pin: value => (pin = value) };
}

let shoppers = 0;
let verified = new Set();
async function shopper() {
  const browser = shopperClient();
  const email = `tremendous${(shoppers += 1)}-${Date.now()}@example.com`;
  const signup = await browser.post('/v1/store/account/signup', { name: 'Ada Obi', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  await browser.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) });
  // Withdrawing needs the transaction PIN, set with a code emailed to the confirmed address.
  assert.equal((await browser.post('/v1/store/account/transaction-pin/code')).status, 200);
  assert.equal((await browser.post('/v1/store/account/transaction-pin', { code: await lastEmailCode(server.app, email), pin: '246802' })).status, 200);
  return { browser, id: signup.json.customer.id, email };
}

/** A wallet entry for the customer, dated `daysAgo` (top-ups and sales past the 15-day hold can be withdrawn). */
async function walletEntry(customerId, type, amount, { daysAgo = 30, debit = false } = {}) {
  const { LedgerService } = await import('../dist/ledger/ledger.service.js');
  const ledger = server.app.get(LedgerService);
  const reference = `test:${type}:${Math.random()}`;
  const wallet = { kind: 'customer_wallet', currency: 'NGN', customerId };
  const other = { kind: 'adjustments', currency: 'NGN' };
  const entry = await ledger.post({ mode: 'live', type, reference, description: type, lines: debit ? [{ account: wallet, debit: BigInt(amount) }, { account: other, credit: BigInt(amount) }] : [{ account: other, debit: BigInt(amount) }, { account: wallet, credit: BigInt(amount) }] });
  await prisma.journalEntry.update({ where: { id: entry.id }, data: { createdAt: new Date(Date.now() - daysAgo * 86_400_000) } });
}

const nairaWallet = async browser => (await browser.get('/v1/store/wallet/withdrawals')).json.wallets.find(item => item.currency === 'NGN');

describe('customers withdrawing through Tremendous', () => {
  before(async () => {
    const { IdentityService } = await import('../dist/identity/identity.service.js');
    const identity = server.app.get(IdentityService);
    identity.isCustomerVerified = async (_seller, _mode, reference) => verified.has(reference);
    identity.customerVerifiedName = async (_seller, _mode, reference) => (verified.has(reference) ? 'ADA OBI' : null);
  });

  test('top-ups and sales past the hold can go; bonuses are spent first and never withdrawn; recent money waits', async () => {
    const { browser, id } = await shopper();
    await walletEntry(id, 'customer_top_up', 2_000_000);
    await walletEntry(id, 'gift_card_sale', 1_000_000);
    await walletEntry(id, 'welcome_bonus', 500_000);
    await walletEntry(id, 'customer_deposit', 300_000, { daysAgo: 2 });
    let wallet = await nairaWallet(browser);
    assert.deepEqual([wallet.balance, wallet.available, wallet.waiting], [3_800_000, 3_000_000, 300_000], JSON.stringify(wallet));

    await walletEntry(id, 'wallet_purchase', 400_000, { debit: true, daysAgo: 1 });
    assert.equal((await nairaWallet(browser)).available, 3_000_000, 'the bonus paid for it');
    await walletEntry(id, 'wallet_purchase', 300_000, { debit: true, daysAgo: 1 });
    wallet = await nairaWallet(browser);
    assert.equal(wallet.available, 2_800_000, 'past the bonus, spending takes withdrawable money');
    const summary = (await browser.get('/v1/store/wallet/withdrawals')).json;
    assert.deepEqual([summary.hold_days, summary.blocked, summary.tremendous_available], [15, 'customer_verification_required', true]);
  });

  test('live: identity first; then a Tremendous account in the verified name, a 24-hour wait, and only what is withdrawable', async () => {
    const { browser, id, email } = await shopper();
    await walletEntry(id, 'customer_top_up', 3_000_000);
    await walletEntry(id, 'referral_bonus', 2_000_000);
    assert.equal((await browser.post('/v1/store/wallet/withdrawals/accounts/tremendous')).json.error.code, 'customer_verification_required');
    verified.add(id);

    const added = await browser.post('/v1/store/wallet/withdrawals/accounts/tremendous');
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.deepEqual([added.json.kind, added.json.name, added.json.detail, added.json.account_name, added.json.ready], ['tremendous', 'Tremendous', `t•••@example.com`, 'ADA OBI', false]);
    assert.equal((await browser.post('/v1/store/wallet/withdrawals/accounts/tremendous')).json.error.code, 'bank_account_exists');
    const noPin = await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 2_000_000, currency: 'NGN', account_id: added.json.id });
    assert.equal(noPin.status, 403, 'money leaving the wallet needs the PIN');
    browser.pin('246802');
    const early = await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 2_000_000, currency: 'NGN', account_id: added.json.id });
    assert.equal(early.json.error.code, 'bank_account_cooling_off');
    await prisma.customerBankAccount.update({ where: { id: added.json.id }, data: { payoutsFrom: new Date(Date.now() - 1000) } });

    const tooMuch = await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 4_000_000, currency: 'NGN', account_id: added.json.id });
    assert.deepEqual([tooMuch.status, tooMuch.json.error.code], [402, 'insufficient_funds'], 'the bonus cannot be withdrawn');

    state.reply = 'EXECUTED';
    const paid = await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 2_000_000, currency: 'NGN', account_id: added.json.id });
    assert.deepEqual([paid.status, paid.json.status], [201, 'paid'], JSON.stringify(paid.json));
    const stored = await prisma.customerPayout.findUniqueOrThrow({ where: { id: paid.json.id } });
    const sent = state.orders[stored.reference].body;
    assert.deepEqual([sent.reward.value, sent.reward.recipient, sent.reward.delivery.method], [{ denomination: 20_000, currency_code: 'NGN' }, { name: 'ADA OBI', email }, 'EMAIL']);
    const wallet = await nairaWallet(browser);
    assert.deepEqual([wallet.balance, wallet.available], [3_000_000, 1_000_000]);
    assert.equal((await browser.get('/v1/store/wallet/withdrawals/payouts')).json.data[0].status, 'paid');
  });

  test('live: a refused withdrawal comes back to the wallet and stays withdrawable; an approval wait is settled by the webhook', async () => {
    const { browser, id } = await shopper();
    verified.add(id);
    await walletEntry(id, 'airtime_sale', 5_000_000);
    const account = (await browser.post('/v1/store/wallet/withdrawals/accounts/tremendous')).json;
    await prisma.customerBankAccount.update({ where: { id: account.id }, data: { payoutsFrom: new Date(Date.now() - 1000) } });
    browser.pin('246802');

    state.refuse = 400;
    const refused = (await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 2_000_000, currency: 'NGN', account_id: account.id })).json;
    state.refuse = null;
    assert.deepEqual([refused.status, refused.failure_reason], ['failed', 'Tremendous refused the payout.']);
    assert.equal((await nairaWallet(browser)).available, 5_000_000);

    state.reply = 'PENDING APPROVAL';
    const waiting = (await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 2_000_000, currency: 'NGN', account_id: account.id })).json;
    assert.equal(waiting.status, 'processing');
    const stored = await prisma.customerPayout.findUniqueOrThrow({ where: { id: waiting.id } });
    state.orders[stored.reference].order.status = 'EXECUTED';
    const body = JSON.stringify({ event: 'REWARDS.DELIVERY.SUCCEEDED', uuid: 'evt-2', payload: { resource: { id: 'R1', type: 'rewards' }, meta: {} } });
    const signature = createHmac('sha256', 'whsec-private-key').update(body).digest('hex');
    const notice = await fetch(`${server.base}/v1/webhooks/tremendous`, { method: 'POST', headers: { 'content-type': 'application/json', 'tremendous-webhook-signature': `sha256=${signature}` }, body });
    assert.equal(notice.status, 200);
    assert.equal((await browser.get('/v1/store/wallet/withdrawals/payouts')).json.data.find(item => item.id === waiting.id).status, 'paid');
    assert.equal((await nairaWallet(browser)).balance, 3_000_000);
    state.reply = 'EXECUTED';
  });
});

describe('reward delivery, resending and cancelling', () => {
  const runPayments = () => fetch(`${server.base}/v1/cron/payments`, { headers: { authorization: 'Bearer cron-secret' } });

  test('a customer’s bounced email is tracked, resent by the customer, then cancelled by finance with the money returned once', async () => {
    const { browser, id } = await shopper();
    verified.add(id);
    await walletEntry(id, 'customer_top_up', 5_000_000);
    const account = (await browser.post('/v1/store/wallet/withdrawals/accounts/tremendous')).json;
    await prisma.customerBankAccount.update({ where: { id: account.id }, data: { payoutsFrom: new Date(Date.now() - 1000) } });
    browser.pin('246802');
    state.reply = 'EXECUTED';
    const paid = (await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 2_000_000, currency: 'NGN', account_id: account.id })).json;
    assert.deepEqual([paid.status, paid.delivery_status, paid.can_resend], ['paid', 'SCHEDULED', false], JSON.stringify(paid));
    const stored = await prisma.customerPayout.findUniqueOrThrow({ where: { id: paid.id } });
    assert.match(stored.rewardId, /^RWD/);

    // The email bounces; the payments job reads it (once its last read is 10 minutes old).
    state.rewards[stored.rewardId] = 'FAILED';
    await prisma.customerPayout.update({ where: { id: paid.id }, data: { deliveryCheckedAt: new Date(Date.now() - 11 * 60_000) } });
    assert.equal((await runPayments()).status, 200);
    let view = (await browser.get(`/v1/store/wallet/withdrawals/payouts/${paid.id}`)).json;
    assert.deepEqual([view.delivery_status, view.delivery_label, view.can_resend], ['FAILED', 'Email not delivered', true]);
    const told = await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.payout.delivery_failed' } });
    assert.ok(told, 'the customer is told');

    // The customer resends it; Tremendous sends it again.
    const resent = await browser.post(`/v1/store/wallet/withdrawals/payouts/${paid.id}/resend`);
    assert.deepEqual([resent.status, resent.json.delivery_status], [200, 'PENDING'], JSON.stringify(resent.json));
    assert.ok(state.resent.includes(stored.rewardId));
    assert.equal((await browser.post(`/v1/store/wallet/withdrawals/payouts/${paid.id}/resend`)).json.error.code, 'resend_unavailable');

    // It bounces again: finance sees it needing attention and cancels it after step-up.
    state.rewards[stored.rewardId] = 'FAILED';
    await prisma.customerPayout.update({ where: { id: paid.id }, data: { deliveryStatus: 'FAILED' } });
    const support = await adminClient(server, ['support']);
    const finance = await adminClient(server, ['finance']);
    const list = (await support.get('/v1/admin/tremendous/payouts?delivery=attention&holder=customer')).json;
    const row = list.data.find(item => item.id === paid.id);
    assert.deepEqual([row.kind, row.delivery_status, row.actions.cancel, row.holder.id], ['customer', 'FAILED', true, id], JSON.stringify(row));
    assert.equal((await support.post(`/v1/admin/tremendous/payouts/customer/${paid.id}/cancel`, { reason: 'Bounced twice' })).status, 403, 'support cannot cancel');
    const before = (await nairaWallet(browser)).balance;
    const cancelled = await finance.post(`/v1/admin/tremendous/payouts/customer/${paid.id}/cancel`, { reason: 'Bounced twice' });
    assert.deepEqual([cancelled.status, cancelled.json.status, cancelled.json.delivery_status], [200, 'failed', 'CANCELED'], JSON.stringify(cancelled.json));
    assert.ok(state.cancelled.includes(stored.rewardId));
    const wallet = await nairaWallet(browser);
    assert.equal(wallet.balance, before + 2_000_000, 'the money is back in the wallet');
    assert.equal(wallet.available, 5_000_000, 'and withdrawable again');
    assert.equal((await finance.post(`/v1/admin/tremendous/payouts/customer/${paid.id}/cancel`, { reason: 'again' })).json.error.code, 'cancel_unavailable');
    const detail = (await finance.get(`/v1/admin/tremendous/payouts/customer/${paid.id}`)).json;
    assert.ok(detail.entries.some(entry => entry.reference === `customer_wallet_payout_cancelled:${paid.id}`));
    assert.equal(detail.history[0].action, 'tremendous.reward_cancelled');
    view = (await browser.get(`/v1/store/wallet/withdrawals/payouts/${paid.id}`)).json;
    assert.deepEqual([view.status, view.delivery_status, view.can_resend], ['failed', 'CANCELED', false]);
  });

  test('a redeemed reward cannot be cancelled and nothing moves', async () => {
    const { browser, resellerId } = await earner({ mode: 'live' });
    const account = await readyAccount(browser);
    state.reply = 'EXECUTED';
    const payout = (await browser.post('/v1/payouts', { amount: 2_000_000, bank_account_id: account.id })).json;
    const stored = await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } });
    state.rewards[stored.rewardId] = 'FAILED';
    const finance = await adminClient(server, ['finance']);
    const checked = (await finance.post(`/v1/admin/tremendous/payouts/reseller/${payout.id}/check`, {})).json;
    assert.deepEqual([checked.delivery_status, checked.actions.resend], ['FAILED', true], JSON.stringify(checked));
    state.redeemed.add(stored.rewardId);
    const refused = await finance.post(`/v1/admin/tremendous/payouts/reseller/${payout.id}/cancel`, { reason: 'Bounced' });
    assert.equal(refused.json.error.code, 'reward_not_cancellable');
    assert.equal(await earnings(resellerId, 'live'), 3_000_000n);
    assert.equal((await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } })).cancelledAt, null, 'the claim is released');

    // Not redeemed after all: cancelled, earnings returned, and the reseller gets payout.failed.
    state.redeemed.delete(stored.rewardId);
    const cancelled = (await finance.post(`/v1/admin/tremendous/payouts/reseller/${payout.id}/cancel`, { reason: 'Bounced' })).json;
    assert.equal(cancelled.status, 'failed');
    assert.equal(await earnings(resellerId, 'live'), 5_000_000n);
  });

  test('the overview reads the live balance and counts by status, holder and day; the report is CSV', async () => {
    const admin = await adminClient(server, ['operations']);
    const overview = (await admin.get('/v1/admin/tremendous/overview?days=30')).json;
    assert.deepEqual(overview.account.balance, { available: 6000, pending: 125.5, currency: 'USD' });
    assert.equal(overview.account.configured, true);
    assert.ok(overview.totals.paid_count >= 2, JSON.stringify(overview.totals));
    const naira = overview.currencies.find(item => item.currency === 'NGN');
    assert.ok(naira.paid > 0 && naira.returned_count >= 2, JSON.stringify(naira));
    assert.deepEqual(overview.holders.map(item => item.kind), ['customer', 'reseller']);
    assert.equal(overview.daily.length, 30);
    assert.ok(overview.delivery.cancelled >= 2);

    const report = await fetch(`${server.base}/v1/admin/tremendous/report.csv`, { headers: { cookie: [...admin.jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    assert.equal(report.status, 200);
    assert.match(report.headers.get('content-disposition'), /tremendous-payouts-live-/);
    const text = await report.text();
    assert.match(text, /^created_at,completed_at,holder/);
    assert.match(text, /bc_cwp_/);
    assert.match(text, /CANCELED/);
  });

  test('customers hide finished rewards (never one on its way); sandbox simulates a bounce', async () => {
    // bitocard.com's store runs in the sandbox while the Customer checkout integration's Sandbox switch is on.
    const root = await adminClient(server, ['super_admin']);
    const setSandbox = async on => assert.equal((await root.put('/v1/admin/integrations/checkout', { values: { CHECKOUT_SANDBOX: on }, code: await adminCode(server, root) })).status, 200);
    await setSandbox(true);
    after(() => setSandbox(false));
    const { browser, id } = await shopper();
    assert.equal((await browser.get('/v1/store/wallet/withdrawals')).json.mode, 'test');
    const { LedgerService } = await import('../dist/ledger/ledger.service.js');
    const ledger = server.app.get(LedgerService);
    const entry = await ledger.post({ mode: 'test', type: 'customer_top_up', reference: `test:sb:${Math.random()}`, description: 'top-up', lines: [{ account: { kind: 'adjustments', currency: 'NGN' }, debit: 3_000_000n }, { account: { kind: 'customer_wallet', currency: 'NGN', customerId: id }, credit: 3_000_000n }] });
    await prisma.journalEntry.update({ where: { id: entry.id }, data: { createdAt: new Date(Date.now() - 30 * 86_400_000) } });
    const account = (await browser.post('/v1/store/wallet/withdrawals/accounts/tremendous')).json;
    browser.pin('246802');
    const payout = (await browser.post('/v1/store/wallet/withdrawals/payouts', { amount: 2_000_000, currency: 'NGN', account_id: account.id })).json;
    assert.equal(payout.status, 'processing');
    assert.equal((await browser.post(`/v1/store/wallet/withdrawals/payouts/${payout.id}/hide`, { hidden: true })).json.error.code, 'payout_in_progress');
    const bounced = (await browser.post(`/v1/store/wallet/withdrawals/payouts/${payout.id}/simulate`, { outcome: 'delivery_failed' })).json;
    assert.deepEqual([bounced.status, bounced.delivery_status, bounced.can_resend], ['paid', 'FAILED', true], JSON.stringify(bounced));
    assert.equal((await browser.post(`/v1/store/wallet/withdrawals/payouts/${payout.id}/resend`)).json.delivery_status, 'PENDING');
    const hidden = (await browser.post(`/v1/store/wallet/withdrawals/payouts/${payout.id}/hide`, { hidden: true })).json;
    assert.equal(hidden.hidden, true);
    const visible = (await browser.get('/v1/store/wallet/withdrawals/payouts')).json;
    assert.deepEqual([visible.data.length, visible.hidden_count], [0, 1]);
    assert.equal((await browser.get('/v1/store/wallet/withdrawals/payouts?hidden=true')).json.data[0].id, payout.id);
  });
});

describe('Tremendous helpers', () => {
  test('outcomes, product IDs and webhook signatures', async () => {
    const { tremendousOutcome, tremendousProducts, tremendousSignatureValid, maskEmail } = await import('../dist/payouts/tremendous.js');
    assert.deepEqual(['EXECUTED', 'FAILED', 'CANCELED', 'OPEN', 'PENDING APPROVAL', 'PENDING SETTLEMENT', undefined].map(tremendousOutcome), ['paid', 'failed', 'failed', 'pending', 'pending', 'pending', 'pending']);
    assert.deepEqual(tremendousProducts('ok8ahh2q, TBAJH7YLFVS5\nbad id; X'), ['OK8AHH2Q', 'TBAJH7YLFVS5']);
    const raw = Buffer.from('{"event":"ORDERS.APPROVED"}');
    const good = `sha256=${createHmac('sha256', 'key').update(raw).digest('hex')}`;
    assert.equal(tremendousSignatureValid('key', good, raw), true);
    assert.equal(tremendousSignatureValid('other', good, raw), false);
    assert.equal(tremendousSignatureValid('key', good.replace('sha256', 'sha1'), raw), false);
    assert.equal(tremendousSignatureValid(undefined, good, raw), false);
    assert.equal(maskEmail('ada@example.com'), 'a•••@example.com');
  });
});
