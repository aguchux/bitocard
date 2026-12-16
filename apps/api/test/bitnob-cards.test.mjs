// Virtual cards phase 6b: Bitnob as a card issuer (BitnobCardIssuer), against a fake of its Business API that keeps
// state, and test mode using Bitnob's sandbox while its Sandbox switch is on.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fakeService, startApp } from './helpers.mjs';

const { BitnobClient } = await import('../dist/cards/issuers/bitnob.js');
const { BitnobCardIssuer, linkParents } = await import('../dist/cards/issuers/bitnob.issuer.js');
const { IssuerError } = await import('../dist/cards/issuers/issuer.js');

let bitnob;
const state = { customers: new Map(), cards: new Map(), transactions: [], secure: null, key: null };
const ok = data => ({ body: { success: true, message: 'ok', data, timestamp: new Date().toISOString() } });
const problem = (status, code, detail) => ({ status, body: { type: `https://api.bitnob.com/errors/${code}`, title: code, status, code, detail, request_id: 'req_1' } });

before(async () => {
  bitnob = await fakeService(({ method, url, headers, raw, body }) => {
    const expected = createHmac('sha256', 'bitnob-secret').update(`${headers['x-auth-client']}:${headers['x-auth-timestamp']}:${headers['x-auth-nonce']}:${raw.toString('utf8')}`).digest('hex');
    if (headers['x-auth-signature'] !== expected) return problem(401, 'UNAUTHORIZED', 'Invalid HMAC signature');
    const [path, query = ''] = url.split('?');
    const params = new URLSearchParams(query);
    if (method === 'POST' && path === '/api/cards/encryption-key') {
      if (!/^-----BEGIN PUBLIC KEY-----/.test(body.public_key_pem ?? '')) return problem(400, 'BAD_REQUEST', 'Invalid PEM format');
      state.key = body.public_key_pem;
      return ok({ message: 'Encryption key registered successfully', success: true });
    }
    if (method === 'POST' && path === '/api/cards/kyc') {
      const id = `cus_${state.customers.size + 1}`;
      const status = body.customer.last_name === 'Reject' ? 'rejected' : 'approved';
      state.customers.set(id, status);
      return ok({ customer_id: id, normalized_status: status, status: status === 'rejected' ? 'denied' : 'approved', completion_link: '' });
    }
    let match = path.match(/^\/api\/cards\/kyc\/([^/]+)$/);
    if (method === 'GET' && match) return ok({ customer_id: match[1], normalized_status: 'rejected', status: 'denied', reason: 'RETRY: UNSATISFACTORY_PHOTOS' });
    if (method === 'POST' && path === '/api/cards') {
      if ([...state.cards.values()].some(card => card.reference === body.reference)) return problem(409, 'ALREADY_EXISTS', 'A card with reference already exists');
      const card = { id: `card_${state.cards.size + 1}`, reference: body.reference, status: 'pending', created_status: 'processing', card_brand: 'visa', last_four_digit: '4242', balance_amount: '0' };
      state.cards.set(card.id, card);
      return { status: 201, ...ok({ card }) };
    }
    if (method === 'GET' && path === '/api/cards') return ok({ cards: [...state.cards.values()].filter(card => card.reference.startsWith(params.get('reference') ?? '')), page_info: { has_next_page: false } });
    match = path.match(/^\/api\/cards\/([^/]+)(\/[a-z]+)?$/);
    const card = match ? state.cards.get(match[1]) : null;
    if (match && !card) return problem(404, 'NOT_FOUND', 'Card not found');
    if (method === 'GET' && match && !match[2]) return ok({ card });
    if (method === 'POST' && match?.[2] === '/balance') {
      const micro = BigInt(body.amount);
      card.balance_amount = String(BigInt(card.balance_amount) + (body.type === 'fund' ? micro : -micro));
      const transaction = { id: `tx_${state.transactions.length + 1}`, card_id: card.id, type: body.type === 'fund' ? 'funding' : 'withdrawal', status: body.amount === 7_770_000 ? 'processing' : 'completed', amount: String(body.amount), reference: body.reference, fee_amount: '1000000' };
      state.transactions.push(transaction);
      return ok({ success: transaction.status === 'completed', transaction });
    }
    if (method === 'POST' && match?.[2] === '/status') {
      if (card.status === body.status) return problem(400, 'VALIDATION_ERROR', `Card is already ${body.status}`);
      card.status = body.status;
      return ok({ card, success: true });
    }
    if (method === 'DELETE' && match && !match[2]) {
      card.status = 'pending_termination';
      return ok({ success: false, transaction: { type: 'termination', reference: 'CARD_TERMN_1' } });
    }
    if (method === 'GET' && match?.[2] === '/secure') return ok({ details: state.secure });
    if (method === 'GET' && match?.[2] === '/transactions') {
      const reference = params.get('reference');
      return ok({ transactions: state.transactions.filter(item => item.card_id === card.id && (!reference || item.reference === reference)), page_info: { has_next_page: false } });
    }
    return problem(404, 'NOT_FOUND', 'Not found');
  });
});

