// Virtual cards (docs/BITOCARD_VIRTUAL_CARDS_PLAN.md). Phase 1: the sandbox issuer, the card ledger accounts, choosing
// an issuer, Bitnob's signed client and Test connection, and issuers' notifications (verified, stored sealed once,
// dispatched to their handler, kept when nothing handles them yet). Phase 2: store customers enrolling and their cards'
// lives (made, frozen, unfrozen, details shown, closed, archived), card programmes and the cards job's read-backs.
// Phase 3: the creation fee, loads (withdrawable money only, with FX and the funding fee) and unloads, spending posted
// to the ledger, a closed card's balance returned, the daily reconciliation and the float.
// Phase 5: admin Orders > Virtual cards. Phase 6: new holders’ limits, loads a day, blocked merchant categories, the
// decline guard, suspended and fraud accounts’ cards, Helen’s card signals, and holders’ disputes of card payments.
// Phase 7a: cards on resellers' stores, with the reseller's markup on fees paid into their earnings, and SHQ's Cards.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminClient, client, fakeService, lastEmailCode, resellerClient, startApp } from './helpers.mjs';

let server;
let bitnob;
let prisma;
let ledger;
let issuers;
let webhooks;
let money;
let withdrawals;

const bitnobState = { environment: 'production', balance: '1234560000', refuse: false };

before(async () => {
  bitnob = await fakeService(({ method, url, headers, raw }) => {
    const expected = createHmac('sha256', 'bitnob-secret')
      .update(`${headers['x-auth-client']}:${headers['x-auth-timestamp']}:${headers['x-auth-nonce']}:${raw.toString('utf8')}`)
      .digest('hex');
    if (bitnobState.refuse || headers['x-auth-client'] !== 'bitnob-client' || headers['x-auth-signature'] !== expected) {
      return { status: 401, body: { status: 'error', code: 'UNAUTHORIZED', message: 'Invalid HMAC signature' } };
    }
    if (method === 'GET' && url === '/api/whoami') return { body: { status: 'success', data: { environment: bitnobState.environment, company_name: 'De-Golojan Technologies Ltd' } } };
    if (method === 'GET' && url === '/api/balances') return { body: { status: 'success', data: [{ currency: 'USD', available_balance: bitnobState.balance }] } };
    return { status: 404, body: { status: 'error', code: 'NOT_FOUND', message: 'Not found' } };
  });
  server = await startApp({
    env: {
      CRON_SECRET: 'cron-secret',
      // bitocard.com's own store in its sandbox, so its customers' cards come from BitoCard's sandbox issuer.
      CHECKOUT_SANDBOX: 'on',
      BITNOB_CLIENT_ID: 'bitnob-client',
      BITNOB_CLIENT_SECRET: 'bitnob-secret',
      BITNOB_WEBHOOK_SECRET: 'bitnob-webhook-secret',
      BITNOB_API_URL: bitnob.url,
    },
  });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  ledger = server.app.get((await import('../dist/ledger/ledger.service.js')).LedgerService);
  issuers = server.app.get((await import('../dist/cards/card-issuers.js')).CardIssuers);
  webhooks = server.app.get((await import('../dist/cards/card-webhooks.js')).CardWebhooksService);
  money = server.app.get((await import('../dist/cards/card-money.js')).CardMoneyService);
  withdrawals = server.app.get((await import('../dist/payouts/wallet-payouts.js')).CustomerWalletPayoutsService);
  const fresh = new Date(Date.now() + 3600_000);
  for (const source of ['open_exchange_rates', 'flutterwave']) {
    await prisma.exchangeRate.upsert({ where: { currency_source: { currency: 'NGN', source } }, create: { currency: 'NGN', source, unitsPerUsd: 1500, fetchedAt: fresh }, update: { unitsPerUsd: 1500, fetchedAt: fresh } });
  }
});

after(async () => {
  await server?.close();
  await bitnob?.close();
});

/** A sandbox card on a new reseller's cardholder, as later phases will make them. */
async function sandboxCard() {
  const { resellerId } = await resellerClient(server, { country: 'NG' });
  const cardholder = await prisma.cardholder.create({
    data: { ownerKind: 'reseller_customer', resellerId, customerReference: `cust-${Date.now()}`, issuer: 'sandbox', mode: 'test', status: 'approved', reference: `bc_vch_${Date.now()}${Math.random().toString(16).slice(2)}`, consentedAt: new Date() },
  });
  const reference = `bc_vc_${Date.now()}${Math.random().toString(16).slice(2)}`;
  const issued = await issuers.forNew('test').issuer.createCard({ cardholderId: 'sbx', reference, nameOnCard: 'ADA OKAFOR', amountMinor: null });
  const card = await prisma.card.create({
    data: { cardholderId: cardholder.id, resellerId, mode: 'test', issuer: 'sandbox', issuerCardId: issued.id, reference, status: 'active', brand: issued.brand, last4: issued.last4, expMonth: issued.expMonth, expYear: issued.expYear },
  });
  return { card, issued, resellerId };
}

