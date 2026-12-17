// Virtual cards: Kora (Korapay) as a card issuer (KoraCardIssuer), against a fake of its merchant API that keeps state,
// its notifications, and that its full card numbers never leave the adapter outside its sandbox.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fakeService, startApp } from './helpers.mjs';

const { KoraClient, koraNotice, koraWebhookValid, koraCents } = await import('../dist/cards/issuers/kora.js');
const { KoraCardIssuer } = await import('../dist/cards/issuers/kora.issuer.js');
const { IssuerError } = await import('../dist/cards/issuers/issuer.js');

const secret = 'sk_test_kora_secret';
let kora;
const state = { holders: new Map(), cards: new Map(), events: new Map() };
const ok = (data, message = 'ok') => ({ body: { status: true, message, data } });
const refused = (status, message) => ({ status, body: { status: false, message, error: 'bad_request' } });

before(async () => {
  kora = await fakeService(({ method, url, headers, body }) => {
    if (headers.authorization !== `Bearer ${secret}`) return refused(401, 'Invalid authorization key');
    const [path] = url.split('?');
    if (method === 'POST' && path === '/api/v1/cardholders') {
      state.holders.set(body.reference, body);
      return ok({ reference: body.reference, status: body.last_name === 'Reject' ? 'rejected' : 'active', first_name: body.first_name });
    }
    let match = path.match(/^\/api\/v1\/cardholders\/([^/]+)$/);
    if (method === 'GET' && match) return state.holders.has(match[1]) ? ok({ reference: match[1], status: 'pending' }) : refused(404, 'Cardholder not found');
    if (method === 'GET' && path === '/api/v1/cards') return ok({ data: [...state.cards.values()].filter(card => card.status === 'active'), paging: { total_items: [...state.cards.values()].filter(card => card.status === 'active').length, page_size: 10, current: 1, count: 1 } });
    if (method === 'POST' && path === '/api/v1/cards') {
      if (state.cards.has(body.reference)) return refused(400, 'Reference already exists');
      const card = { reference: body.reference, type: 'virtual', first_six: '539983', last_four: '1234', pan: '5399830000001234', cvv: '123', brand: body.brand, expiry_month: '12', expiry_year: '29', currency: 'USD', balance: body.amount, status: 'pending' };
      state.cards.set(body.reference, card);
      state.events.set(body.reference, [{ reference: `evt_${body.reference}`, event: 'Creation', reason: null, date: new Date().toISOString() }]);
      return ok({ reference: card.reference, currency: 'USD', type: 'virtual', holder_name: 'Ada Obi', status: 'pending' }, 'Card creation pending');
    }
    match = path.match(/^\/api\/(?:v1|i)\/cards\/([^/]+)(\/[a-z]+)?$/);
    const card = match ? state.cards.get(decodeURIComponent(match[1])) : null;
    if (match && !card) return refused(404, 'Card not found');
    if (method === 'GET' && match && !match[2]) return ok(card);
    if (method === 'POST' && (match?.[2] === '/fund' || match?.[2] === '/withdraw')) {
      const sign = match[2] === '/fund' ? 1 : -1;
      card.balance = Math.round((card.balance + sign * body.amount) * 100) / 100;
      if (body.amount !== 7.77) state.events.get(card.reference).push({ reference: body.reference, event: match[2] === '/fund' ? 'Funding' : 'Withdrawal', reason: null });
      return ok({ card_reference: card.reference, transaction_reference: `KPY-${body.reference}`, amount: body.amount, fee: 0.5, currency: 'USD', type: match[2] === '/fund' ? 'card_funding' : 'card_withdrawal', status: 'processing' });
    }
    if (method === 'GET' && match?.[2] === '/events') return ok({ data: state.events.get(card.reference), paging: { total_items: state.events.get(card.reference).length, page_size: 50, current: 1 } });
    if (method === 'PATCH' && match?.[2] === '/status') {
      const next = body.action === 'suspend' ? 'suspended' : 'active';
      if (card.status === next) return refused(400, `Card is already ${next}`);
      card.status = next;
      return ok({ status: next });
    }
    if (method === 'PATCH' && match?.[2] === '/terminate') {
      if (card.status === 'terminated') return refused(400, 'Card already terminated');
      card.status = 'terminated';
      return ok({ status: 'terminated' });
    }
    return refused(404, 'Not found');
  });
});

after(async () => {
  await kora?.close();
});