after(async () => {
  await bitnob?.close();
});

const issuerFor = (environment = 'sandbox') => new BitnobCardIssuer(new BitnobClient('bitnob-client', 'bitnob-secret', bitnob.url), environment, 'prepaid');
const person = {
  reference: 'bc_vch_1',
  firstName: 'Ada',
  lastName: 'Obi',
  email: 'ada@example.com',
  phone: '+2348031234567',
  dateOfBirth: '1990-01-02',
  country: 'NG',
  address: { line1: '1 Marina', city: 'Lagos', state: 'Lagos', postalCode: null, country: 'NG' },
  idType: 'bvn',
  idNumber: '22222222222',
  profile: { occupation: 'Engineer', employmentStatus: 'employed', accountPurpose: 'Online subscriptions', annualIncome: '5000000', expectedMonthlyVolume: '200' },
};

describe('Bitnob card issuer', () => {
  test('enrols with a BVN, its alpha-3 country, dial code and profile; refuses other IDs and a missing profile', async () => {
    const issuer = issuerFor();
    assert.equal(issuer.code, 'bitnob_sandbox');
    const holder = await issuer.enrol(person);
    assert.deepEqual(holder, { id: 'cus_1', status: 'approved', reason: null });
    const sent = bitnob.calls.findLast(call => call.url === '/api/cards/kyc').body;
    assert.equal(sent.customer.country, 'NGA');
    assert.equal(sent.customer.dial_code, '+234');
    assert.equal(sent.customer.phone_number, '8031234567');
    assert.equal(sent.employment_status, 'employed');
    assert.equal(sent.terms_of_service_accepted, true);
    await assert.rejects(issuer.enrol({ ...person, idType: 'passport' }), error => error instanceof IssuerError && error.definite);
    await assert.rejects(issuer.enrol({ ...person, profile: undefined }), error => error instanceof IssuerError && error.definite && /occupation/.test(error.message));
    const refused = await issuer.enrol({ ...person, lastName: 'Reject' });
    assert.equal(refused.status, 'rejected');
    const readBack = await issuer.cardholder('cus_9');
    assert.deepEqual(readBack, { id: 'cus_9', status: 'rejected', reason: 'RETRY: UNSATISFACTORY_PHOTOS' });
    await assert.rejects(issuer.enrolBusiness({ reference: 'bc_vch_2', businessName: 'Acme', registrationNumber: null, email: 'a@b.c', phone: null, country: 'NG', address: null }), error => error.definite);
  });

  test('makes a card pending until confirmed, finds it by reference, and a reused reference is unclear', async () => {
    const issuer = issuerFor();
    const card = await issuer.createCard({ cardholderId: 'cus_1', reference: 'bc_vc_abc', nameOnCard: 'ADA OBI', amountMinor: null });
    assert.equal(card.status, 'creating');
    assert.equal(card.last4, '4242');
    assert.equal(bitnob.calls.findLast(call => call.url === '/api/cards').body.amount, undefined);
    await assert.rejects(issuer.createCard({ cardholderId: 'cus_1', reference: 'bc_vc_abc', nameOnCard: 'ADA OBI', amountMinor: null }), error => error instanceof IssuerError && !error.definite);
    const found = await issuer.findCardByReference('bc_vc_abc');
    assert.equal(found.id, card.id);
    assert.equal(await issuer.findCardByReference('bc_vc_none'), null);
    state.cards.get(card.id).status = 'active';
    assert.equal((await issuer.card(card.id)).status, 'active');
  });

  test('loads and unloads in micro-dollars with our reference, read back by it', async () => {
    const issuer = issuerFor();
    const loaded = await issuer.fund('card_1', 2500n, 'bc_vcf_1');
    assert.equal(loaded.status, 'succeeded');
    assert.equal(loaded.feeMinor, 100n);
    assert.equal(bitnob.calls.findLast(call => call.url === '/api/cards/card_1/balance').body.amount, 25_000_000);
    assert.equal((await issuer.card('card_1')).balanceMinor, 2500n);
    const slow = await issuer.fund('card_1', 777n, 'bc_vcf_2');
    assert.equal(slow.status, 'pending');
    assert.equal((await issuer.movement('card_1', 'bc_vcf_2')).status, 'pending');
    assert.equal(await issuer.movement('card_1', 'bc_vcf_missing'), null);
    const unloaded = await issuer.unload('card_1', 500n, 'bc_vcu_1');
    assert.equal(unloaded.status, 'succeeded');
  });

  test('freezes and unfreezes (already so is not an error), and closing reads as terminating', async () => {
    const issuer = issuerFor();
    assert.equal((await issuer.freeze('card_1')).status, 'frozen');
    assert.equal((await issuer.freeze('card_1')).status, 'frozen');
    assert.equal((await issuer.unfreeze('card_1')).status, 'active');
    assert.equal((await issuer.terminate('card_1', 'Closed by the cardholder')).status, 'terminating');
  });

  test('shows details only through the secure page; sandbox numbers only in the sandbox', async () => {
    state.cards.set('card_9', { id: 'card_9', reference: 'bc_vc_9', status: 'active', balance_amount: '0' });
    state.secure = { card_id: 'card_9', card_number: '', cvv: '', secure_view_url: 'https://secure.bitnob.com/v/abc', secure_view_expires_at: new Date(Date.now() + 60_000).toISOString() };
    const token = await issuerFor('live').reveal('card_9');
    assert.equal(token.kind, 'secure_view_url');
    assert.equal(token.url, 'https://secure.bitnob.com/v/abc');
    state.secure = { card_id: 'card_9', card_number: '4111111111111111', cvv: '123', expiry_month: '01', expiry_year: '2029' };
    const sandbox = await issuerFor('sandbox').reveal('card_9');
    assert.equal(sandbox.kind, 'sandbox');
    await assert.rejects(issuerFor('live').reveal('card_9'), error => error instanceof IssuerError && error.definite && !error.message.includes('4111'));
  });

  test('maps spending and pairs settlements with their authorisation; skips loads; disputes are refused clearly', async () => {
    const issuer = issuerFor();
    state.cards.set('card_5', { id: 'card_5', reference: 'bc_vc_5', status: 'active', balance_amount: '0' });
    const at = minutes => new Date(Date.UTC(2026, 11, 16, 10, minutes)).toISOString();
    state.transactions.push(
      { id: 't1', card_id: 'card_5', type: 'funding', status: 'completed', amount: '10000000', reference: 'r1', transaction_date: at(0) },
      { id: 't2', card_id: 'card_5', type: 'authorization', status: 'completed', amount: '4500000', merchant_name: 'Netflix', merchant_mcc: '4899', merchant_country: 'US', reference: 'r2', transaction_date: at(1) },
      { id: 't3', card_id: 'card_5', type: 'settlement', status: 'completed', amount: '4500000', merchant_name: 'Netflix', reference: 'r3', transaction_date: at(5) },
      { id: 't4', card_id: 'card_5', type: 'authorization_declined', status: 'declined', amount: '9000000', merchant_name: 'Shop', failure_reason: 'Insufficient balance', reference: 'r4', transaction_date: at(6) },
      { id: 't5', card_id: 'card_5', type: 'refund_settled', status: 'completed', amount: '1000000', merchant_name: 'Netflix', reference: 'r5', transaction_date: at(7) },
    );
    const list = await issuer.transactions('card_5', null);
    assert.deepEqual(
      list.map(item => [item.id, item.kind, item.status, item.amountMinor, item.parentId]),
      [
        ['t2', 'authorisation', 'pending', 450n, null],
        ['t3', 'settlement', 'settled', 450n, 't2'],
        ['t4', 'decline', 'declined', 900n, null],
        ['t5', 'refund', 'settled', 100n, null],
      ],
    );
    assert.equal(list[0].mcc, '4899');
    assert.equal(list[2].declineReason, 'Insufficient balance');
    await assert.rejects(issuer.fileDispute(), error => error.definite);
    assert.equal(linkParents([]).length, 0);
  });
});