const sign = body => createHmac('sha512', 'bitnob-webhook-secret').update(body).digest('hex');
const notify = (body, signature = sign(body)) =>
  fetch(`${server.base}/v1/webhooks/cards/bitnob`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bitnob-signature': signature }, body });
const runCards = () => fetch(`${server.base}/v1/cron/cards`, { headers: { authorization: 'Bearer cron-secret' } }).then(response => response.json());

describe('the sandbox issuer', () => {
  test('enrols by last name, makes the same card for the same reference, and decides loads by their cents', async () => {
    const { issuer } = issuers.forNew('test');
    assert.equal(issuer.code, 'sandbox');
    const person = { reference: 'bc_vch_1', firstName: 'Ada', lastName: 'Okafor', email: 'ada@example.com', phone: null, dateOfBirth: '1990-01-01', country: 'NG', address: null, idType: 'bvn', idNumber: '22222222222' };
    assert.equal((await issuer.enrol(person)).status, 'approved');
    assert.equal((await issuer.enrol({ ...person, lastName: 'Reject' })).status, 'rejected');
    assert.equal((await issuer.enrol({ ...person, lastName: 'Pending' })).status, 'pending');

    const card = await issuer.createCard({ cardholderId: 'sbx', reference: 'bc_vc_same', nameOnCard: 'ADA OKAFOR', amountMinor: 500n });
    assert.equal(card.status, 'active');
    assert.match(card.last4, /^\d{4}$/);
    assert.deepEqual(await issuer.findCardByReference('bc_vc_same'), card);

    await assert.rejects(issuer.createCard({ cardholderId: 'sbx', reference: 'bc_vc_refused', nameOnCard: 'ADA', amountMinor: 513n }), error => error.definite === true);
    // Unclear: the create is found again by its reference, never made twice.
    await assert.rejects(issuer.createCard({ cardholderId: 'sbx', reference: 'bc_vc_unclear', nameOnCard: 'ADA', amountMinor: 599n }), error => error.definite === false);
    assert.equal((await issuer.findCardByReference('bc_vc_unclear')).status, 'active');

    await assert.rejects(issuer.fund(card.id, 1013n, 'bc_vcf_1'), error => error.definite === true);
    await assert.rejects(issuer.fund(card.id, 1099n, 'bc_vcf_2'), error => error.definite === false);
    assert.equal((await issuer.movement(card.id, 'bc_vcf_2')).status, 'succeeded');
    assert.equal((await issuer.unload(card.id, 1000n, 'bc_vcu_1')).status, 'succeeded');

    // Made-up details, only ever in test mode, matching the card's last four.
    const shown = await issuer.reveal(card.id);
    assert.equal(shown.kind, 'sandbox');
    assert.ok(shown.number.endsWith(card.last4));
    assert.equal(await issuer.float(), null);
  });

  test('a sandbox card’s balance is what BitoCard’s ledger holds on it', async () => {
    const { card, issued } = await sandboxCard();
    assert.equal((await issuers.byCode('sandbox').card(issued.id)).balanceMinor, 0n);
    await ledger.post({
      mode: 'test',
      type: 'card_fund',
      reference: `card_fund:${card.id}`,
      description: 'Test load',
      lines: [
        { account: { kind: 'card_float', currency: 'USD', provider: 'sandbox' }, debit: 2_500n },
        { account: { kind: 'card_balance', currency: 'USD', cardId: card.id }, credit: 2_500n },
      ],
    });
    assert.equal((await issuers.byCode('sandbox').card(issued.id)).balanceMinor, 2_500n);
  });
});

describe('card ledger accounts', () => {
  test('a card’s balance, holds and loads belong to the card and never go below zero', async () => {
    const { card } = await sandboxCard();
    const spend = amount => ({
      mode: 'test',
      type: 'card_settle',
      reference: `card_settle:${card.id}:${amount}`,
      description: 'Test spend',
      lines: [
        { account: { kind: 'card_balance', currency: 'USD', cardId: card.id }, debit: amount },
        { account: { kind: 'card_float', currency: 'USD', provider: 'sandbox' }, credit: amount },
      ],
    });
    await assert.rejects(ledger.post(spend(100n)), error => error.code === 'insufficient_funds');
    const account = await prisma.ledgerAccount.findFirstOrThrow({ where: { kind: 'card_balance', ownerKey: `card:${card.id}` } });
    assert.equal(account.nonNegative, true);
    assert.equal(account.balanceMinor, 0n);
    // Card accounts must name their card.
    await assert.rejects(ledger.accountId('test', { kind: 'card_authorised', currency: 'USD' }), /needs a card/);
  });

  test('only the last four digits fit, and mirrored balances never go negative', async () => {
    const { card } = await sandboxCard();
    await assert.rejects(prisma.card.update({ where: { id: card.id }, data: { last4: '12a4' } }));
    await assert.rejects(prisma.card.update({ where: { id: card.id }, data: { balanceMinor: -1n } }));
  });
});

describe('choosing an issuer', () => {
  test('with Bitnob’s Sandbox switch off, test mode uses BitoCard’s sandbox issuer and live new cards stay closed', async () => {
    assert.equal(issuers.forNew('test').issuer.code, 'sandbox');
    assert.deepEqual(issuers.forNew('live'), { issuer: null, unavailable: 'issuer_adapter_not_built' });
    // Cards already made at Bitnob are still read with the credentials of their environment.
    assert.equal(issuers.byCode('bitnob').code, 'bitnob');
    assert.equal(issuers.byCode('bitnob_sandbox'), null);
  });
});

describe('Bitnob', () => {
  test('requests are signed CLIENT_ID:TIMESTAMP:NONCE:BODY with HMAC-SHA256, and amounts are micro-dollars', async () => {
    const { bitnobSignature, microToCents, centsToMicro } = await import('../dist/cards/issuers/bitnob.js');
    assert.equal(bitnobSignature('id', 'secret', '1700000000', 'ab', '{"a":1}'), createHmac('sha256', 'secret').update('id:1700000000:ab:{"a":1}').digest('hex'));
    assert.equal(microToCents('1234560000'), 123_456n);
    assert.equal(centsToMicro(250n), 2_500_000n);
    const client = issuers.bitnob();
    assert.deepEqual(await client.whoami(), { environment: 'production', company: 'De-Golojan Technologies Ltd' });
    assert.equal(await client.usdBalance(), 123_456n);
    const call = bitnob.calls.at(-1);
    assert.match(call.headers['x-auth-nonce'], /^[0-9a-f]{32}$/);
    assert.ok(Math.abs(Number(call.headers['x-auth-timestamp']) - Date.now() / 1000) < 60);
  });

  test('Test connection names the environment and the balance, and says when the credentials do not match the switch', async () => {
    const admin = await adminClient(server);
    const listed = await admin.get('/v1/admin/integrations');
    const group = listed.json.data.find(item => item.id === 'bitnob');
    assert.equal(group.section, 'platform');
    assert.equal(group.testable, true);
    assert.ok(group.links.length > 0);

    const tested = await admin.post('/v1/admin/integrations/bitnob/test');
    assert.equal(tested.status, 200);
    assert.equal(tested.json.ok, true);
    assert.equal(tested.json.environment, 'live');
    assert.match(tested.json.message, /De-Golojan Technologies Ltd/);
    assert.match(tested.json.message, /US\$1234\.56/);

    bitnobState.environment = 'sandbox';
    const mismatch = await admin.post('/v1/admin/integrations/bitnob/test');
    assert.equal(mismatch.json.ok, false);
    assert.match(mismatch.json.message, /Sandbox switch is off/);
    bitnobState.environment = 'production';

    bitnobState.refuse = true;
    const refused = await admin.post('/v1/admin/integrations/bitnob/test');
    assert.equal(refused.json.ok, false);
    assert.match(refused.json.message, /refused these credentials/);
    bitnobState.refuse = false;
  });
});

describe('issuers’ notifications', () => {
  test('a forged one is refused; a real one is stored sealed once and kept while nothing handles it', async () => {
    const body = JSON.stringify({ event: 'virtualcard.limit.updated', event_id: 'evt_unhandled_1', data: { card_id: 'card_1', reference: 'bc_vcf_x', card_number: '4111111111111111' } });
    assert.equal((await notify(body, '00')).status, 401);
    assert.equal((await fetch(`${server.base}/v1/webhooks/cards/bitnob`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);

    const first = await notify(body);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { received: true });
    assert.deepEqual(await (await notify(body)).json(), { received: true, duplicate: true });
    // The same event sent again with another body is still one event.
    const again = JSON.stringify({ event: 'virtualcard.limit.updated', event_id: 'evt_unhandled_1', data: { card_id: 'card_1' }, retried: true });
    assert.deepEqual(await (await notify(again)).json(), { received: true, duplicate: true });

    const rows = await prisma.cardWebhook.findMany({ where: { eventId: 'evt_unhandled_1' } });
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.issuerCardId, 'card_1');
    assert.equal(row.reference, 'bc_vcf_x');
    assert.ok(!row.bodyEncrypted.includes('4111'), 'the body is sealed');
    // Processing runs after the reply: wait for it to park the notification.
    for (let i = 0; i < 50 && (await prisma.cardWebhook.findUniqueOrThrow({ where: { id: row.id } })).status !== 'unhandled'; i += 1) await new Promise(resolve => setTimeout(resolve, 20));
    const parked = await prisma.cardWebhook.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(parked.status, 'unhandled');
    assert.equal(parked.attempts, 0, 'parking spends no tries');
    assert.ok(parked.nextAttemptAt > new Date(Date.now() + 23 * 3600_000));
  });

  test('a handler gets only what the notification names; retries follow the schedule; the cards job runs them', async () => {
    const seen = [];
    let answer = 'retry';
    webhooks.on('virtualcard.transaction.', async (notice, issuer) => {
      seen.push({ ...notice, issuer });
      return answer;
    });
    const body = JSON.stringify({ event: 'virtualcard.transaction.settlement', event_id: 'evt_handled_1', data: { card_id: 'card_2', amount: '9999999999' } });
    assert.equal((await notify(body)).status, 200);
    const id = (await prisma.cardWebhook.findFirstOrThrow({ where: { eventId: 'evt_handled_1' } })).id;
    for (let i = 0; i < 50 && (await prisma.cardWebhook.findUniqueOrThrow({ where: { id } })).attempts === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 20));
    const waiting = await prisma.cardWebhook.findUniqueOrThrow({ where: { id } });
    assert.equal(waiting.status, 'received');
    assert.equal(waiting.attempts, 1);
    assert.deepEqual(seen[0], { eventType: 'virtualcard.transaction.settlement', eventId: 'evt_handled_1', issuerCardId: 'card_2', reference: null, issuer: 'bitnob' });

    answer = 'processed';
    await prisma.cardWebhook.update({ where: { id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    const run = await runCards();
    assert.equal(run.job, 'cards');
    assert.ok(run.result.notifications.processed >= 1);
    assert.equal((await prisma.cardWebhook.findUniqueOrThrow({ where: { id } })).status, 'processed');
  });

  test('without the webhook secret every notification is refused, so Bitnob keeps retrying until it is set', async () => {
    const { bitnobWebhookValid } = await import('../dist/cards/issuers/bitnob.js');
    const body = Buffer.from('{"event":"virtualcard.created.completed"}');
    assert.equal(bitnobWebhookValid(undefined, body, sign(body)), false);
    assert.equal(bitnobWebhookValid('bitnob-webhook-secret', body, sign(body)), true);
    assert.equal(bitnobWebhookValid('bitnob-webhook-secret', body, sign(body).toUpperCase()), true);
  });
});

/** A bitocard.com customer with a confirmed email and a transaction PIN. */
function shopperClient(store = null) {
  let token = null;
  let pin = null;
  const request = async (method, path, body, { withPin = true } = {}) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(store ? { 'bitocard-store': store } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token } : {}),
        ...(token && pin && withPin ? { 'bitocard-transaction-pin': pin } : {}),
        ...(method !== 'GET' ? { 'idempotency-key': `vc-${Date.now()}-${Math.random()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  return {
    get: path => request('GET', path),
    post: (path, body = {}, options) => request('POST', path, body, options),
    patch: (path, body = {}) => request('PATCH', path, body),
    pin: value => (pin = value),
  };
}

let shoppers = 0;
async function shopper(name = 'Ada Okafor', store = null) {
  const browser = shopperClient(store);
  const email = `cards${(shoppers += 1)}-${Date.now()}@example.com`;
  const signup = await browser.post('/v1/store/account/signup', { name, email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  await browser.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) });
  assert.equal((await browser.post('/v1/store/account/transaction-pin/code')).status, 200);
  assert.equal((await browser.post('/v1/store/account/transaction-pin', { code: await lastEmailCode(server.app, email), pin: '246802' })).status, 200);
  browser.pin('246802');
  // US$100 in the wallet from a top-up past the payout hold (withdrawable), for card fees and loads.
  await topUp(signup.json.customer.id, 10_000);
  return { browser, id: signup.json.customer.id, email };
}

/** Money into the customer's wallet from a top-up; `aged` puts it past the payout hold, so it can be withdrawn or loaded. */
async function topUp(customerId, amount, currency = 'USD', { aged = true } = {}) {
  const reference = `test_top_up:${customerId}:${Date.now()}:${Math.random()}`;
  await ledger.post({
    mode: 'test',
    type: 'customer_top_up',
    reference,
    description: 'Test top-up',
    lines: [
      { account: { kind: 'provider_balance', currency, provider: 'sandbox' }, debit: BigInt(amount) },
      { account: { kind: 'customer_wallet', currency, customerId }, credit: BigInt(amount) },
    ],
  });
  if (aged) await prisma.$executeRaw`UPDATE "journal_entries" SET "created_at" = now() - interval '40 days' WHERE "reference" = ${reference}`;
}

async function walletBalance(customerId, currency) {
  const account = await prisma.ledgerAccount.findFirst({ where: { kind: 'customer_wallet', customerId, currency, mode: 'test' } });
  return account?.balanceMinor ?? 0n;
}

const details = { consent: true, date_of_birth: '1990-04-12', id_type: 'bvn', id_number: '22233344455', address_line1: '12 Allen Avenue', city: 'Ikeja', state: 'Lagos' };

describe('store customers’ cards', () => {
  test('nothing is offered while the switch is off', async () => {
    const { browser } = await shopper();
    const summary = await browser.get('/v1/store/cards');
    assert.equal(summary.status, 200);
    assert.equal(summary.json.available, false);
    assert.equal(summary.json.reason, 'cards_not_enabled');
    const refused = await browser.post('/v1/store/cards/cardholder', details);
    assert.equal(refused.status, 403);
    assert.equal(refused.json.error.code, 'cards_not_enabled');
  });

  test('enrolling, then a card made, frozen, unfrozen, its details shown, closed once empty and archived', async () => {
    await prisma.featureSwitch.create({ data: { key: 'virtual_cards', enabled: true } });
    const { browser, id } = await shopper();
    const offered = (await browser.get('/v1/store/cards')).json;
    assert.equal(offered.available, true);
    assert.equal(offered.program.fees.creation, 300);
    assert.equal(offered.cardholder, null);

    assert.equal((await browser.post('/v1/store/cards/cardholder', { ...details, consent: false })).json.error.code, 'consent_required');
    const noBirthday = await browser.post('/v1/store/cards/cardholder', { ...details, date_of_birth: undefined });
    assert.equal(noBirthday.json.error.param, 'date_of_birth');
    assert.equal((await browser.post('/v1/store/cards', {})).json.error.code, 'cardholder_required');

    const holder = await browser.post('/v1/store/cards/cardholder', details);
    assert.equal(holder.status, 200, JSON.stringify(holder.json));
    assert.equal(holder.json.status, 'approved');
    // Identity details went to the issuer and were not kept.
    const stored = await prisma.cardholder.findFirstOrThrow({ where: { customerId: id } });
    assert.ok(!JSON.stringify(stored).includes('22233344455'));
    assert.equal((await browser.post('/v1/store/cards/cardholder', details)).json.id, holder.json.id, 'asking again returns the same holder');

    // Making a card takes the transaction PIN.
    assert.equal((await browser.post('/v1/store/cards', { label: 'Shopping' }, { withPin: false })).status, 403);
    const made = await browser.post('/v1/store/cards', { label: 'Shopping' });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const card = made.json;
    assert.equal(card.status, 'active');
    assert.match(card.last4, /^\d{4}$/);
    assert.equal(card.label, 'Shopping');
    assert.equal(card.balance, 0);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.ready' } }));

    const frozen = await browser.post(`/v1/store/cards/${card.id}/freeze`);
    assert.equal(frozen.json.status, 'frozen');
    assert.equal(frozen.json.frozen_by, 'you');
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/unfreeze`)).json.status, 'active');

    // Details: made-up sandbox ones matching the card, each showing recorded and the holder told; ten a day.
    const shown = await browser.post(`/v1/store/cards/${card.id}/reveal`);
    assert.equal(shown.status, 200, JSON.stringify(shown.json));
    assert.equal(shown.json.kind, 'sandbox');
    assert.ok(shown.json.number.endsWith(card.last4));
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.security.card_revealed' } }));
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/reveal`, {}, { withPin: false })).status, 403);
    for (let i = 1; i < 10; i += 1) assert.equal((await browser.post(`/v1/store/cards/${card.id}/reveal`)).status, 200);
    const limited = await browser.post(`/v1/store/cards/${card.id}/reveal`);
    assert.equal(limited.status, 429);
    assert.equal(limited.json.error.code, 'reveal_limit_reached');
    assert.equal(await prisma.cardReveal.count({ where: { cardId: card.id } }), 10);

    assert.equal((await browser.patch(`/v1/store/cards/${card.id}`, { label: 'Subscriptions' })).json.label, 'Subscriptions');

    // A payment still held on the card stops it closing; once settled or released, closing returns the balance to
    // the US dollar wallet.
    await ledger.post({
      mode: 'test',
      type: 'card_refund',
      reference: `card_refund:test:${card.id}`,
      description: 'Test money on the card',
      lines: [
        { account: { kind: 'card_float', currency: 'USD', provider: 'sandbox' }, debit: 1_000n },
        { account: { kind: 'card_balance', currency: 'USD', cardId: card.id }, credit: 1_000n },
      ],
    });
    assert.equal((await browser.get(`/v1/store/cards/${card.id}`)).json.balance, 1_000);
    const held = await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'authorisation', amount: 400 });
    assert.equal(held.status, 200, JSON.stringify(held.json));
    assert.equal(held.json.card.pending, 400);
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/terminate`)).json.error.code, 'card_has_pending');
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'reversal', authorisation_id: held.json.transaction_id })).json.card.balance, 1_000);
    const usdBefore = await walletBalance(id, 'USD');

    assert.equal((await browser.post(`/v1/store/cards/${card.id}/archive`, { archived: true })).json.error.code, 'card_not_closed');
    const closed = await browser.post(`/v1/store/cards/${card.id}/terminate`);
    assert.equal(closed.json.status, 'terminated');
    assert.ok(closed.json.terminated_at);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.terminated' } }));
    assert.equal(closed.json.balance, 0);
    assert.equal(await walletBalance(id, 'USD'), usdBefore + 1_000n, 'the closed card’s balance is back in the wallet');
    assert.equal((await prisma.cardMovement.findFirstOrThrow({ where: { cardId: card.id, kind: 'termination_refund' } })).amountMinor, 1_000n);
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/archive`, { archived: true })).json.archived, true);
    const list = (await browser.get('/v1/store/cards')).json;
    assert.equal(list.cards.length, 0);
    assert.equal(list.archived_count, 1);
    assert.equal((await browser.get('/v1/store/cards?archived=true')).json.cards.length, 1);
  });

  test('a card frozen by BitoCard stays frozen for its holder; at most three cards at a time', async () => {
    const { browser } = await shopper();
    await browser.post('/v1/store/cards/cardholder', details);
    const cards = [];
    for (let i = 0; i < 3; i += 1) cards.push((await browser.post('/v1/store/cards', {})).json);
    const fourth = await browser.post('/v1/store/cards', {});
    assert.equal(fourth.status, 409);
    assert.equal(fourth.json.error.code, 'card_limit_reached');
    assert.equal((await browser.get('/v1/store/cards')).json.cards_left, 0);

    await prisma.card.update({ where: { id: cards[0].id }, data: { status: 'frozen', frozenBy: 'admin' } });
    const shown = (await browser.get(`/v1/store/cards/${cards[0].id}`)).json;
    assert.equal(shown.frozen_by, 'bitocard');
    assert.equal(shown.can_unfreeze, false);
    assert.equal((await browser.post(`/v1/store/cards/${cards[0].id}/unfreeze`)).json.error.code, 'card_frozen_by_bitocard');
    assert.equal((await browser.post(`/v1/store/cards/${cards[0].id}/terminate`)).json.error.code, 'card_frozen_by_bitocard');

    // Another customer's card is no card at all.
    const other = await shopper();
    assert.equal((await other.browser.get(`/v1/store/cards/${cards[1].id}`)).status, 404);
  });

  test('a refused holder may try again and gets no card meanwhile', async () => {
    const { browser } = await shopper('Ada Reject');
    const refused = await browser.post('/v1/store/cards/cardholder', details);
    assert.equal(refused.json.status, 'rejected');
    assert.equal(refused.json.can_retry, true);
    assert.equal((await browser.post('/v1/store/cards', {})).json.error.code, 'cardholder_required');
  });

  test('the cards job reads back a card the issuer had not confirmed, by our reference', async () => {
    const { browser, id } = await shopper();
    await browser.post('/v1/store/cards/cardholder', details);
    const holder = await prisma.cardholder.findFirstOrThrow({ where: { customerId: id } });
    const card = await prisma.card.create({
      data: { cardholderId: holder.id, resellerId: holder.resellerId, mode: 'test', issuer: 'sandbox', reference: `bc_vc_unclear${Date.now()}`, status: 'creating', updatedAt: new Date(Date.now() - 60_000) },
    });
    await prisma.$executeRaw`UPDATE "cards" SET "updated_at" = now() - interval '2 minutes' WHERE "id" = ${card.id}::uuid`;
    assert.equal((await browser.get('/v1/store/cards')).json.cards.find(item => item.id === card.id).status, 'creating');
    const run = await runCards();
    assert.ok(run.result.ready >= 1, JSON.stringify(run.result));
    const after = await prisma.card.findUniqueOrThrow({ where: { id: card.id } });
    assert.equal(after.status, 'active');
    assert.ok(after.issuerCardId?.startsWith('sbx_card_'));
    assert.match(after.last4, /^\d{4}$/);
  });
});

describe('card programmes', () => {
  test('finance sets a market’s programme after step-up; others read it; nonsense limits are refused', async () => {
    const finance = await adminClient(server, ['finance']);
    const saved = await finance.put('/v1/admin/cards/programs/sandbox/NG/test', { enabled: true, creation_fee_cents: 250, funding_fee_bps: 100, max_cards_per_holder: 2 });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.fees.creation, 250);
    assert.equal(saved.json.max_cards_per_holder, 2);
    const support = await adminClient(server, ['support']);
    assert.ok((await support.get('/v1/admin/cards/programs')).json.data.some(item => item.country === 'NG' && item.issuer === 'sandbox'));
    assert.equal((await support.put('/v1/admin/cards/programs/sandbox/NG/test', { enabled: false })).status, 403);
    const nonsense = await finance.put('/v1/admin/cards/programs/sandbox/NG/test', { min_load_cents: 900_000, max_balance_cents: 1_000 });
    assert.equal(nonsense.status, 400);
    assert.equal((await finance.get('/v1/admin/cards/programs')).json.data.find(item => item.country === 'NG').fees.creation, 250, 'a refused change leaves the programme as it was');
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'card_program.changed', targetId: saved.json.id } }));

    // Customers see the saved programme.
    const { browser } = await shopper();
    assert.equal((await browser.get('/v1/store/cards')).json.program.fees.creation, 250);
    await prisma.cardProgram.deleteMany({ where: { issuer: 'sandbox', country: 'NG', mode: 'test' } });
  });
});

const runReconciliation = () => fetch(`${server.base}/v1/cron/card-reconciliation`, { headers: { authorization: 'Bearer cron-secret' } }).then(response => response.json());
const canWithdraw = async (customerId, currency = 'USD') => (await withdrawals.withdrawable(customerId, 'test', currency, 15)).available;
/** Lets the next load through the one-load-per-2-minutes rule. */
const spaceLoads = cardId => prisma.$executeRaw`UPDATE "card_movements" SET "created_at" = now() - interval '3 minutes' WHERE "card_id" = ${cardId}::uuid`;

async function cardFor(name = 'Ada Okafor') {
  const person = await shopper(name);
  await person.browser.post('/v1/store/cards/cardholder', details);
  const made = await person.browser.post('/v1/store/cards', {});
  assert.equal(made.status, 201, JSON.stringify(made.json));
  return { ...person, card: made.json };
}

describe('card money', () => {
  before(async () => {
    if (!(await prisma.featureSwitch.findFirst({ where: { key: 'virtual_cards', resellerId: null, countryCode: null } }))) await prisma.featureSwitch.create({ data: { key: 'virtual_cards', enabled: true } });
  });

  test('the creation fee is quoted, taken from the chosen wallet with the card, and refused when the wallet is short', async () => {
    const { browser, id } = await shopper();
    await browser.post('/v1/store/cards/cardholder', details);
    const quote = await browser.post('/v1/store/cards', { preview: true }, { withPin: false });
    assert.equal(quote.status, 201, JSON.stringify(quote.json));
    assert.deepEqual([quote.json.fee, quote.json.wallet], [300, { amount: 300, currency: 'USD' }]);
    assert.equal(await prisma.card.count({ where: { cardholder: { customerId: id } } }), 0, 'a quote makes nothing');
    const made = await browser.post('/v1/store/cards', { label: 'Fees' });
    assert.equal(made.status, 201);
    assert.equal(await walletBalance(id, 'USD'), 9_700n);
    assert.ok(await prisma.journalEntry.findUnique({ where: { reference: `card_fee:create:${made.json.id}` } }));

    // From the naira wallet at BitoCard's rate (with its margin), refused when the rate moved past what was shown.
    await topUp(id, 2_000_000, 'NGN');
    const naira = await browser.post('/v1/store/cards', { currency: 'NGN', preview: true }, { withPin: false });
    assert.equal(naira.json.wallet.currency, 'NGN');
    assert.ok(naira.json.wallet.amount > 450_000, JSON.stringify(naira.json));
    assert.equal((await browser.post('/v1/store/cards', { currency: 'NGN', expected_amount: 450_000 })).json.error.code, 'rate_changed');
    const second = await browser.post('/v1/store/cards', { currency: 'NGN', expected_amount: naira.json.wallet.amount });
    assert.equal(second.status, 201, JSON.stringify(second.json));
    assert.equal(await walletBalance(id, 'NGN'), 2_000_000n - BigInt(naira.json.wallet.amount));
    assert.equal((await browser.post('/v1/store/cards', { currency: 'KES' })).json.error.code, 'currency_not_held');

    // Not enough in the wallet: nothing is made.
    const poor = await shopper();
    await prisma.$executeRaw`UPDATE "ledger_accounts" SET "balance_minor" = 100 WHERE "kind" = 'customer_wallet' AND "customer_id" = ${poor.id}::uuid`;
    await poor.browser.post('/v1/store/cards/cardholder', details);
    const short = await poor.browser.post('/v1/store/cards', {});
    assert.equal(short.status, 402);
    assert.equal(short.json.error.code, 'wallet_balance_low');
    assert.equal(await prisma.card.count({ where: { cardholder: { customerId: poor.id } } }), 0);
    await prisma.$executeRaw`UPDATE "ledger_accounts" SET "balance_minor" = 10000 WHERE "kind" = 'customer_wallet' AND "customer_id" = ${poor.id}::uuid`;
  });

  test('loads take only withdrawable money, with the funding fee; refused loads come back, unclear ones are read back', async () => {
    const { browser, id, card } = await cardFor();
    assert.equal(await canWithdraw(id), 9_700n);

    const quote = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 2_000, preview: true }, { withPin: false });
    assert.equal(quote.status, 200, JSON.stringify(quote.json));
    assert.deepEqual([quote.json.amount, quote.json.fee, quote.json.total, quote.json.wallet.amount], [2_000, 100, 2_100, 2_100]);
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 2_000 }, { withPin: false })).status, 403);
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 100 })).json.error.code, 'amount_too_small');

    const loaded = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 2_000, expected_amount: 2_100 });
    assert.equal(loaded.status, 200, JSON.stringify(loaded.json));
    assert.equal(loaded.json.movement.status, 'succeeded');
    assert.equal(loaded.json.card.balance, 2_000);
    assert.equal(await walletBalance(id, 'USD'), 7_600n);
    assert.equal(await canWithdraw(id), 7_600n, 'a load counts like a withdrawal');
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.funded' } }));
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 600 })).json.error.code, 'card_load_too_soon');

    // Money still inside the payout hold, or spend-only, cannot go onto a card.
    await topUp(id, 50_000, 'USD', { aged: false });
    await spaceLoads(card.id);
    const tooMuch = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 9_000 });
    assert.equal(tooMuch.status, 402, JSON.stringify(tooMuch.json));
    assert.equal(tooMuch.json.error.code, 'insufficient_funds');

    // Refused (13 cents): the movement fails and the wallet gets it all back, fee included.
    const refused = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 513 });
    assert.equal(refused.json.movement.status, 'failed');
    assert.equal(refused.json.card.balance, 2_000);
    assert.equal(await walletBalance(id, 'USD'), 57_600n);
    assert.equal(await canWithdraw(id), 7_600n);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.load_failed' } }));

    // Unclear (99 cents): waits, locked, then the job reads it back by our reference.
    await spaceLoads(card.id);
    const unclear = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 599 });
    assert.equal(unclear.json.movement.status, 'pending');
    assert.equal(unclear.json.card.loading, 599);
    await prisma.$executeRaw`UPDATE "card_movements" SET "next_check_at" = now() - interval '1 minute' WHERE "id" = ${unclear.json.movement.id}::uuid`;
    const run = await runCards();
    assert.ok(run.result.money.settled >= 1, JSON.stringify(run.result));
    const after = (await browser.get(`/v1/store/cards/${card.id}`)).json;
    assert.deepEqual([after.balance, after.loading], [2_599, 0]);

    // The card's most.
    await spaceLoads(card.id);
    const limit = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 250_000 });
    assert.equal(limit.json.error.code, 'card_balance_limit');
    const activity = (await browser.get(`/v1/store/cards/${card.id}/activity`)).json.data;
    assert.ok(activity.filter(item => item.object === 'card_movement').length >= 3);
  });

  test('unloads go to any wallet at BitoCard’s rate and are withdrawable again; refused ones stay on the card', async () => {
    const { browser, id, card } = await cardFor();
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 5_000 });
    const before = await canWithdraw(id);
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/unload`, { amount: 9_000 })).json.error.code, 'card_balance_low');

    const back = await browser.post(`/v1/store/cards/${card.id}/unload`, { amount: 1_000 });
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.equal(back.json.movement.status, 'succeeded');
    assert.equal(back.json.card.balance, 4_000);
    assert.equal(await canWithdraw(id), before + 1_000n, 'money back from a card can be withdrawn at once');

    const quote = await browser.post(`/v1/store/cards/${card.id}/unload`, { amount: 1_000, currency: 'NGN', preview: true }, { withPin: false });
    assert.equal(quote.json.wallet.currency, 'NGN');
    assert.ok(quote.json.wallet.amount > 0 && quote.json.wallet.amount < 1_500_000, JSON.stringify(quote.json));
    const naira = await browser.post(`/v1/store/cards/${card.id}/unload`, { amount: 1_000, currency: 'NGN', expected_amount: quote.json.wallet.amount });
    assert.equal(naira.json.movement.status, 'succeeded');
    assert.equal(await walletBalance(id, 'NGN'), BigInt(quote.json.wallet.amount));

    const refused = await browser.post(`/v1/store/cards/${card.id}/unload`, { amount: 313 });
    assert.equal(refused.json.movement.status, 'failed');
    assert.equal(refused.json.card.balance, 3_000);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.unloaded' } }));
  });

  test('spending reaches the ledger: holds, settlements (with differences), reversals, refunds, fees and declines', async () => {
    const { browser, id, card } = await cardFor();
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 5_000 });
    const simulate = body => browser.post(`/v1/store/cards/${card.id}/simulate`, body).then(res => res.json);

    const auth = await simulate({ kind: 'authorisation', amount: 700, merchant: 'Netflix' });
    assert.deepEqual([auth.card.balance, auth.card.pending], [4_300, 700]);
    const settled = await simulate({ kind: 'settlement', amount: 650, authorisation_id: auth.transaction_id });
    assert.deepEqual([settled.card.balance, settled.card.pending], [4_350, 0], 'settled for less: the difference comes back');
    assert.equal((await prisma.cardTransaction.findUniqueOrThrow({ where: { id: auth.transaction_id } })).status, 'settled');

    assert.equal((await simulate({ kind: 'purchase', amount: 200 })).card.balance, 4_150);
    assert.equal((await simulate({ kind: 'refund', amount: 100 })).card.balance, 4_250);
    assert.equal((await simulate({ kind: 'fee', amount: 50 })).card.balance, 4_200);
    const declined = await simulate({ kind: 'decline', amount: 9_999 });
    assert.equal(declined.card.balance, 4_200);
    assert.equal((await prisma.card.findUniqueOrThrow({ where: { id: card.id } })).declineCount, 1);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.declined' } }));

    // Each transaction posts once, however often it is reported.
    const row = await prisma.cardTransaction.findUniqueOrThrow({ where: { id: auth.transaction_id } });
    assert.equal(await money.applyTransaction(await prisma.card.findUniqueOrThrow({ where: { id: card.id } }), { id: row.issuerTransactionId, cardId: card.id, kind: 'settlement', status: 'settled', amountMinor: 650n, merchantAmountMinor: null, merchantCurrency: null, merchantName: null, merchantCountry: null, mcc: null, declineReason: null, parentId: null, at: new Date() }), null);
    assert.equal((await browser.get(`/v1/store/cards/${card.id}`)).json.balance, 4_200);
    const kinds = (await browser.get(`/v1/store/cards/${card.id}/activity`)).json.data.filter(item => item.object === 'card_transaction').map(item => item.kind);
    assert.ok(['authorisation', 'refund', 'fee', 'decline'].every(kind => kinds.includes(kind)), kinds.join());
    assert.equal((await ledger.check()).ok, true, 'the books still balance');
  });

  test('a card the issuer closes returns its balance to the wallet, and later refunds follow it', async () => {
    const { browser, id, card } = await cardFor();
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 3_000 });
    const usd = await walletBalance(id, 'USD');
    const closed = (await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'issuer_terminated' })).json;
    assert.equal(closed.status, 'terminated');
    assert.equal(closed.balance, 0);
    assert.equal(await walletBalance(id, 'USD'), usd + 3_000n);
    const late = (await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'refund', amount: 250 })).json;
    assert.equal(late.card.balance, 0);
    assert.equal(await walletBalance(id, 'USD'), usd + 3_250n);
    assert.equal(await prisma.cardMovement.count({ where: { cardId: card.id, kind: 'termination_refund' } }), 2);
  });

  test('a card the issuer refuses to make gets its fee back', async () => {
    const { browser, id } = await shopper();
    await browser.post('/v1/store/cards/cardholder', details);
    const made = await browser.post('/v1/store/cards', {});
    await prisma.card.update({ where: { id: made.json.id }, data: { status: 'creating', issuerCardId: null, reference: `bc_vc_never${Date.now()}` } });
    await prisma.$executeRaw`UPDATE "cards" SET "created_at" = now() - interval '1 hour', "updated_at" = now() - interval '1 hour' WHERE "id" = ${made.json.id}::uuid`;
    issuers.byCode('sandbox').findCardByReference = async () => null;
    try {
      await runCards();
    } finally {
      delete issuers.byCode('sandbox').findCardByReference;
    }
    assert.equal((await prisma.card.findUniqueOrThrow({ where: { id: made.json.id } })).status, 'failed');
    assert.equal(await walletBalance(id, 'USD'), 10_000n);
    assert.ok(await prisma.journalEntry.findUnique({ where: { reference: `card_fee:create:${made.json.id}:returned` } }));
  });

  test('the daily reconciliation records each issuer’s books and flags a settled movement with no entry', async () => {
    const { card } = await cardFor();
    const clean = await runReconciliation();
    const sandbox = clean.result.results.find(item => item.issuer === 'sandbox' && item.mode === 'test');
    assert.ok(sandbox, JSON.stringify(clean.result));
    assert.ok(sandbox.cards_checked >= 1);
    assert.equal(sandbox.mismatches.filter(item => item.kind === 'card_balance').length, 0, 'the sandbox issuer agrees with the books');

    await prisma.cardMovement.create({ data: { cardId: card.id, mode: 'test', kind: 'fund', reference: `bc_vcf_ghost${Date.now()}`, amountMinor: 500n, sourceCurrency: 'USD', sourceAmountMinor: 500n, status: 'succeeded', completedAt: new Date() } });
    const flagged = (await runReconciliation()).result.results.find(item => item.issuer === 'sandbox' && item.mode === 'test');
    assert.equal(flagged.status, 'mismatch');
    assert.ok(flagged.mismatches.some(item => item.kind === 'movement_unposted'));
    assert.ok(await prisma.notification.findFirst({ where: { type: 'admin.card.reconciliation_mismatch' } }));
    await prisma.cardMovement.deleteMany({ where: { reference: { startsWith: 'bc_vcf_ghost' } } });
  });

  test('finance records money sent to an issuer; a real issuer’s cards pause below the float’s floor', async () => {
    await assert.rejects(money.requireFloat('bitnob', 'live', 0n), error => error.code === 'card_service_busy');
    assert.ok(await prisma.notification.findFirst({ where: { type: 'admin.card.float_low' } }));
    const finance = await adminClient(server, ['finance']);
    const support = await adminClient(server, ['support']);
    assert.equal((await support.post('/v1/admin/cards/float', { mode: 'live', issuer: 'bitnob', amount: 100_000, reason: 'Treasury transfer' })).status, 403);
    const added = await finance.post('/v1/admin/cards/float', { mode: 'live', issuer: 'bitnob', amount: 100_000, reason: 'Treasury transfer' });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'card.float_funded', targetId: added.json.id } }));
    await money.requireFloat('bitnob', 'live', 0n);
    await assert.rejects(money.requireFloat('bitnob', 'live', 60_000n), error => error.code === 'card_service_busy');
    const report = (await support.get('/v1/admin/cards/float?mode=live')).json.data.find(item => item.issuer === 'bitnob');
    assert.deepEqual([report.float, report.company, report.floor, report.below_floor], [100_000, 100_000, 50_000, false]);
  });
});

