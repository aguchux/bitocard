// Spin and win: each market's wheel is 10 slots in its own currency, set by admins with what each customer can win in
// all; without them the market has no Spin and win. Each customer (one per person across every store) wins exactly that
// total, at most two spins a day, never told the total. Wins are drawn on the server and credited once to spin rewards
// in the market's currency (never withdrawn); parallel spins never pay twice; rewards are moved into the store wallet.
// Allowances and rewards from before wins went local (US dollars) carry on in the market's currency.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminClient, lastEmailCode, resellerClient, startApp } from './helpers.mjs';

let server;
let admin;
let prisma;

before(async () => {
  server = await startApp({ env: { CHECKOUT_SANDBOX: 'on', LOG_LEVEL: process.env.SPIN_LOG ?? 'silent' } });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  admin = await adminClient(server);
  for (const source of ['open_exchange_rates', 'flutterwave']) {
    await prisma.exchangeRate.create({ data: { currency: 'NGN', source, unitsPerUsd: 1500, fetchedAt: new Date(Date.now() + 3600_000) } });
  }
});

after(async () => {
  await server?.close();
});

const switches = async enabled => {
  for (const key of ['spin_rewards']) assert.equal((await admin.put(`/v1/admin/switches/${key}`, { enabled })).status, 200);
};
/** Nigeria's wheel in the tests: ₦10 to ₦100 a slot, ₦1,000 in all (kobo). */
const slots = [1000, 5000, 2000, 10000, 1000, 3000, 4000, 2000, 1000, 8000];
const total = 100_000;
const setWheel = async (wheel = { spin_slots: slots, spin_total_minor: total }) => {
  const res = await admin.patch('/v1/admin/countries/NG', wheel);
  assert.equal(res.status, 200, JSON.stringify(res.json));
};
const ledgerOk = async () => assert.equal((await admin.get('/v1/admin/ledger/check')).json.ok, true);