const issuerFor = (environment = 'sandbox') => new KoraCardIssuer(new KoraClient(secret, kora.url), environment, 'visa');
const documents = {
  gender: 'female',
  selfieReference: 'selfie_1',
  identity: { type: 'nin', number: '12345678901', country: 'NG', imageBase64: 'aW1hZ2U=', frontReference: 'front_1', backReference: 'back_1' },
};
const person = {
  reference: 'bc_vch_1',
  firstName: 'Ada',
  lastName: 'Obi',
  email: 'ada@example.com',
  phone: '+2348031234567',
  dateOfBirth: '1990-01-02',
  country: 'NG',
  address: { line1: '1 Marina', city: 'Lagos', state: 'Lagos', postalCode: '101001', country: 'NG' },
  idType: 'bvn',
  idNumber: '22222222222',
  documents,
};

describe('Kora card issuer', () => {
  test('enrols with the BVN, photo ID and selfie references; refuses without documents, a BVN or a full address', async () => {
    const issuer = issuerFor();
    assert.equal(issuer.code, 'kora_sandbox');
    assert.deepEqual(await issuer.enrol(person), { id: 'bc_vch_1', status: 'approved', reason: null });
    const sent = kora.calls.findLast(call => call.url === '/api/v1/cardholders').body;
    assert.deepEqual(sent.country_identity, { type: 'bvn', number: '22222222222', country: 'NG' });
    assert.equal(sent.identity.type, 'nin');
    assert.equal(sent.identity.id_front_reference, 'front_1');
    assert.equal(sent.selfie_reference, 'selfie_1');
    assert.equal(sent.address.zip_code, '101001');
    const refusedWith = async (input, pattern) => {
      const error = await issuer.enrol(input).catch(failure => failure);
      assert.ok(error instanceof IssuerError && error.definite);
      assert.match(error.message, pattern);
    };
    await refusedWith({ ...person, documents: undefined }, /selfie/);
    await refusedWith({ ...person, idType: 'nin' }, /BVN/);
    await refusedWith({ ...person, address: { ...person.address, postalCode: null } }, /address/);
    assert.equal((await issuer.cardholder('bc_vch_1')).status, 'pending');
  });

  test('makes a card by our reference in dollars, pending until confirmed; never keeps its number or CVV', async () => {
    const issuer = issuerFor();
    const card = await issuer.createCard({ cardholderId: 'bc_vch_1', reference: 'bc_vc_1', nameOnCard: 'Ada Obi', amountMinor: 500n });
    assert.equal(card.id, 'bc_vc_1');
    assert.equal(card.status, 'creating');
    const sent = kora.calls.findLast(call => call.url === '/api/v1/cards').body;
    assert.deepEqual(sent, { currency: 'USD', amount: 5, card_holder_reference: 'bc_vch_1', reference: 'bc_vc_1', type: 'virtual', brand: 'visa' });
    state.cards.get('bc_vc_1').status = 'active';
    const read = await issuer.card('bc_vc_1');
    assert.equal(read.status, 'active');
    assert.equal(read.last4, '1234');
    assert.equal(read.expYear, 2029);
    assert.equal(read.balanceMinor, 500n);
    assert.doesNotMatch(JSON.stringify(read, (_key, value) => (typeof value === 'bigint' ? String(value) : value)), /5399830000001234|"123"/);
    assert.equal((await issuer.findCardByReference('bc_vc_1')).id, 'bc_vc_1');
    assert.equal(await issuer.findCardByReference('bc_vc_missing'), null);
  });

  test('loads and unloads in dollars with our reference, read back from the card’s events, else left waiting', async () => {
    const issuer = issuerFor();
    const load = await issuer.fund('bc_vc_1', 1050n, 'bc_vcf_1');
    assert.deepEqual(load, { id: 'KPY-bc_vcf_1', reference: 'bc_vcf_1', status: 'pending', feeMinor: 50n, reason: null });
    assert.equal(kora.calls.findLast(call => call.url === '/api/v1/cards/bc_vc_1/fund').body.amount, 10.5);
    assert.equal((await issuer.movement('bc_vc_1', 'bc_vcf_1')).status, 'succeeded');
    await issuer.unload('bc_vc_1', 777n, 'bc_vcu_1');
    assert.equal(await issuer.movement('bc_vc_1', 'bc_vcu_1'), null);
    assert.equal(koraCents('15.5'), 1550n);
    assert.equal(koraCents(null), null);
  });

  test('freezes and unfreezes (already so is not an error), and terminates once', async () => {
    const issuer = issuerFor();
    assert.equal((await issuer.freeze('bc_vc_1')).status, 'frozen');
    assert.equal((await issuer.freeze('bc_vc_1')).status, 'frozen');
    assert.equal(kora.calls.findLast(call => call.url === '/api/i/cards/bc_vc_1/status').body.action, 'suspend');
    assert.equal((await issuer.unfreeze('bc_vc_1')).status, 'active');
    assert.equal((await issuer.terminate('bc_vc_1', 'Closed by the holder')).status, 'terminated');
    assert.equal((await issuer.terminate('bc_vc_1', 'Again')).status, 'terminated');
  });

  test('details only in the sandbox (Kora’s test numbers); live refuses; no spending list, float, business cards or disputes', async () => {
    await issuerFor().createCard({ cardholderId: 'bc_vch_1', reference: 'bc_vc_2', nameOnCard: 'Ada Obi', amountMinor: null });
    const shown = await issuerFor().reveal('bc_vc_2');
    assert.equal(shown.kind, 'sandbox');
    assert.equal(shown.number, '5399830000001234');
    const live = await issuerFor('live').reveal('bc_vc_2').catch(error => error);
    assert.ok(live instanceof IssuerError && live.definite);
    assert.deepEqual(await issuerFor().transactions('bc_vc_2', null), []);
    assert.equal(await issuerFor().float(), null);
    assert.ok((await issuerFor().enrolBusiness().catch(error => error)).definite);
    assert.ok((await issuerFor().fileDispute().catch(error => error)).definite);
  });

  test('a refused key is a clear refusal', async () => {
    const error = await new KoraCardIssuer(new KoraClient('sk_test_wrong', kora.url), 'sandbox').card('bc_vc_1').catch(failure => failure);
    assert.ok(error instanceof IssuerError && error.definite);
    assert.equal(error.status, 401);
  });
});