describe('test mode on Bitnob’s sandbox', () => {
  let server;
  before(async () => {
    server = await startApp({ env: { BITNOB_CLIENT_ID: 'bitnob-client', BITNOB_CLIENT_SECRET: 'bitnob-secret', BITNOB_WEBHOOK_SECRET: 'bitnob-webhook-secret', BITNOB_API_URL: bitnob.url, BITNOB_SANDBOX: 'on' } });
  });
  after(async () => {
    await server?.close();
  });

  test('people’s test cards go to Bitnob’s sandbox, business cards stay on BitoCard’s, live stays closed', async () => {
    const issuers = server.app.get((await import('../dist/cards/card-issuers.js')).CardIssuers);
    assert.equal(issuers.forNew('test').issuer.code, 'bitnob_sandbox');
    assert.equal(issuers.forNew('test', { business: true }).issuer.code, 'sandbox');
    assert.equal(issuers.forNew('live').unavailable, 'issuer_in_sandbox');
    assert.equal(issuers.byCode('bitnob_sandbox').code, 'bitnob_sandbox');
    assert.equal(issuers.byCode('bitnob'), null);
    const programs = server.app.get((await import('../dist/cards/card-programs.js')).CardProgramsService);
    assert.equal((await programs.resolve('bitnob_sandbox', 'NG', 'test')).enabled, true);
  });

  test('the card details key: only the public half goes to Bitnob, nothing private is kept, and it is audited', async () => {
    const keys = server.app.get((await import('../dist/cards/card-issuer-key.js')).CardIssuerKeyService);
    const before = await keys.status();
    assert.equal(before.registered, false);
    assert.equal(before.environment, 'sandbox');
    assert.equal(before.ready_for_live, false);
    assert.equal(before.problems.length, 2);
    const after = await keys.register(null, 'Sandbox first');
    assert.equal(after.registered, true);
    assert.match(after.fingerprint, /^[0-9a-f]{64}$/);
    assert.match(state.key, /^-----BEGIN PUBLIC KEY-----/);
    const sent = bitnob.calls.filter(call => call.url === '/api/cards/encryption-key');
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0].raw.toString('utf8'), /PRIVATE/);
    // Still not ready for live: plain prepaid has no secure page.
    assert.equal(after.ready_for_live, false);
    assert.deepEqual(after.problems.length, 1);
    const prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'card.issuer_key_registered' } });
    assert.equal(audit.after.environment, 'sandbox');
    assert.doesNotMatch(JSON.stringify(audit), /PRIVATE|BEGIN/);
  });

  test('its notifications are stored as the sandbox’s, and KYC outcomes name the cardholder', async () => {
    const body = Buffer.from(JSON.stringify({ event_id: 'evt_kyc_1', event: 'virtualcard.user.kyc.complete', data: { customerId: 'cus_77', kycPassed: true } }));
    const signature = createHmac('sha512', 'bitnob-webhook-secret').update(body).digest('hex');
    const response = await fetch(`${server.base}/v1/webhooks/cards/bitnob`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bitnob-signature': signature }, body });
    assert.equal(response.status, 200);
    const prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
    const row = await prisma.cardWebhook.findFirst({ where: { eventId: 'evt_kyc_1' } });
    assert.equal(row.issuer, 'bitnob_sandbox');
    assert.equal(row.issuerCardId, 'cus_77');
  });
});