function storeServer(subdomain = null) {
  let token = null;
  const request = async (method, path, body, extraHeaders = {}) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(subdomain ? { 'bitocard-store': subdomain } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': '246802' } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `spin-${Date.now()}-${Math.random()}` } : {}),
        ...extraHeaders,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  return {
    get: (path, extraHeaders) => request('GET', path, undefined, extraHeaders),
    post: (path, body = {}, extraHeaders) => request('POST', path, body, extraHeaders),
  };
}

let counter = 0;
async function customer(subdomain = null, email = `spin${(counter += 1)}-${Date.now()}@example.com`) {
  const shopper = storeServer(subdomain);
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Ada Spinner', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email.toLowerCase()) })).status, 200);
  shopper.id = signup.json.customer.id;
  shopper.email = email;
  // Moving rewards into the wallet is a transaction: it needs the customer's transaction PIN.
  assert.equal((await shopper.post('/v1/store/account/transaction-pin/code')).status, 200);
  assert.equal((await shopper.post('/v1/store/account/transaction-pin', { code: await lastEmailCode(server.app, email.toLowerCase()), pin: '246802' })).status, 200);
  return shopper;
}

/** Lets the customer's spins so far count as yesterday's, so today's two are free again. */
const nextDay = shopper => prisma.spin.updateMany({ where: { customerId: shopper.id }, data: { createdAt: new Date(Date.now() - 26 * 3_600_000) } });

/** A signed-out visitor at `/v1/store/spins/public`: the API's opaque claim token is kept here, as the storefront keeps it in a cookie. */
function publicVisitor(subdomain = null) {
  let claimToken = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(subdomain ? { 'bitocard-store': subdomain } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(claimToken ? { 'bitocard-spin-claim': claimToken } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `public-spin-${Date.now()}-${Math.random()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.token) claimToken = json.token;
    return { status: res.status, json };
  };
  return {
    get status() { return request('GET', '/v1/store/spins/public?country=NG'); },
    spin: () => request('POST', '/v1/store/spins/public', { country: 'NG' }),
    get token() { return claimToken; },
    dropToken: () => { claimToken = null; },
    setToken: value => { claimToken = value; },
  };
}

describe('each spin', () => {
  test('a random slot of the whole wheel, only what still fits, adding up to exactly the total however many spins', async () => {
    const { spinWin } = await import('../dist/spins/spins.service.js');
    const seen = new Set();
    const counts = [];
    for (let run = 0; run < 300; run += 1) {
      let left = total;
      let spins = 0;
      for (let win = spinWin(left, slots); win; win = spinWin(left, slots)) {
        assert.equal(slots[win.segment], win.amount, 'it lands on a slot showing what it won');
        assert.ok(win.amount <= left, 'never more than is left');
        left -= win.amount;
        spins += 1;
        seen.add(win.segment);
      }
      assert.equal(left, 0, 'exactly the total');
      counts.push(spins);
    }
    assert.equal(seen.size, 10, 'every slot comes up');
    assert.ok(new Set(counts).size > 3, 'the number of spins is not fixed');
    // With plenty left every slot is equally likely; the last units only take what fits.
    assert.deepEqual([0, 6, 9].map(roll => spinWin(total, slots, () => roll).segment), [0, 6, 9]);
    assert.deepEqual(spinWin(2000, slots, max => max - 1), { amount: 1000, segment: 8 });
    assert.deepEqual(spinWin(2000, slots, () => 1), { amount: 2000, segment: 2 });
    assert.deepEqual(spinWin(1000, slots, () => 1), { amount: 1000, segment: 4 });
    assert.equal(spinWin(999, slots), null);
    assert.equal(spinWin(total, []), null);
  });
});

describe('spin and win', () => {
  before(async () => {
    await switches(true);
    await setWheel();
  });
  after(() => switches(null));

  test('admins set the wheel per market: 10 slots in its currency and the total, or the market has no Spin and win', async () => {
    const support = await adminClient(server, ['support']);
    assert.equal((await support.patch('/v1/admin/countries/NG', { spin_slots: slots })).status, 403, 'operations only');
    for (const bad of [slots.slice(0, 9), [...slots, 1000], [0, ...slots.slice(1)], [1.5, ...slots.slice(1)]]) {
      assert.equal((await admin.patch('/v1/admin/countries/NG', { spin_slots: bad })).status, 400, JSON.stringify(bad));
    }
    const small = await admin.patch('/v1/admin/countries/NG', { spin_total_minor: 999 });
    assert.deepEqual([small.status, small.json.error.param], [400, 'spin_total_minor'], 'at least the smallest slot');
    const saved = (await admin.get('/v1/admin/countries')).json.data.find(item => item.code === 'NG');
    assert.deepEqual([saved.spin_slots, saved.spin_total_minor], [slots, total]);
    assert.equal('spin_slots' in (await fetch(`${server.base}/v1/countries`).then(res => res.json())).data[0], false, 'not in the public market view');

    const shopper = await customer();
    try {
      // Cleared: closed in that market, whatever the switch says.
      await setWheel({ spin_slots: [] });
      let status = (await shopper.get('/v1/store/spins')).json;
      assert.deepEqual([status.enabled, status.reason, status.segments], [false, 'not_enabled', []]);
      assert.deepEqual([(await shopper.post('/v1/store/spins')).status], [409]);
      await setWheel({ spin_slots: slots, spin_total_minor: null });
      status = (await shopper.get('/v1/store/spins')).json;
      assert.deepEqual([status.enabled, status.reason], [false, 'not_enabled'], 'the total is needed too');
    } finally {
      await setWheel();
    }
    const open = (await shopper.get('/v1/store/spins')).json;
    assert.deepEqual([open.enabled, open.currency, open.segments.map(item => [item.amount, item.currency])], [true, 'NGN', slots.map(amount => [amount, 'NGN'])]);
  });

  test('off by default: the wheel says why and a spin is refused', async () => {
    assert.equal((await admin.put('/v1/admin/switches/spin_rewards', { enabled: null })).status, 200);
    try {
      const shopper = await customer();
      const status = await shopper.get('/v1/store/spins');
      assert.equal(status.status, 200, JSON.stringify(status.json));
      assert.deepEqual([status.json.enabled, status.json.reason, status.json.allowance, status.json.segments.length], [false, 'not_enabled', null, 10]);
      const spin = await shopper.post('/v1/store/spins');
      assert.deepEqual([spin.status, spin.json.error.code], [409, 'spins_not_enabled']);
    } finally {
      await switches(true);
    }
  });

  test('two spins a day, each credited at once to spin rewards in naira, until they add up to exactly the total; admins open them again', async () => {
    const shopper = await customer();
    const before = (await shopper.get('/v1/store/spins')).json;
    assert.deepEqual([before.enabled, before.reason, before.allowance], [true, null, null]);
    assert.deepEqual(before.segments.map(item => item.amount), slots, 'the wheel shows only what can be won');

    const first = await shopper.post('/v1/store/spins');
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.number, 1);
    for (const hidden of ['total_usd', 'spins_total', 'spins_left']) assert.equal(hidden in first.json.allowance, false, `${hidden} is not shown`);
    const segment = before.segments[first.json.segment];
    assert.deepEqual([segment.amount, first.json.currency], [first.json.amount, 'NGN'], 'it lands on a slot showing what it won');
    const rewards = (await shopper.get('/v1/store/spins')).json.rewards;
    assert.deepEqual([rewards.amount, rewards.currency], [first.json.amount, 'NGN'], 'credited to spin rewards at once');
    assert.deepEqual(rewards.exchange_currencies, ['NGN', 'USD']);
    assert.equal('asset' in first.json, false, 'no coin');
    assert.equal((await shopper.get('/v1/store/wallet?currency=NGN')).json.balance, 0, 'not in the wallet until moved');

    assert.equal((await shopper.post('/v1/store/spins')).status, 200);
    const limited = await shopper.post('/v1/store/spins');
    assert.deepEqual([limited.status, limited.json.error.code], [409, 'spin_limit_today']);
    const today = (await shopper.get('/v1/store/spins')).json.allowance;
    assert.deepEqual([today.spins_used, today.today_left, today.daily_limit], [2, 0, 2]);
    assert.ok(today.next_spin_at, 'tells them when they can spin again');

    let count = 2;
    for (let finished = false; !finished; ) {
      await nextDay(shopper);
      for (let spin = 0; spin < 2 && !finished; spin += 1) {
        const res = await shopper.post('/v1/store/spins');
        assert.equal(res.status, 200, JSON.stringify(res.json));
        count += 1;
        finished = res.json.allowance.finished;
      }
      assert.ok(count <= 100, 'never more than 100 spins');
    }
    const finished = (await shopper.get('/v1/store/spins')).json;
    assert.deepEqual([finished.enabled, finished.allowance.finished, finished.allowance.won, finished.allowance.currency], [false, true, total, 'NGN']);
    assert.deepEqual(finished.recent.map(item => item.number), Array.from({ length: count }, (_, i) => count - i), 'every win, newest first');
    await nextDay(shopper);
    const more = await shopper.post('/v1/store/spins');
    assert.deepEqual([more.status, more.json.error.code], [409, 'spins_finished']);

    // Exactly the total in all, in kobo.
    const spins = await prisma.spin.findMany({ where: { customerId: shopper.id } });
    assert.equal(spins.length, count);
    assert.equal(spins.reduce((sum, item) => sum + Number(item.amount), 0), total);
    assert.ok(spins.every(item => item.asset === 'NGN' && slots.includes(Number(item.amount)) && item.priceUsd === null));
    assert.equal((await shopper.get('/v1/store/spins')).json.rewards.amount, total);
    const credited = await prisma.journalEntry.count({ where: { reference: { startsWith: 'spin_win:' }, postings: { some: { account: { customerId: shopper.id } } } } });
    assert.equal(credited, count, 'one ledger entry per spin');
    await ledgerOk();

    // An admin opens their spins again: they can win the market's total again, within the daily limit.
    const allowance = await prisma.spinAllowance.findFirstOrThrow({ where: { customerId: shopper.id } });
    const support = await adminClient(server, ['support']);
    const listed = await support.get(`/v1/admin/spins/allowances?mode=${allowance.mode}&finished=true&customer_id=${shopper.id}`);
    assert.equal(listed.status, 200, JSON.stringify(listed.json));
    assert.deepEqual(listed.json.data.map(item => [item.id, item.finished, item.won, item.goal, item.currency]), [[allowance.id, true, total, total, 'NGN']]);
    assert.ok(listed.json.finished >= 1);
    assert.equal((await support.post(`/v1/admin/spins/allowances/${allowance.id}/reset`, { reason: 'Promotion extended' })).status, 403, 'operations only');
    const reset = await admin.post(`/v1/admin/spins/allowances/${allowance.id}/reset`, { reason: 'Promotion extended' });
    assert.equal(reset.status, 200, JSON.stringify(reset.json));
    assert.deepEqual([reset.json.finished, reset.json.goal], [false, 2 * total]);
    const again = await admin.post(`/v1/admin/spins/allowances/${allowance.id}/reset`, { reason: 'Twice' });
    assert.deepEqual([again.status, again.json.error.code], [409, 'spins_not_finished']);
    const reopened = (await shopper.get('/v1/store/spins')).json;
    assert.deepEqual([reopened.enabled, reopened.allowance.finished], [true, false]);
    assert.equal((await shopper.post('/v1/store/spins')).status, 200);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'spins.reset', targetId: allowance.id } }));

    // Everyone who has won their total at once, each by their market's total.
    const second = await customer();
    await prisma.spinAllowance.create({ data: { customerId: second.id, mode: allowance.mode, emailKey: second.email.toLowerCase(), schedule: [], currency: 'NGN', country: 'NG', totalCents: total, wonCents: total, spinsUsed: 30 } });
    const all = await admin.post('/v1/admin/spins/reset-finished', { mode: allowance.mode, reason: 'New month' });
    assert.equal(all.status, 200, JSON.stringify(all.json));
    assert.ok(all.json.reset >= 1);
    assert.equal((await prisma.spinAllowance.findFirstOrThrow({ where: { customerId: second.id } })).totalCents, 2 * total);
    assert.equal((await prisma.spinAllowance.findUniqueOrThrow({ where: { id: allowance.id } })).totalCents, 2 * total, 'one still spinning is left as it is');
  });

  test('admins set the spins per day per market on Settings > Markets', async () => {
    const ops = await adminClient(server, ['support']);
    assert.equal((await ops.patch('/v1/admin/countries/NG', { spin_daily_limit: 3 })).status, 403, 'operations only');
    for (const bad of [0, 11, 2.5]) assert.equal((await admin.patch('/v1/admin/countries/NG', { spin_daily_limit: bad })).status, 400);
    const saved = await admin.patch('/v1/admin/countries/NG', { spin_daily_limit: 3 });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.spin_daily_limit, 3);
    assert.equal('spin_daily_limit' in (await fetch(`${server.base}/v1/countries`).then(res => res.json())).data[0], false, 'not in the public market view');
    try {
      const shopper = await customer();
      assert.equal((await shopper.get('/v1/store/spins')).json.daily_limit, 3);
      for (let spin = 0; spin < 3; spin += 1) assert.equal((await shopper.post('/v1/store/spins')).status, 200);
      const limited = await shopper.post('/v1/store/spins');
      assert.deepEqual([limited.status, limited.json.error.code], [409, 'spin_limit_today']);
      assert.deepEqual([(await shopper.get('/v1/store/spins')).json.allowance.today_left, (await shopper.get('/v1/store/spins')).json.allowance.daily_limit], [0, 3]);
      // Lowered below what was spun today: nothing more today, never a negative count.
      assert.equal((await admin.patch('/v1/admin/countries/NG', { spin_daily_limit: 1 })).status, 200);
      assert.equal((await shopper.get('/v1/store/spins')).json.allowance.today_left, 0);
    } finally {
      assert.equal((await admin.patch('/v1/admin/countries/NG', { spin_daily_limit: 2 })).status, 200);
    }
  });

  test('spins sent at once are paid once each, never twice', async () => {
    const shopper = await customer();
    const results = await Promise.all(Array.from({ length: 6 }, () => shopper.post('/v1/store/spins')));
    const won = results.filter(res => res.status === 200);
    assert.ok(won.length >= 1 && won.length <= 2);
    assert.ok(results.every(res => res.status === 200 || ['spin_in_progress', 'spin_limit_today'].includes(res.json.error?.code)), JSON.stringify(results.map(res => res.json.error?.code)));
    const spins = await prisma.spin.findMany({ where: { customerId: shopper.id } });
    assert.equal(spins.length, won.length);
    assert.equal(new Set(spins.map(item => item.number)).size, spins.length);
    const allowance = await prisma.spinAllowance.findFirstOrThrow({ where: { customerId: shopper.id } });
    assert.deepEqual([allowance.spinsUsed, allowance.wonCents], [spins.length, spins.reduce((sum, item) => sum + item.cents, 0)]);
    await ledgerOk();
  });

  test('one per person: the same email at another store has had it', async () => {
    const email = `same${Date.now()}@example.com`;
    const first = await customer(null, email);
    assert.equal((await first.post('/v1/store/spins')).status, 200);

    const reseller = await resellerClient(server);
    await reseller.browser.post('/v1/auth/email/verify', { code: await lastEmailCode(server.app, reseller.email) });
    await prisma.reseller.update({ where: { id: reseller.resellerId }, data: { status: 'active' } });
    const store = await reseller.browser.post('/v1/stores', { name: 'Ada Spins', subdomain: `spin${Date.now().toString(36)}` });
    assert.equal((await reseller.browser.post(`/v1/stores/${store.json.id}/publish`)).status, 200);
    const again = await customer(store.json.subdomain, email.toUpperCase());
    const status = (await again.get('/v1/store/spins')).json;
    assert.deepEqual([status.enabled, status.reason], [false, 'claimed_elsewhere']);
    const spin = await again.post('/v1/store/spins');
    assert.deepEqual([spin.status, spin.json.error.code], [409, 'claimed_elsewhere']);
  });

  test('no crypto is needed: crypto switched off and a crypto freeze change nothing', async () => {
    const shopper = await customer();
    await prisma.featureSwitch.create({ data: { key: 'crypto_wallets', enabled: false } });
    try {
      await prisma.customer.update({ where: { id: shopper.id }, data: { cryptoFrozenAt: new Date() } });
      const status = (await shopper.get('/v1/store/spins')).json;
      assert.deepEqual([status.enabled, status.reason], [true, null]);
      assert.equal((await shopper.post('/v1/store/spins')).status, 200);
    } finally {
      await prisma.featureSwitch.deleteMany({ where: { key: 'crypto_wallets', countryCode: null, resellerId: null } });
    }
  });

  test('an allowance from before wins went local carries on in naira, keeping its progress', async () => {
    const shopper = await customer();
    const legacy = await prisma.spinAllowance.create({ data: { customerId: shopper.id, mode: 'test', emailKey: shopper.email.toLowerCase(), schedule: [], totalCents: 100, wonCents: 40, spinsUsed: 12 } });
    const status = (await shopper.get('/v1/store/spins')).json;
    assert.deepEqual([status.enabled, status.allowance.won, status.allowance.currency, status.allowance.spins_used], [true, 40_000, 'NGN', 12]);
    const moved = await prisma.spinAllowance.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.deepEqual([moved.currency, moved.country, moved.totalCents, moved.wonCents], ['NGN', 'NG', total, 40_000]);
    const spin = await shopper.post('/v1/store/spins');
    assert.deepEqual([spin.status, spin.json.number, spin.json.currency], [200, 13, 'NGN']);

    // A finished one stays finished.
    const done = await customer();
    await prisma.spinAllowance.create({ data: { customerId: done.id, mode: 'test', emailKey: done.email.toLowerCase(), schedule: [], totalCents: 100, wonCents: 100, spinsUsed: 30 } });
    const finished = (await done.get('/v1/store/spins')).json;
    assert.deepEqual([finished.enabled, finished.allowance.finished, finished.allowance.won], [false, true, total]);
  });

  test('rewards are moved into the store wallet once, older US dollar rewards with them', async () => {
    const shopper = await customer();
    assert.equal((await shopper.post('/v1/store/spins/exchange', { preview: true })).json.error.code, 'nothing_to_exchange');
    for (let spin = 0; spin < 2; spin += 1) assert.equal((await shopper.post('/v1/store/spins')).status, 200);
    const won = (await prisma.spin.findMany({ where: { customerId: shopper.id } })).reduce((sum, item) => sum + Number(item.amount), 0);
    const rewards = (await shopper.get('/v1/store/spins')).json.rewards;
    assert.deepEqual([rewards.amount, rewards.currency, rewards.balances], [won, 'NGN', [{ currency: 'NGN', amount: won }]], 'exactly what was won');

    assert.equal((await shopper.post('/v1/store/spins/exchange', { currency: 'GHS' })).json.error.code, 'currency_unsupported');
    const preview = await shopper.post('/v1/store/spins/exchange', { currency: 'NGN', preview: true });
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    assert.deepEqual([preview.json.object, preview.json.amount, preview.json.rate], ['spin_exchange_preview', won, '1'], 'naira to naira as they are');
    assert.equal((await shopper.post('/v1/store/spins/exchange', { currency: 'NGN', expected_amount: won + 1 })).json.error.code, 'rate_changed');

    const results = await Promise.all([1, 2].map(() => shopper.post('/v1/store/spins/exchange', { currency: 'NGN', expected_amount: won })));
    const done = results.filter(res => res.status === 200);
    assert.equal(done.length, 1, JSON.stringify(results.map(res => res.json)));
    assert.ok(results.every(res => res.status === 200 || res.json.error.code === 'nothing_to_exchange'));
    assert.deepEqual([done[0].json.object, done[0].json.currency, done[0].json.amount], ['spin_exchange', 'NGN', won]);

    const wallet = (await shopper.get('/v1/store/wallet?currency=NGN')).json;
    assert.equal(wallet.balance, won, 'credited to the store wallet');
    const activity = (await shopper.get('/v1/store/wallet/transactions')).json.data;
    assert.deepEqual([activity[0].type, activity[0].amount], ['spin_exchange', won]);
    assert.deepEqual((await shopper.get('/v1/store/spins')).json.rewards.balances, [], 'nothing left in rewards');
    assert.equal((await shopper.post('/v1/store/spins/exchange', {})).json.error.code, 'nothing_to_exchange');

    // Rewards won in US dollars before go with the naira ones, converted at the wallet rate.
    await nextDay(shopper);
    for (let spin = 0; spin < 2; spin += 1) await shopper.post('/v1/store/spins');
    const { LedgerService } = await import('../dist/ledger/ledger.service.js');
    await server.app.get(LedgerService).post({
      mode: 'test', type: 'spin_win', reference: `spin_win:legacy-${shopper.id}`, description: 'Older reward',
      lines: [{ account: { kind: 'promotions', currency: 'USD' }, debit: 25n }, { account: { kind: 'spin_rewards', currency: 'USD', customerId: shopper.id }, credit: 25n }],
    });
    const mixed = (await shopper.get('/v1/store/spins')).json.rewards;
    assert.deepEqual(mixed.balances.map(item => item.currency), ['NGN', 'USD']);
    const naira = mixed.balances.find(item => item.currency === 'NGN').amount;
    const both = await shopper.post('/v1/store/spins/exchange', { currency: 'NGN', preview: true });
    assert.equal(both.json.rate, 'mixed');
    assert.ok(both.json.amount > naira, 'the dollars add to the naira');
    const moved = await shopper.post('/v1/store/spins/exchange', { currency: 'NGN', expected_amount: both.json.amount });
    assert.equal(moved.status, 200, JSON.stringify(moved.json));
    assert.equal((await shopper.get('/v1/store/wallet?currency=NGN')).json.balance, won + both.json.amount);

    // Rewards already won are never trapped: exchanging needs no switch.
    await nextDay(shopper);
    for (let spin = 0; spin < 2; spin += 1) await shopper.post('/v1/store/spins');
    await switches(null);
    try {
      assert.equal((await shopper.post('/v1/store/spins/exchange', { currency: 'USD' })).status, 200);
    } finally {
      await switches(true);
    }
    await ledgerOk();
  });

  test('admins see every spin and what it won in all', async () => {
    const list = await admin.get('/v1/admin/spins?mode=test');
    assert.equal(list.status, 200, JSON.stringify(list.json));
    assert.ok(list.json.data.length > 0 && list.json.customers >= 3);
    assert.ok(list.json.data.every(item => item.customer.email && item.mode === 'test' && item.amount > 0 && item.currency));
    assert.ok(list.json.totals.won.find(item => item.currency === 'NGN').amount >= total, 'at least the finished customer’s total');
    assert.ok(list.json.exchanged.some(item => item.currency === 'NGN' && item.exchanges === 2 && item.amount > 0), JSON.stringify(list.json.exchanged));
    const support = await adminClient(server, ['support']);
    assert.equal((await support.get('/v1/admin/spins')).status, 200);
  });
});

// Customer Catcher: BitoCard's public /spin page for signed-out visitors. The server fixes and stores the whole
// schedule behind an opaque claim token before the first visitor spin; the browser only ever holds that token. A
// visitor uses the first `public_spin_limit` entries, then must sign up to continue; on first sign-in the saved win
// is offered once into the local or USD wallet, or invalidated with a reason if the account cannot take it.
describe('customer catcher: public spins', () => {
  before(async () => {
    await switches(true);
    await setWheel();
  });
  after(async () => {
    await switches(null);
    await admin.patch('/v1/admin/countries/NG', { public_spins_enabled: false, public_spin_limit: 6 });
  });

  test('off by default: the public wheel refuses status and spins', async () => {
    const visitor = publicVisitor();
    const status = await visitor.status;
    assert.deepEqual([status.status, status.json.error.code], [409, 'public_spins_not_enabled']);
    const spin = await visitor.spin();
    assert.deepEqual([spin.status, spin.json.error.code], [409, 'public_spins_not_enabled']);
  });

  test('without a country and not on a country subdomain, the root store asks for one', async () => {
    assert.equal((await admin.patch('/v1/admin/countries/NG', { public_spins_enabled: true })).status, 200);
    const res = await fetch(`${server.base}/v1/store/spins/public`);
    const json = await res.json();
    assert.deepEqual([res.status, json.error.code], [409, 'country_required']);
  });

  test('six free spins, no account created until sign-up; a seventh prompts sign-up', async () => {
    const visitor = publicVisitor();
    const first = await visitor.status;
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.deepEqual([first.json.object, first.json.enabled, first.json.daily_limit, first.json.allowance.spins_used], ['public_spin_rewards', true, 6, 0]);
    assert.deepEqual([first.json.currency, first.json.segments.map(item => item.amount)], ['NGN', slots], 'the market’s wheel');

    let wonCents = 0;
    for (let spin = 1; spin <= 6; spin += 1) {
      const res = await visitor.spin();
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.spin.number, spin);
      wonCents += res.json.spin.amount;
      assert.deepEqual([res.json.status.allowance.spins_used, res.json.status.allowance.today_left], [spin, 6 - spin]);
    }
    assert.ok(visitor.token, 'the opaque claim token is kept, never the prize values');
    assert.ok(!/\$|cents|amount/i.test(visitor.token), 'the token carries no readable amount');

    const finished = await visitor.status;
    assert.deepEqual([finished.json.enabled, finished.json.allowance.finished], [false, true]);

    const seventh = await visitor.spin();
    assert.deepEqual([seventh.status, seventh.json.error.code], [409, 'public_spins_finished']);

    const claim = await prisma.publicSpinClaim.findUniqueOrThrow({ where: { tokenHash: createHash('sha256').update(visitor.token).digest('hex') } });
    assert.equal(claim.spinsUsed, 6);
    assert.deepEqual([claim.wonCents, claim.currency], [wonCents, 'NGN']);
    assert.deepEqual(claim.schedule, [], 'wins are drawn spin by spin, never fixed up front');
    assert.equal(claim.customerId, null, 'no account exists yet');
  });

  test('on first sign-in, the saved win is offered once and credited to the chosen wallet', async () => {
    const visitor = publicVisitor();
    for (let spin = 0; spin < 2; spin += 1) assert.equal((await visitor.spin()).status, 200);
    const token = visitor.token;

    const shopper = await customer();
    const before = await shopper.get('/v1/store/spins/public-claim', { 'bitocard-spin-claim': token });
    assert.equal(before.status, 200, JSON.stringify(before.json));
    assert.deepEqual([before.json.object, before.json.status, before.json.spins], ['public_spin_claim', 'active', 2]);
    assert.ok(before.json.currencies.some(item => item.currency === 'USD'));
    assert.ok(before.json.currencies.some(item => item.currency === 'NGN'));

    const wrongCurrency = await shopper.post('/v1/store/spins/public-claim', { currency: 'GHS' }, { 'bitocard-spin-claim': token });
    assert.equal(wrongCurrency.status, 400);

    const dollars = before.json.currencies.find(item => item.currency === 'USD');
    const claimed = await shopper.post('/v1/store/spins/public-claim', { currency: 'USD' }, { 'bitocard-spin-claim': token });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.deepEqual([claimed.json.status, claimed.json.currency, claimed.json.amount], ['claimed', 'USD', dollars.amount]);

    const wallet = await shopper.get('/v1/store/wallet?currency=USD');
    assert.equal(wallet.json.balance, dollars.amount, 'credited to the customer wallet, exactly as an authenticated exchange would be');

    // Once only: asking again finds it already claimed, and what the visitor won counts towards the account's $1.
    const again = await shopper.get('/v1/store/spins/public-claim', { 'bitocard-spin-claim': token });
    assert.equal(again.json.status, 'claimed');
    const claimedAgain = await shopper.post('/v1/store/spins/public-claim', { currency: 'USD' }, { 'bitocard-spin-claim': token });
    assert.deepEqual([claimedAgain.status, claimedAgain.json.error.code], [409, 'claim_invalid']);

    const allowance = await prisma.spinAllowance.findFirstOrThrow({ where: { customerId: shopper.id } });
    assert.equal(allowance.spinsUsed, 2, 'carries over the visitor’s two spins already used');
    assert.deepEqual([allowance.wonCents, allowance.currency, allowance.totalCents], [before.json.amount, 'NGN', total], 'and what they won towards the total');
    await ledgerOk();
  });

  test('invalidated with a notice if the account already used today’s registered spins', async () => {
    const shopper = await customer();
    for (let spin = 0; spin < 2; spin += 1) assert.equal((await shopper.post('/v1/store/spins')).status, 200);

    const visitor = publicVisitor();
    assert.equal((await visitor.spin()).status, 200);
    const token = visitor.token;

    const status = await shopper.get('/v1/store/spins/public-claim', { 'bitocard-spin-claim': token });
    assert.equal(status.status, 200, JSON.stringify(status.json));
    assert.deepEqual([status.json.status, status.json.reason], ['invalidated', 'daily_limit']);
    assert.ok(/already used/.test(status.json.message));

    const claim = await prisma.publicSpinClaim.findFirstOrThrow({ where: { customerId: null }, orderBy: { createdAt: 'desc' } });
    assert.equal(claim.status, 'invalidated');
    assert.equal(claim.invalidatedReason, 'daily_limit');

    const claimAttempt = await shopper.post('/v1/store/spins/public-claim', { currency: 'USD' }, { 'bitocard-spin-claim': token });
    assert.deepEqual([claimAttempt.status, claimAttempt.json.error.code], [409, 'claim_invalid']);
  });

  test('invalidated if the account already started Spin and win before claiming', async () => {
    const visitor = publicVisitor();
    assert.equal((await visitor.spin()).status, 200);
    const token = visitor.token;

    const shopper = await customer();
    assert.equal((await shopper.post('/v1/store/spins')).status, 200, 'started their own allowance first');

    const status = await shopper.get('/v1/store/spins/public-claim', { 'bitocard-spin-claim': token });
    assert.deepEqual([status.json.status, status.json.reason], ['invalidated', 'already_started']);
  });

  test('one per person: a second visitor claim cannot be added once this email has claimed one; a stale or unknown token is just null', async () => {
    const email = `catcher${Date.now()}@example.com`;

    const firstVisit = publicVisitor();
    assert.equal((await firstVisit.spin()).status, 200);
    const firstToken = firstVisit.token;
    const shopper = await customer(null, email);
    // Naira: a ₦10 win is under a US cent, so the dollar wallet is not always offered.
    const claimed = await shopper.post('/v1/store/spins/public-claim', { currency: 'NGN' }, { 'bitocard-spin-claim': firstToken });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));

    // The same claim token, asked again (by anyone signed in): already claimed, reported plainly, never re-credited.
    const again = await shopper.get('/v1/store/spins/public-claim', { 'bitocard-spin-claim': firstToken });
    assert.equal(again.json.status, 'claimed');
    const reclaim = await shopper.post('/v1/store/spins/public-claim', { currency: 'NGN' }, { 'bitocard-spin-claim': firstToken });
    assert.deepEqual([reclaim.status, reclaim.json.error.code], [409, 'claim_invalid']);

    // A second, distinct visitor claim, signed in under the same email: refused, because this account already claimed once.
    const secondVisit = publicVisitor();
    assert.equal((await secondVisit.spin()).status, 200);
    const secondToken = secondVisit.token;
    const again2 = await shopper.get('/v1/store/spins/public-claim', { 'bitocard-spin-claim': secondToken });
    assert.deepEqual([again2.json.status, again2.json.reason], ['invalidated', 'already_claimed']);
    const secondClaimAttempt = await shopper.post('/v1/store/spins/public-claim', { currency: 'NGN' }, { 'bitocard-spin-claim': secondToken });
    assert.deepEqual([secondClaimAttempt.status, secondClaimAttempt.json.error.code], [409, 'claim_invalid']);

    const noToken = await shopper.get('/v1/store/spins/public-claim');
    assert.equal(noToken.json, null);

    const unknown = await shopper.get('/v1/store/spins/public-claim', { 'bitocard-spin-claim': 'not-a-real-token' });
    assert.equal(unknown.json, null);
  });

  test('no public wheel where the market has no slots', async () => {
    assert.equal((await admin.patch('/v1/admin/countries/NG', { public_spins_enabled: true })).status, 200);
    try {
      await setWheel({ spin_slots: [] });
      const status = await publicVisitor().status;
      assert.deepEqual([status.status, status.json.error.code], [409, 'spins_not_enabled']);
    } finally {
      await setWheel();
    }
  });

  test('admins set the visitor allowance and public availability per market', async () => {
    const ops = await adminClient(server, ['support']);
    assert.equal((await ops.patch('/v1/admin/countries/NG', { public_spin_limit: 3 })).status, 403, 'operations only');
    for (const bad of [0, 11, 2.5]) assert.equal((await admin.patch('/v1/admin/countries/NG', { public_spin_limit: bad })).status, 400);
    const saved = await admin.patch('/v1/admin/countries/NG', { public_spin_limit: 3 });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual([saved.json.public_spin_limit, saved.json.public_spins_enabled], [3, true]);
    assert.equal('public_spin_limit' in (await fetch(`${server.base}/v1/countries`).then(res => res.json())).data[0], false, 'not in the public market view');

    const visitor = publicVisitor();
    for (let spin = 0; spin < 3; spin += 1) assert.equal((await visitor.spin()).status, 200);
    const limited = await visitor.spin();
    assert.deepEqual([limited.status, limited.json.error.code], [409, 'public_spins_finished']);

    assert.equal((await admin.patch('/v1/admin/countries/NG', { public_spins_enabled: false })).status, 200);
    const off = await visitor.status;
    assert.deepEqual([off.status, off.json.error.code], [409, 'public_spins_not_enabled']);
  });
});
