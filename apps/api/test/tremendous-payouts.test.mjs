// Resellers' withdrawals paid as a Tremendous reward: emailed to the owner's own confirmed address, with the bank payout
// rules (verified, 24-hour wait, minimum), our reference as the order's external_id (so a repeat or an unclear answer
// never pays twice), outcomes applied once, and Tremendous's signed webhook only prompting a check.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fakeService, resellerClient, startApp } from './helpers.mjs';

let server;
let tremendous;
let prisma;
let wallets;

const state = { orders: {}, reply: 'EXECUTED', refuse: null, timeout: false };

before(async () => {
  tremendous = await fakeService(({ method, url, headers, body }) => {
    if (headers.authorization !== 'Bearer tremendous-key') return { status: 401, body: { errors: { message: 'Unauthorized', payload: {} } } };
    const path = url.replace(/^\/api\/v2/, '');
    if (method === 'GET' && path === '/funding_sources') {
      return { body: { funding_sources: [{ method: 'balance', id: 'GCTHLCMFVYMD', usage_permissions: ['api_orders'], status: 'active', meta: { available_cents: 600000, pending_cents: 0 } }] } };
    }
    if (method === 'POST' && path === '/orders') {
      if (state.refuse) return { status: state.refuse, body: { errors: { message: 'Order failed: validation failure', payload: { reward: { value: 'too large' } } } } };
      const existing = state.orders[body.external_id];
      if (existing) return { status: 201, body: { order: existing.order } };
      const order = { id: `ORD${Object.keys(state.orders).length + 1}`.padEnd(12, 'X'), external_id: body.external_id, status: state.reply, created_at: new Date().toISOString(), payment: { subtotal: body.reward.value.denomination, total: body.reward.value.denomination, fees: 0, currency_code: body.reward.value.currency_code } };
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
