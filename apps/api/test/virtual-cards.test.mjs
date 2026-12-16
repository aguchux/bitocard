// Virtual cards, phase 1 (docs/BITOCARD_VIRTUAL_CARDS_PLAN.md): the sandbox issuer, the card ledger accounts, choosing
// an issuer, Bitnob's signed client and Test connection, and issuers' notifications (verified, stored sealed once,
// dispatched to their handler, kept when nothing handles them yet).
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminClient, fakeService, resellerClient, startApp } from './helpers.mjs';

let server;
let bitnob;
let prisma;
let ledger;
let issuers;
let webhooks;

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
  test('test mode always uses the sandbox issuer; live waits for Bitnob’s adapter', async () => {
    assert.equal(issuers.forNew('test').issuer.code, 'sandbox');
    assert.deepEqual(issuers.forNew('live'), { issuer: null, unavailable: 'issuer_adapter_not_built' });
    assert.equal(issuers.byCode('bitnob'), null);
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
    const body = JSON.stringify({ event: 'virtualcard.topup.completed', event_id: 'evt_unhandled_1', data: { card_id: 'card_1', reference: 'bc_vcf_x', card_number: '4111111111111111' } });
    assert.equal((await notify(body, '00')).status, 401);
    assert.equal((await fetch(`${server.base}/v1/webhooks/cards/bitnob`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);

    const first = await notify(body);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { received: true });
    assert.deepEqual(await (await notify(body)).json(), { received: true, duplicate: true });
    // The same event sent again with another body is still one event.
    const again = JSON.stringify({ event: 'virtualcard.topup.completed', event_id: 'evt_unhandled_1', data: { card_id: 'card_1' }, retried: true });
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