describe('admin: Orders > Cards', () => {
  before(async () => {
    if (!(await prisma.featureSwitch.findFirst({ where: { key: 'virtual_cards', resellerId: null, countryCode: null } }))) await prisma.featureSwitch.create({ data: { key: 'virtual_cards', enabled: true } });
  });

  test('the figures, the lists with search, and a card’s whole story without its details', async () => {
    const { browser, card, email } = await cardFor('Ngozi Adeyemi');
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 5_000 });
    await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'purchase', amount: 1_200, merchant: 'Spotify' });
    await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'decline', amount: 99_999, merchant: 'Spotify' });
    await browser.post(`/v1/store/cards/${card.id}/reveal`, {});
    const support = await adminClient(server, ['support']);

    const overview = await support.get('/v1/admin/cards/overview?mode=test&days=7');
    assert.equal(overview.status, 200, JSON.stringify(overview.json));
    assert.ok(overview.json.period.created >= 1);
    assert.ok(overview.json.period.funded >= 5_000);
    assert.ok(overview.json.period.spent >= 1_200);
    assert.ok(overview.json.period.declines >= 1 && overview.json.period.decline_rate > 0);
    assert.ok(overview.json.period.fees_earned > 0, 'creation and funding fees are BitoCard’s');
    assert.equal(overview.json.daily.length, 7);
    assert.ok(overview.json.floats.some(item => item.issuer === 'sandbox'));
    assert.ok(overview.json.markets.some(item => item.country === 'NG'));

    // Found by the last four digits, the holder's email and our reference.
    for (const q of [card.last4, email, (await prisma.card.findUniqueOrThrow({ where: { id: card.id } })).reference]) {
      const found = await support.get(`/v1/admin/cards/list?mode=test&q=${encodeURIComponent(q)}`);
      assert.ok(found.json.data.some(item => item.id === card.id), `searching ${q}`);
    }
    const listed = (await support.get(`/v1/admin/cards/list?mode=test&q=${encodeURIComponent(email)}`)).json.data[0];
    assert.deepEqual([listed.holder.customer.email, listed.balance, listed.reseller.house], [email, 3_800, true]);
    const holders = await support.get(`/v1/admin/cards/cardholders?mode=test&q=${encodeURIComponent(email)}`);
    assert.deepEqual([holders.json.data[0].status, holders.json.data[0].cards], ['approved', 1]);

    const detail = (await support.get(`/v1/admin/cards/${card.id}`)).json;
    assert.equal(detail.card.last4, card.last4);
    assert.ok(detail.movements.some(item => item.kind === 'fund' && item.status === 'succeeded'));
    assert.ok(detail.transactions.some(item => item.kind === 'decline'));
    assert.ok(detail.ledger.some(entry => entry.reference === `card_fee:create:${card.id}`));
    assert.equal(detail.reveals.total, 1);
    // Reveals are counted, never their details; no card number anywhere in what admins read.
    assert.ok(!JSON.stringify(detail).includes(`400000000000${card.last4}`));

    // The report: one row per load, unload or transaction, safe in spreadsheets.
    const merchant = await prisma.cardTransaction.findFirstOrThrow({ where: { cardId: card.id, kind: 'decline' } });
    await prisma.cardTransaction.update({ where: { id: merchant.id }, data: { merchantName: '=HYPERLINK("x")' } });
    const cookie = [...support.jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const report = await fetch(`${server.base}/v1/admin/cards/report.csv?mode=test`, { headers: { cookie } });
    assert.equal(report.status, 200);
    const csv = await report.text();
    assert.ok(csv.startsWith('created_at,'));
    assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), 'formulas are defused');
  });

  test('operations freeze and unfreeze for BitoCard; closing needs step-up and returns the balance; support only reads', async () => {
    const { browser, id, card } = await cardFor('Tunde Bello');
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 2_000 });
    const support = await adminClient(server, ['support']);
    const operations = await adminClient(server, ['operations']);
    assert.equal((await support.post(`/v1/admin/cards/${card.id}/freeze`, { reason: 'Looks wrong' })).status, 403);

    const frozen = await operations.post(`/v1/admin/cards/${card.id}/freeze`, { reason: 'Fraud review' });
    assert.equal(frozen.status, 200, JSON.stringify(frozen.json));
    assert.equal(frozen.json.card.frozen_by, 'bitocard');
    // The holder cannot undo it.
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/unfreeze`)).json.error.code, 'card_frozen_by_bitocard');
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.frozen' } }));
    // Checking with the issuer leaves BitoCard's freeze alone.
    const checked = await operations.post(`/v1/admin/cards/${card.id}/check`);
    assert.equal(checked.status, 200, JSON.stringify(checked.json));
    assert.equal(checked.json.status, 'frozen');
    assert.equal((await operations.post(`/v1/admin/cards/${card.id}/unfreeze`, { reason: 'Cleared' })).json.card.status, 'active');

    const before = await walletBalance(id, 'USD');
    const closed = await operations.post(`/v1/admin/cards/${card.id}/terminate`, { reason: 'Holder asked by phone' });
    assert.equal(closed.status, 200, JSON.stringify(closed.json));
    assert.equal(closed.json.card.status, 'terminated');
    assert.equal(await walletBalance(id, 'USD'), before + 2_000n, 'the balance is back in the US dollar wallet');
    const actions = (await prisma.auditLog.findMany({ where: { targetType: 'card', targetId: card.id } })).map(row => row.action);
    for (const action of ['card.frozen', 'card.checked', 'card.unfrozen', 'card.terminated']) assert.ok(actions.includes(action), action);
    assert.ok(closed.json.activity.some(row => row.action === 'card.terminated'));
  });

  test('an unclear load is settled only from what the issuer says', async () => {
    const { browser, card } = await cardFor('Kemi Ade');
    const unclear = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 1_099 });
    assert.equal(unclear.status, 200, JSON.stringify(unclear.json));
    const movement = await prisma.cardMovement.findFirstOrThrow({ where: { cardId: card.id, kind: 'fund' } });
    assert.ok(['pending', 'unclear'].includes(movement.status));
    const finance = await adminClient(server, ['finance']);
    const settled = await finance.post(`/v1/admin/cards/movements/${movement.id}/check`);
    assert.equal(settled.status, 200, JSON.stringify(settled.json));
    assert.equal(settled.json.movements.find(item => item.id === movement.id).status, 'succeeded');
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'card.movement_checked', targetId: card.id } }));
  });
});

describe('card risk and disputes', () => {
  before(async () => {
    if (!(await prisma.featureSwitch.findFirst({ where: { key: 'virtual_cards', resellerId: null, countryCode: null } }))) await prisma.featureSwitch.create({ data: { key: 'virtual_cards', enabled: true } });
  });

  const runCardsJob = runCards;
  const cardRow = id => prisma.card.findUniqueOrThrow({ where: { id } });

  test('new holders load less until they have used their cards; programmes set loads a day and blocked merchants', async t => {
    const { browser, id, card } = await cardFor('Chidi New');
    await topUp(id, 200_000);
    const big = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 60_000, preview: true }, { withPin: false });
    assert.equal(big.status, 400, JSON.stringify(big.json));
    assert.equal(big.json.error.code, 'card_balance_limit');
    assert.match(big.json.error.message, /While your cards are new/);
    // Enrolled over 30 days ago: the market's own limits.
    const holder = await prisma.cardholder.findFirstOrThrow({ where: { customerId: id } });
    await prisma.cardholder.update({ where: { id: holder.id }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
    const allowed = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 60_000, preview: true }, { withPin: false });
    assert.equal(allowed.status, 200, JSON.stringify(allowed.json));

    const finance = await adminClient(server, ['finance']);
    t.after(() => prisma.cardProgram.deleteMany({ where: { issuer: 'sandbox', country: 'NG', mode: 'test' } }));
    const saved = await finance.put('/v1/admin/cards/programs/sandbox/NG/test', { enabled: true, holder_daily_loads: 2, blocked_mccs: ['7995', '7995', '4829'], new_holder_daily_load_cents: 40_000 });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual([saved.json.holder_daily_loads, saved.json.blocked_mccs, saved.json.new_holders.daily_load], [2, ['4829', '7995'], 40_000]);
    assert.equal((await finance.put('/v1/admin/cards/programs/sandbox/NG/test', { new_holder_daily_load_cents: 9_000_000 })).status, 400, 'new holders never above everyone');
    assert.equal((await finance.put('/v1/admin/cards/programs/sandbox/NG/test', { blocked_mccs: ['79'] })).status, 400);
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 1_000 });
    await spaceLoads(card.id);
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 1_000 });
    await spaceLoads(card.id);
    const third = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 1_000, preview: true }, { withPin: false });
    assert.equal(third.json.error.code, 'card_load_limit');
    assert.match(third.json.error.message, /2 times a day/);
  });

  test('a blocked kind of merchant is declined, saying why; one the issuer lets through freezes the card for BitoCard', async () => {
    const { browser, id, card } = await cardFor('Bola Bet');
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 3_000 });
    const gambling = await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'purchase', amount: 500, merchant: 'Lucky Bets', mcc: '7995' });
    assert.equal(gambling.status, 200, JSON.stringify(gambling.json));
    const declined = await prisma.cardTransaction.findUniqueOrThrow({ where: { id: gambling.json.transaction_id } });
    assert.equal(declined.kind, 'decline');
    const notice = await prisma.notification.findFirstOrThrow({ where: { customerId: id, type: 'customer.card.declined' }, orderBy: { createdAt: 'desc' } });
    assert.match(notice.body, /gambling, crypto or money transfers/);
    assert.equal((await cardRow(card.id)).balanceMinor, 3_000n, 'a decline moves nothing');

    // A second decline in a day suggests freezing the card.
    await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'decline', amount: 99_999 });
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.card.decline_warning' } }));

    // The issuer should have refused it: the card is frozen for BitoCard, operations told, the holder cannot unfreeze it.
    const row = await cardRow(card.id);
    await money.applyTransaction(row, { id: `sbx_tx_leak_${card.id}`, cardId: row.issuerCardId, kind: 'authorisation', status: 'settled', amountMinor: 400n, merchantAmountMinor: 400n, merchantCurrency: 'USD', merchantName: 'Crypto Desk', merchantCountry: 'US', mcc: '6051', declineReason: null, parentId: null, at: new Date() });
    const frozen = await cardRow(card.id);
    assert.deepEqual([frozen.status, frozen.frozenBy], ['frozen', 'risk']);
    assert.ok(await prisma.notification.findFirst({ where: { type: 'admin.card.risk', link: `/orders/cards/${card.id}` } }));
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/unfreeze`)).json.error.code, 'card_frozen_by_bitocard');
  });

  test('a suspended account’s cards are frozen and stay frozen; a fraud account’s cards are closed and their money returned', async () => {
    const { browser, id, card } = await cardFor('Sule Paused');
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 2_500 });
    await prisma.customer.update({ where: { id }, data: { status: 'disabled' } });
    const run = await runCardsJob();
    assert.ok(run.result.risk.frozen >= 1, JSON.stringify(run));
    assert.deepEqual(Object.values(await prisma.card.findUniqueOrThrow({ where: { id: card.id }, select: { status: true, frozenBy: true } })), ['frozen', 'risk']);
    await prisma.customer.update({ where: { id }, data: { status: 'active' } });
    await runCardsJob();
    assert.equal((await cardRow(card.id)).status, 'frozen', 'lifting a suspension leaves the card for an admin to unfreeze');

    const before = await walletBalance(id, 'USD');
    await prisma.helenSuspect.create({ data: { kind: 'customer', subjectId: id, score: 20, signals: [], status: 'actioned', action: 'deletion', actionDetail: { fraud: 'Helen’s verdict: fraud' }, firstSeenAt: new Date(), lastSeenAt: new Date() } });
    const fraud = await runCardsJob();
    assert.ok(fraud.result.risk.closed >= 1, JSON.stringify(fraud));
    assert.equal((await cardRow(card.id)).status, 'terminated');
    assert.equal(await walletBalance(id, 'USD'), before + 2_500n, 'the card’s money is back in the wallet, for the fraud reserve to take');
  });

  test('Helen sees money passed through a card, and money on a card counts as money held', async () => {
    const { browser, id, card } = await cardFor('Pass Through');
    for (let index = 0; index < 2; index += 1) {
      await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 1_000 });
      await browser.post(`/v1/store/cards/${card.id}/unload`, { amount: 1_000 });
      // Past the one-load-per-2-minutes rule, keeping each load before its unload.
      await prisma.$executeRaw`UPDATE "card_movements" SET "created_at" = "created_at" - interval '3 minutes' WHERE "card_id" = ${card.id}::uuid`;
    }
    const watch = server.app.get((await import('../dist/helen/watch.js')).HelenWatchService);
    const tally = await watch['customerSignals'](new Date());
    assert.ok((tally.get(id) ?? []).some(item => item.code === 'card_load_unload' && item.count === 2), JSON.stringify(tally.get(id)));

    const reserve = server.app.get((await import('../dist/helen/fraud-reserve.js')).FraudReserveService);
    await prisma.$executeRaw`UPDATE "ledger_accounts" SET "balance_minor" = 0 WHERE "kind" = 'customer_wallet' AND "customer_id" = ${id}::uuid`;
    assert.equal(await reserve.holdsMoney('customer', id), false);
    await prisma.card.update({ where: { id: card.id }, data: { balanceMinor: 500n } });
    assert.equal(await reserve.holdsMoney('customer', id), true);
  });

  test('a holder disputes a payment: filed with the issuer, the card frozen if unrecognised, decided by finance', async () => {
    const { browser, id, card } = await cardFor('Dami Dispute');
    await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 5_000 });
    const paid = await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'purchase', amount: 1_500, merchant: 'Unknown Shop' });
    const declined = await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'decline', amount: 99_999 });
    const activity = (await browser.get(`/v1/store/cards/${card.id}/activity`)).json.data;
    const payment = activity.find(item => item.id === paid.json.transaction_id);
    assert.deepEqual([payment.can_dispute, payment.dispute], [true, null]);
    assert.equal(activity.find(item => item.id === declined.json.transaction_id).can_dispute, false);

    const refused = await browser.post(`/v1/store/cards/${card.id}/transactions/${declined.json.transaction_id}/dispute`, { reason: 'duplicate', message: 'I was charged twice for this order.' });
    assert.equal(refused.json.error.code, 'not_disputable');
    const opened = await browser.post(`/v1/store/cards/${card.id}/transactions/${paid.json.transaction_id}/dispute`, { reason: 'unrecognised', message: 'I never shopped at this merchant.' });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    assert.deepEqual([opened.json.status, opened.json.card_frozen, opened.json.amount], ['filed', true, 1_500]);
    assert.ok(opened.json.issuer_dispute_id.startsWith('sbx_dsp_'));
    assert.equal((await cardRow(card.id)).frozenBy, 'holder', 'frozen by the holder, who can unfreeze it');
    assert.equal((await browser.post(`/v1/store/cards/${card.id}/transactions/${paid.json.transaction_id}/dispute`, { reason: 'unrecognised', message: 'Again, never shopped there.' })).json.error.code, 'dispute_exists');

    // At bitocard.com the dispute is BitoCard's at once, decided on the card's page, not with the disputes' actions.
    const dispute = await prisma.dispute.findUniqueOrThrow({ where: { id: opened.json.dispute_id }, include: { messages: true } });
    assert.deepEqual([dispute.topic, dispute.status, dispute.customerId], ['card', 'escalated', id]);
    assert.ok(dispute.messages.some(item => /filed your dispute/.test(item.body)));
    assert.equal((await browser.get(`/v1/store/cards/${card.id}/activity`)).json.data.find(item => item.id === paid.json.transaction_id).dispute.status, 'filed');
    const finance = await adminClient(server, ['finance']);
    assert.equal((await finance.post(`/v1/admin/disputes/${dispute.id}/execute`, { action: 'reject', note: 'Not ours' })).json.error.code, 'use_card_dispute');
    const support = await adminClient(server, ['support']);
    assert.equal((await support.post(`/v1/admin/cards/disputes/${opened.json.id}/decide`, { outcome: 'won', note: 'Issuer ruled for the holder' })).status, 403);
    const operations = await adminClient(server, ['operations']);
    assert.equal((await operations.post(`/v1/admin/cards/disputes/${opened.json.id}/file`)).json.error.code, 'dispute_filed');
    assert.ok((await operations.get(`/v1/admin/cards/${card.id}`)).json.disputes.some(item => item.id === opened.json.id));

    const won = await finance.post(`/v1/admin/cards/disputes/${opened.json.id}/decide`, { outcome: 'won', note: 'Issuer ruled for the holder' });
    assert.equal(won.status, 200, JSON.stringify(won.json));
    assert.equal(won.json.status, 'won');
    assert.equal((await cardRow(card.id)).balanceMinor, 5_000n, 'the disputed money is back on the card');
    const resolved = await prisma.dispute.findUniqueOrThrow({ where: { id: dispute.id } });
    assert.deepEqual([resolved.status, resolved.outcome, resolved.outcomeAmountMinor], ['resolved', 'card_refunded', 1_500n]);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: id, type: 'customer.dispute.updated' } }));
    assert.equal((await finance.post(`/v1/admin/cards/disputes/${opened.json.id}/decide`, { outcome: 'lost', note: 'Again' })).json.error.code, 'dispute_decided');
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'card.dispute_decided', targetId: card.id } }));

    // Lost, the payment being the holder's own: the issuer's fee is passed on.
    await browser.post(`/v1/store/cards/${card.id}/unfreeze`);
    const second = await browser.post(`/v1/store/cards/${card.id}/simulate`, { kind: 'purchase', amount: 2_000, merchant: 'Known Shop' });
    const other = await browser.post(`/v1/store/cards/${card.id}/transactions/${second.json.transaction_id}/dispute`, { reason: 'not_received', message: 'The parcel never arrived.' });
    assert.equal(other.json.card_frozen, false);
    const lost = await finance.post(`/v1/admin/cards/disputes/${other.json.id}/decide`, { outcome: 'lost', holder_at_fault: true, fee: 1_500, note: 'The merchant showed delivery.' });
    assert.equal(lost.status, 200, JSON.stringify(lost.json));
    assert.deepEqual([lost.json.status, lost.json.fee, lost.json.holder_at_fault], ['lost', 1_500, true]);
    assert.equal((await cardRow(card.id)).balanceMinor, 1_500n);
    assert.equal((await prisma.dispute.findUniqueOrThrow({ where: { id: other.json.dispute_id } })).outcome, 'card_declined');
  });
});

