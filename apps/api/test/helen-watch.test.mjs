// Helen's watch: store customers and resellers scored on what BitoCard records (numbers topped up by many accounts,
// irregular names, generated addresses…) and read by Helen herself (her own 0 to 100 score and reasons), listed on
// Helen > Suspicious accounts; operations suspend, block (the address barred from signing up again) or delete in 24
// hours, each emailed to the person, dismiss, or undo.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, lastEmailCode, startApp } from './helpers.mjs';
import { fakeAi } from './fakes.mjs';

const { nameProblems, emailProblems, parseReview } = await import('../dist/helen/watch.js');

let server;
let ai;
let operations;
let support;
let prisma;
let watch;
let counter = 0;

function storeServer() {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `watch-${Date.now()}-${Math.random()}` } : {}),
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

async function customer(name, email = `watch.${(counter += 1)}.${Math.random().toString(36).slice(2, 6)}@example.com`) {
  const shopper = storeServer();
  const signup = await shopper.post('/v1/store/account/signup', { name, email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
  shopper.id = signup.json.customer.id;
  shopper.email = email;
  return shopper;
}

async function topsUp(shopper, phone) {
  const row = await prisma.customer.findUniqueOrThrow({ where: { id: shopper.id } });
  await prisma.recipientUse.create({ data: { phone, customerId: shopper.id, storeId: row.storeId } });
}

const outbox = async () => server.app.get((await import('../dist/notifications/email.service.js')).EmailService).outbox;

before(async () => {
  ai = await fakeAi();
  server = await startApp({ env: { ...ai.env, ANTHROPIC_API_KEY: 'good-anthropic-bitocard', HELEN_MODEL: 'anthropic:claude-sonnet-5-5', HELEN_EMBEDDINGS: 'none' } });
  operations = await adminClient(server, ['operations']);
  support = await adminClient(server, ['support']);
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  watch = server.app.get((await import('../dist/helen/watch.js')).HelenWatchService);
});

after(async () => {
  await server?.close();
  await ai?.close();
});

describe("Helen's watch", () => {
  test('irregular names and generated addresses are told apart from real ones; her answer is read strictly', () => {
    assert.deepEqual(nameProblems('Chidinma Okafor'), []);
    assert.deepEqual(nameProblems('Ngozi Nwankwo-Eze'), []);
    assert.ok(nameProblems('Aaaa Bbbb').includes('the same character three or more times in a row'));
    assert.ok(nameProblems('qwerty user').includes('keyboard run'));
    assert.ok(nameProblems('John123').includes('digits'));
    assert.ok(nameProblems('Xzkq Prt').length);
    assert.deepEqual(emailProblems('ada.obi@gmail.com'), []);
    assert.ok(emailProblems('user84736251@mail.com').length);
    assert.ok(emailProblems('xkqzptw@mail.com').length);
    assert.deepEqual(parseReview('Here: {"score": 88, "verdict": "fraud", "reasons": ["Keyboard name", "Number shared by 4 accounts"]}'), { score: 88, verdict: 'fraud', reasons: ['Keyboard name', 'Number shared by 4 accounts'] });
    assert.equal(parseReview('{"score": 140}'), null);
    assert.equal(parseReview('I think it is fine'), null);
  });

  test('accounts are scored and read by Helen, listed, and acted on with the person told; undone; deleted after 24 hours', async () => {
    const phone = '+2348039990001';
    const farmer = await customer('Qwerty Xxxx');
    const others = [await customer('Bola Ade'), await customer('Tunde Bello'), await customer('Kemi Ojo')];
    for (const shopper of [farmer, ...others]) await topsUp(shopper, phone);
    const real = await customer('Chidinma Okafor');

    ai.state.script = Array.from({ length: 10 }, () => ({ text: '{"score": 91, "verdict": "fraud", "reasons": ["A keyboard-mash name", "Tops up a number four accounts top up"]}' }));
    const report = await watch.run();
    assert.ok(report.candidates >= 4 && report.reviewed >= 1, JSON.stringify(report));

    const listed = await support.get('/v1/admin/helen/suspects');
    assert.equal(listed.status, 200);
    const row = listed.json.data.find(item => item.subject_id === farmer.id);
    assert.ok(row, 'the farmer is listed');
    assert.deepEqual(row.signals.map(item => item.code).sort(), ['crowded_number', 'irregular_name']);
    assert.equal(row.ai.score, 91);
    assert.equal(row.ai.verdict, 'fraud');
    assert.equal(row.account.email, farmer.email);
    assert.equal(row.account.link, `/storefront/customers/${farmer.id}`);
    assert.ok(!listed.json.data.some(item => item.subject_id === real.id), 'a real name with no signals is never a candidate');
    assert.ok(await prisma.notification.findFirst({ where: { type: 'admin.helen.suspects' } }));

    // Support reads; only operations act.
    assert.equal((await support.post(`/v1/admin/helen/suspects/${row.id}/action`, { action: 'block', reason: 'Farming spins' })).status, 403);

    // Block: suspended and signed out, its address barred from signing up again, the person emailed.
    const blocked = await operations.post(`/v1/admin/helen/suspects/${row.id}/action`, { action: 'block', reason: 'Farming spins with many accounts' });
    assert.equal(blocked.status, 200, JSON.stringify(blocked.json));
    assert.deepEqual([blocked.json.status, blocked.json.action, blocked.json.account.status], ['actioned', 'blocked', 'suspended']);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } })).status, 'disabled');
    assert.ok((await outbox()).some(item => item.to === farmer.email && /is blocked/.test(item.subject)));
    const again = await storeServer().post('/v1/store/account/signup', { name: 'Another Name', email: farmer.email.toUpperCase(), password: 'correct horse battery', country: 'NG' });
    assert.equal(again.json.error?.code, 'email_blocked', JSON.stringify(again.json));
    assert.equal((await operations.post(`/v1/admin/helen/suspects/${row.id}/action`, { action: 'suspend', reason: 'Less' })).json.error.code, 'suspect_actioned');

    // Undo: open again, the address free, the person told.
    const restored = await operations.post(`/v1/admin/helen/suspects/${row.id}/restore`, { reason: 'It was a family phone' });
    assert.equal(restored.status, 200, JSON.stringify(restored.json));
    assert.deepEqual([restored.json.status, restored.json.action], ['dismissed', null]);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } })).status, 'active');
    assert.equal(await prisma.blockedEmail.count(), 0);
    assert.ok((await outbox()).some(item => item.to === farmer.email && /open again/.test(item.subject)));

    // Delete in 24 hours: suspended now, warned with the time, deleted by the closures job once due.
    const deleting = await operations.post(`/v1/admin/helen/suspects/${row.id}/action`, { action: 'delete', reason: 'Confirmed farming' });
    assert.equal(deleting.status, 200, JSON.stringify(deleting.json));
    assert.equal(deleting.json.action, 'deletion');
    assert.ok(deleting.json.account.deletes_at);
    assert.ok((await outbox()).some(item => item.to === farmer.email && /deleted in 24 hours/.test(item.subject)));
    const closures = server.app.get((await import('../dist/email-domains/accounts.js')).EmailDomainAccountsService);
    await closures.run(new Date(Date.now() + 60 * 60 * 1000));
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } })).deletedAt, null, 'not before the 24 hours');
    await closures.run(new Date(Date.now() + 25 * 60 * 60 * 1000));
    const gone = await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } });
    assert.ok(gone.deletedAt);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'helen.account_deleted', targetId: farmer.id } }));
    // Admin deletions never show among accounts on blocked email domains.
    assert.ok(!(await support.get('/v1/admin/email-domains/accounts?status=closed')).json.data.some(item => item.subject_id === farmer.id));
    assert.equal((await operations.post(`/v1/admin/helen/suspects/${row.id}/restore`, { reason: 'Too late' })).json.error.code, 'account_closed');
  });

  test('dismissed accounts come back only when a score rises; the settings are operations’', async () => {
    const odd = await customer('Zzzz Kkkk', `xkqzptw${Date.now()}@example.com`);
    await watch.updateSettings(null, { min_score: 3 });
    ai.state.script = Array.from({ length: 10 }, () => ({ text: '{"score": 40, "verdict": "watch", "reasons": ["Odd name"]}' }));
    await watch.run();
    const row = (await support.get('/v1/admin/helen/suspects')).json.data.find(item => item.subject_id === odd.id);
    assert.ok(row);
    assert.equal((await operations.post(`/v1/admin/helen/suspects/${row.id}/dismiss`, { note: 'A real customer' })).json.status, 'dismissed');
    await watch.run();
    assert.equal((await support.get(`/v1/admin/helen/suspects/${row.id}`)).json.status, 'dismissed');

    const settings = await support.get('/v1/admin/helen/watch/settings');
    assert.deepEqual([settings.json.watch_enabled, settings.json.min_score, settings.json.ai_review, settings.json.ai_min_score, settings.json.ai_available], [true, 3, true, 70, true]);
    assert.equal((await support.put('/v1/admin/helen/watch/settings', { min_score: 8 })).status, 403);
    const changed = await operations.put('/v1/admin/helen/watch/settings', { min_score: 6, ai_min_score: 80, watch_enabled: false });
    assert.deepEqual([changed.status, changed.json.min_score, changed.json.ai_min_score, changed.json.watch_enabled], [200, 6, 80, false]);
    assert.deepEqual(await watch.run(), { skipped: 'watch_off' });
  });
});