describe('Kora notifications', () => {
  const sign = data => createHmac('sha256', secret).update(JSON.stringify(data)).digest('hex');

  test('signed over the data object with the secret key; anything else is refused', () => {
    const data = { reference: 'bc_vcf_9', card_reference: 'bc_vc_1', amount: 10, fee: 0.5, status: 'success' };
    const body = Buffer.from(JSON.stringify({ event: 'issuing.card_funding.success', data }));
    assert.equal(koraWebhookValid(secret, body, sign(data)), true);
    assert.equal(koraWebhookValid(secret, body, sign({ ...data, amount: 11 })), false);
    assert.equal(koraWebhookValid(undefined, body, sign(data)), false);
    assert.equal(koraWebhookValid(secret, Buffer.from('not json'), sign(data)), false);
  });

  test('names the card and the movement; card events name the card by its reference', () => {
    assert.deepEqual(koraNotice({ event: 'issuing.card_funding.success', data: { reference: 'bc_vcf_9', card_reference: 'bc_vc_1' } }), {
      eventType: 'issuing.card_funding.success',
      eventId: 'issuing.card_funding.success:bc_vcf_9',
      issuerCardId: 'bc_vc_1',
      reference: 'bc_vcf_9',
    });
    const created = koraNotice({ event: 'issuing.card_creation.success', data: { reference: 'bc_vc_1', status: 'active', last_four: '1234' } });
    assert.equal(created.issuerCardId, 'bc_vc_1');
    assert.equal(created.reference, null);
  });

  describe('through the API', () => {
    let server;
    before(async () => {
      server = await startApp({ env: { KORA_SECRET_KEY: secret, KORA_API_URL: kora.url, KORA_SANDBOX: 'on' } });
    });
    after(async () => {
      await server?.close();
    });

    test('stored as the sandbox’s; a wrong signature is refused; Kora makes no new cards yet', async () => {
      const data = { reference: 'bc_vcf_10', card_reference: 'bc_vc_1', amount: 10, status: 'success' };
      const body = JSON.stringify({ event: 'issuing.card_funding.success', data });
      const post = signature => fetch(`${server.base}/v1/webhooks/cards/kora`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-korapay-signature': signature }, body });
      assert.equal((await post('0'.repeat(64))).status, 401);
      assert.equal((await post(sign(data))).status, 200);
      const prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
      const row = await prisma.cardWebhook.findFirst({ where: { eventId: 'issuing.card_funding.success:bc_vcf_10' } });
      assert.equal(row.issuer, 'kora_sandbox');
      assert.equal(row.issuerCardId, 'bc_vc_1');
      assert.doesNotMatch(row.bodyEncrypted, /bc_vcf_10/);
      const issuers = server.app.get((await import('../dist/cards/card-issuers.js')).CardIssuers);
      assert.equal(issuers.byCode('kora_sandbox').code, 'kora_sandbox');
      assert.equal(issuers.byCode('kora'), null);
      assert.equal(issuers.forNew('test').issuer.code, 'sandbox');
    });
  });
});