describe('cards on resellers’ stores', () => {
  before(async () => {
    if (!(await prisma.featureSwitch.findFirst({ where: { key: 'virtual_cards', resellerId: null, countryCode: null } }))) await prisma.featureSwitch.create({ data: { key: 'virtual_cards', enabled: true } });
  });

  test('their customers pay BitoCard’s fees plus the reseller’s markup, paid into the reseller’s earnings; SHQ shows the cards', async t => {
    const admin = await adminClient(server);
    const owner = await resellerClient(server);
    await owner.browser.post('/v1/auth/email/verify', { code: await lastEmailCode(server.app, owner.email) });
    await prisma.reseller.update({ where: { id: owner.resellerId }, data: { status: 'active', country: 'NG' } });
    const subdomain = `cards${Date.now().toString(36)}`.slice(0, 30);
    const store = await owner.browser.post('/v1/stores', { name: 'Ada Cards', subdomain });
    assert.equal(store.status, 201, JSON.stringify(store.json));
    assert.equal((await owner.browser.post(`/v1/stores/${store.json.id}/publish`)).status, 200);
    const sandbox = { 'bitocard-mode': 'test' };
    const shq = () => owner.browser.get('/v1/hosted-cards', sandbox);

    // Off for resellers until an admin switches it on: SHQ says why and the store offers nothing.
    let view = await shq();
    assert.equal(view.status, 200, JSON.stringify(view.json));
    assert.deepEqual([view.json.available, view.json.reason, view.json.stores[0].offered], [false, 'not_enabled', false]);
    const early = await shopper('Bola Store', subdomain);
    assert.equal((await early.browser.get('/v1/store/cards')).json.reason, 'cards_not_enabled');
    // Both gates: the reseller alone is not enough, nor the market alone; never everyone at once.
    assert.equal((await admin.put('/v1/admin/switches/reseller_virtual_cards', { enabled: true })).json.error.code, 'scope_not_allowed');
    assert.equal((await admin.put('/v1/admin/switches/reseller_virtual_cards', { reseller_id: owner.resellerId, enabled: true })).status, 200);
    assert.equal((await shq()).json.reason, 'not_enabled', 'the market is not on');
    const other = await resellerClient(server);
    await prisma.reseller.update({ where: { id: other.resellerId }, data: { country: 'NG' } });
    assert.equal((await admin.put('/v1/admin/switches/reseller_virtual_cards', { country_code: 'NG', enabled: true })).status, 200);
    t.after(() => admin.put('/v1/admin/switches/reseller_virtual_cards', { country_code: 'NG', enabled: null }));
    assert.equal((await other.browser.get('/v1/hosted-cards', sandbox)).json.reason, 'not_enabled', 'the market alone turns it on for no reseller');

    // The markup: at most the market's markup cap (and 100%), owners and admins only.
    assert.equal((await owner.browser.put('/v1/hosted-cards/markup', { markup_bps: 20_000 })).status, 400);
    await prisma.country.update({ where: { code: 'NG' }, data: { markupCapPercent: 20 } });
    t.after(() => prisma.country.update({ where: { code: 'NG' }, data: { markupCapPercent: 100 } }));
    const capped = await owner.browser.put('/v1/hosted-cards/markup', { markup_bps: 5_000 });
    assert.deepEqual([capped.status, capped.json.error?.code], [400, 'markup_above_cap']);
    await prisma.country.update({ where: { code: 'NG' }, data: { markupCapPercent: 100 } });
    const set = await owner.browser.put('/v1/hosted-cards/markup', { markup_bps: 5_000 });
    assert.equal(set.status, 200, JSON.stringify(set.json));
    assert.deepEqual([set.json.markup_bps, set.json.cap_bps, set.json.effective_bps], [5_000, 10_000, 5_000]);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'reseller.card_markup_set', targetId: owner.resellerId } }));

    view = await shq();
    assert.deepEqual([view.json.available, view.json.stores[0].offered], [true, true]);
    // BitoCard's US$3 creation fee and 1.5% (at least US$1) funding fee; the customer pays half as much again.
    assert.deepEqual([view.json.fees.bitocard.creation, view.json.fees.customers.creation, view.json.fees.customers.funding_bps], [300, 450, 225]);

    // The store's customer: the fees shown and charged with the markup.
    const { browser, id } = await shopper('Chi Store', subdomain);
    const summary = await browser.get('/v1/store/cards');
    assert.equal(summary.json.available, true, JSON.stringify(summary.json));
    assert.equal(summary.json.program.fees.creation, 450);
    await browser.post('/v1/store/cards/cardholder', details);
    const quote = await browser.post('/v1/store/cards', { preview: true }, { withPin: false });
    assert.equal(quote.json.fee, 450, JSON.stringify(quote.json));
    const made = await browser.post('/v1/store/cards', {});
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal(made.json.status, 'active');
    assert.equal(await walletBalance(id, 'USD'), 9_550n);
    const card = await prisma.card.findUniqueOrThrow({ where: { id: made.json.id } });
    assert.deepEqual([card.resellerId, card.creationMarkupMinor], [owner.resellerId, 150n]);

    // The reseller's US$1.50 is paid into their held earnings in naira, released after the payout hold.
    const creationLot = await prisma.earningsLot.findUniqueOrThrow({ where: { reference: `card_fee:create:${card.id}` } });
    assert.equal(creationLot.currency, 'NGN');
    assert.ok(creationLot.amountMinor > 200_000n && creationLot.amountMinor <= 225_000n, String(creationLot.amountMinor));
    assert.ok(creationLot.releaseAt > new Date());
    const cut = await prisma.journalEntry.findUniqueOrThrow({ where: { reference: `card_fee_cut:create:${card.id}` }, include: { postings: { include: { account: true } } } });
    assert.equal(cut.resellerId, owner.resellerId);
    assert.equal(cut.postings.find(row => row.account.kind === 'card_revenue').amountMinor, 150n, 'out of BitoCard’s card fees');
    // Paid once, however often the card is read back.
    await money.payCreationCut(card);
    assert.equal(await prisma.earningsLot.count({ where: { reference: `card_fee:create:${card.id}` } }), 1);

    // A US$50 load: BitoCard's fee is US$1 (its minimum), the customer pays US$1.50.
    const load = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 5_000, preview: true }, { withPin: false });
    assert.deepEqual([load.json.fee, load.json.total], [150, 5_150], JSON.stringify(load.json));
    const loaded = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 5_000 });
    assert.equal(loaded.json.movement.status, 'succeeded', JSON.stringify(loaded.json));
    const movement = await prisma.cardMovement.findUniqueOrThrow({ where: { id: loaded.json.movement.id } });
    assert.equal(movement.feeMarkupMinor, 50n);
    assert.ok(await prisma.earningsLot.findUnique({ where: { reference: `card_fee:fund:${movement.id}` } }));

    // A load the issuer refuses (13 cents) pays the reseller nothing.
    await spaceLoads(card.id);
    const refused = await browser.post(`/v1/store/cards/${card.id}/fund`, { amount: 1_013 });
    assert.equal(refused.json.movement.status, 'failed', JSON.stringify(refused.json));
    assert.equal(await prisma.earningsLot.count({ where: { reference: `card_fee:fund:${refused.json.movement.id}` } }), 0);

    // SHQ: the card with what it earned the reseller, never its expiry or number; its story and disputes.
    view = await shq();
    assert.equal(view.json.totals.open_cards, 1);
    const row = view.json.cards.find(item => item.id === card.id);
    assert.deepEqual([row.markup_earned, row.balance, row.customer.id, row.store.name], [200, 5_000, id, 'Ada Cards']);
    assert.equal(row.exp_month, undefined);
    assert.equal(view.json.earned.find(item => item.currency === 'NGN').held > 0, true);
    assert.equal((await owner.browser.get(`/v1/hosted-cards?q=${row.last4}`, sandbox)).json.cards.some(item => item.id === card.id), true);
    assert.equal((await owner.browser.get('/v1/hosted-cards?status=terminated', sandbox)).json.cards.length, 0);
    const detail = await owner.browser.get(`/v1/hosted-cards/${card.id}`, sandbox);
    assert.equal(detail.status, 200, JSON.stringify(detail.json));
    assert.ok(detail.json.activity.some(item => item.kind === 'fund'));
    assert.deepEqual(detail.json.disputes, []);
    assert.equal(JSON.stringify(detail.json).includes('exp_year'), false);
    // Another reseller sees nothing of it; live has none.
    assert.equal((await other.browser.get(`/v1/hosted-cards/${card.id}`, sandbox)).status, 404);
    assert.equal((await owner.browser.get('/v1/hosted-cards')).json.cards.length, 0);

    // The P&L counts the markup as revenue; BitoCard's admin sees what was paid out of its card fees.
    const range = `from=${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}&to=${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}`;
    const pnl = await owner.browser.get(`/v1/reports/pnl?${range}&currency=NGN`, sandbox);
    assert.ok(pnl.json.breakdown.find(item => item.kind === 'card_fees').amount > 0, JSON.stringify(pnl.json));
    const overview = await admin.get('/v1/admin/cards/overview?mode=test&days=7');
    assert.ok(overview.json.period.resellers_markup >= 200, JSON.stringify(overview.json.period));

    // bitocard.com's own customers pay BitoCard's fees only.
    assert.equal((await (await shopper('Dayo House')).browser.get('/v1/store/cards')).json.program.fees.creation, 300);
  });
});

describe('resellers’ business cards', () => {
  const sandbox = { 'bitocard-mode': 'test' };
  const credit = (resellerId, kind, amount, reference) =>
    ledger.post({
      mode: 'test',
      type: 'adjustment',
      reference,
      resellerId,
      description: 'Test money',
      lines: [
        { account: { kind: 'adjustments', currency: 'NGN' }, debit: amount },
        { account: { kind, currency: 'NGN', resellerId }, credit: amount },
      ],
    });
  const balanceOf = async (resellerId, kind, currency = 'NGN') => (await prisma.ledgerAccount.findFirst({ where: { mode: 'test', kind, currency, resellerId } }))?.balanceMinor ?? 0n;

  test('double gated, KYB for live, loaded from withdrawable earnings only, with events; card details only in SHQ', async t => {
    const admin = await adminClient(server);
    const owner = await resellerClient(server, { business: 'Ada Digital Ltd' });
    const keyed = (await owner.browser.post('/v1/api-keys', { name: 'Cards', mode: 'test', scopes: ['cards:read', 'cards:write'] }, sandbox)).json;
    assert.ok(keyed.secret, JSON.stringify(keyed));
    const api = client(server.base, { autoIdempotency: true });
    const auth = { authorization: `Bearer ${keyed.secret}` };
    const get = path => api.get(path, auth);
    const post = (path, body = {}) => api.post(path, body, auth);

    // Off until switched on for both the market and the reseller.
    let program = await get('/v1/cards/program');
    assert.equal(program.status, 200, JSON.stringify(program.json));
    assert.deepEqual([program.json.available, program.json.reason], [false, 'not_enabled']);
    assert.equal((await post('/v1/cards/cardholder', { consent: true })).json.error.code, 'business_cards_not_enabled');
    assert.equal((await admin.put('/v1/admin/switches/reseller_business_cards', { enabled: true })).json.error.code, 'scope_not_allowed');
    assert.equal((await admin.put('/v1/admin/switches/reseller_business_cards', { reseller_id: owner.resellerId, enabled: true })).status, 200);
    assert.equal((await get('/v1/cards/program')).json.reason, 'not_enabled', 'the market is not on');
    assert.equal((await admin.put('/v1/admin/switches/reseller_business_cards', { country_code: 'NG', enabled: true })).status, 200);
    t.after(() => admin.put('/v1/admin/switches/reseller_business_cards', { country_code: 'NG', enabled: null }));

    // Live needs a business account whose KYB passed; the sandbox does not.
    assert.equal((await owner.browser.get('/v1/cards/program')).json.reason, 'kyb_required');
    program = await get('/v1/cards/program');
    assert.equal(program.json.available, true, JSON.stringify(program.json));
    assert.equal(program.json.program.issuer, undefined, 'never the card partner');
    assert.equal(program.json.program.issuer_program, undefined);

    // The business is set up from its own details, with consent.
    assert.equal((await post('/v1/cards/cardholder', {})).status, 400);
    const holder = await post('/v1/cards/cardholder', { consent: true });
    assert.equal(holder.status, 200, JSON.stringify(holder.json));
    assert.deepEqual([holder.json.status, holder.json.business_name], ['approved', 'Ada Digital Ltd']);
    assert.equal((await prisma.cardholder.findUniqueOrThrow({ where: { id: holder.json.id } })).ownerKind, 'reseller');

    // Topped-up funds never pay for cards: only withdrawable earnings.
    await credit(owner.resellerId, 'reseller_funding', 50_000_000n, `test-funding:${owner.resellerId}`);
    const poor = await post('/v1/cards', {});
    assert.ok(poor.status >= 400, JSON.stringify(poor.json));
    await credit(owner.resellerId, 'reseller_earnings', 30_000_000n, `test-earnings:${owner.resellerId}`);
    const quote = await post('/v1/cards', { label: 'Ads', preview: true });
    assert.deepEqual([quote.json.object, quote.json.fee, quote.json.wallet.currency], ['card_quote', 300, 'NGN'], JSON.stringify(quote.json));
    const made = await post('/v1/cards', { label: 'Ads', expected_amount: quote.json.wallet.amount });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.deepEqual([made.json.status, made.json.label, made.json.exp_month, made.json.exp_year], ['active', 'Ads', undefined, undefined]);
    assert.equal(await balanceOf(owner.resellerId, 'reseller_earnings'), 30_000_000n - BigInt(quote.json.wallet.amount));
    assert.equal(await balanceOf(owner.resellerId, 'reseller_funding'), 50_000_000n, 'topped-up funds untouched');

    // A US$50 load from earnings, then US$20 back.
    const load = await post(`/v1/cards/${made.json.id}/fund`, { amount: 5_000, preview: true });
    assert.deepEqual([load.json.amount, load.json.fee], [5_000, 100], JSON.stringify(load.json));
    const loaded = await post(`/v1/cards/${made.json.id}/fund`, { amount: 5_000, expected_amount: load.json.wallet.amount });
    assert.equal(loaded.json.movement.status, 'succeeded', JSON.stringify(loaded.json));
    assert.equal(loaded.json.card.balance, 5_000);
    const before = await balanceOf(owner.resellerId, 'reseller_earnings');
    await spaceLoads(made.json.id);
    const unloaded = await post(`/v1/cards/${made.json.id}/unload`, { amount: 2_000 });
    assert.equal(unloaded.json.movement.status, 'succeeded', JSON.stringify(unloaded.json));
    assert.ok((await balanceOf(owner.resellerId, 'reseller_earnings')) > before, 'back to earnings');

    // Spending, freezing and the activity list.
    const spent = await post(`/v1/cards/${made.json.id}/simulate`, { kind: 'purchase', amount: 1_200 });
    assert.equal(spent.status, 200, JSON.stringify(spent.json));
    assert.equal(spent.json.card.balance, 1_800);
    assert.equal((await post(`/v1/cards/${made.json.id}/freeze`)).json.frozen_by, 'you');
    assert.equal((await post(`/v1/cards/${made.json.id}/unfreeze`)).json.status, 'active');
    const activity = await get(`/v1/cards/${made.json.id}/transactions`);
    assert.ok(activity.json.data.some(item => item.object === 'card_transaction' && item.card_id === made.json.id));
    assert.ok(activity.json.data.some(item => item.object === 'card_movement' && item.kind === 'fund'));
    assert.equal((await get('/v1/cards')).json.data.length, 1);

    // Details: never through the API, only to a team member in SHQ, recorded and told.
    assert.equal((await post(`/v1/cards/${made.json.id}/reveal`)).status, 403);
    const shown = await owner.browser.post(`/v1/cards/${made.json.id}/reveal`, {}, sandbox);
    assert.equal(shown.status, 200, JSON.stringify(shown.json));
    assert.equal(shown.json.kind, 'sandbox');
    assert.equal((await prisma.cardReveal.findFirstOrThrow({ where: { cardId: made.json.id } })).viewerKind, 'reseller_member');

    // Closing returns the balance to US dollar earnings.
    const closed = await post(`/v1/cards/${made.json.id}/terminate`);
    assert.equal(closed.json.status, 'terminated', JSON.stringify(closed.json));
    assert.equal(await balanceOf(owner.resellerId, 'reseller_earnings', 'USD'), 1_800n);

    // Events for each change, carrying no card data.
    const events = await prisma.event.findMany({ where: { resellerId: owner.resellerId, mode: 'test', type: { startsWith: 'card' } } });
    const types = new Set(events.map(event => event.type));
    for (const type of ['cardholder.updated', 'card.created', 'card.updated', 'card.funded', 'card.unloaded', 'card_transaction.created', 'card.terminated']) assert.ok(types.has(type), `${type}: ${[...types]}`);
    for (const event of events) assert.equal(/exp_month|exp_year|cvv|"number"/.test(event.payload), false, event.payload);

    // Another reseller sees nothing of it; store customers' cards never reach these routes.
    const other = await resellerClient(server);
    assert.equal((await other.browser.get(`/v1/cards/${made.json.id}`, sandbox)).status, 404);
  });
});
