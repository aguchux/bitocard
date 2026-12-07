// BitoCard's own human check: a code of random characters drawn as a picture, typed for a one-time token that signing in
// and up needs where admins ask for it; every code, use and refusal tracked for admins.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, client, lastEmailCode, startApp } from './helpers.mjs';

let server;
let operations;
let support;
let prisma;
const password = 'correct horse battery';

const post = (path, body, headers = {}) =>
  fetch(`${server.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': `h-${Date.now()}-${Math.random()}`, ...headers }, body: JSON.stringify(body) }).then(async res => ({
    status: res.status,
    json: await res.json().catch(() => null),
  }));

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function solve(surface) {
  const started = await post('/v1/human/challenges', { surface });
  assert.equal(started.status, 201, JSON.stringify(started.json));
  const { answerCode } = await prisma.humanChallenge.findUniqueOrThrow({ where: { id: started.json.id } });
  await wait(850);
  // Typed in lower case with a space: still the code.
  const solved = await post(`/v1/human/challenges/${started.json.id}/verify`, { code: ` ${answerCode.slice(0, 2).toLowerCase()} ${answerCode.slice(2)}` });
  assert.equal(solved.json.passed, true, JSON.stringify(solved.json));
  return solved.json.token;
}

before(async () => {
  server = await startApp({ humanCheck: true });
  operations = await adminClient(server, ['operations']);
  support = await adminClient(server, ['support']);
  const { PrismaService } = await import('../dist/database/prisma.service.js');
  prisma = server.app.get(PrismaService);
});

after(async () => {
  await server?.close();
});

describe('human check', () => {
  test('the code is a picture whose characters are never sent; typing them passes, anything else fails', async () => {
    const state = await fetch(`${server.base}/v1/human`).then(res => res.json());
    assert.deepEqual([state.customer_signin, state.reseller_signup], [true, true]);

    const started = await post('/v1/human/challenges', { surface: 'customer_signin' });
    assert.equal(started.status, 201);
    assert.match(started.json.image, /^data:image\/png;base64,iVBORw0KGgo/);
    assert.deepEqual([started.json.width, started.json.height, started.json.length, started.json.attempts_left], [240, 80, 5, 3]);
    const row = await prisma.humanChallenge.findUniqueOrThrow({ where: { id: started.json.id } });
    assert.match(row.answerCode, /^[ACDEFHJKMNPRTWXY345679]{5}$/);
    assert.ok(!JSON.stringify(started.json).includes(row.answerCode), 'the code is not in the reply');

    // The right code at once (a machine's speed), then a wrong one, then another: three tries, then a new code.
    const quick = await post(`/v1/human/challenges/${row.id}/verify`, { code: row.answerCode });
    assert.deepEqual([quick.json.passed, quick.json.retry, quick.json.attempts_left], [false, true, 2]);
    await wait(850);
    const wrong = await post(`/v1/human/challenges/${row.id}/verify`, { code: 'AAAAA' === row.answerCode ? 'CCCCC' : 'AAAAA' });
    assert.deepEqual([wrong.json.passed, wrong.json.attempts_left], [false, 1]);
    const third = await post(`/v1/human/challenges/${row.id}/verify`, { code: '33333' === row.answerCode ? '44444' : '33333' });
    assert.deepEqual([third.json.passed, third.json.retry], [false, false], 'three tries, then a new code');
    const after = await post(`/v1/human/challenges/${row.id}/verify`, { code: row.answerCode });
    assert.equal(after.json.passed, false);
    assert.ok(await prisma.humanCheckEvent.findFirst({ where: { challengeId: row.id, kind: 'locked' } }));
    assert.ok(await prisma.humanCheckEvent.findFirst({ where: { challengeId: row.id, kind: 'failed', detail: 'too_fast' } }));
    assert.equal((await post(`/v1/human/challenges/${row.id}/verify`, { x: 10, trace: [] })).status, 400, 'the old sliding answer is refused');
  });

  test('sign-in and sign-up need a fresh token for their surface, used once; the app passes while exempt', async () => {
    const email = `human-${Date.now()}@example.com`;
    const missing = await post('/v1/store/account/signup', { name: 'Ada Obi', email, password, country: 'NG' });
    assert.equal(missing.json.error.code, 'human_check_required');

    const wrongSurface = await solve('reseller_signin');
    assert.equal((await post('/v1/store/account/signup', { name: 'Ada Obi', email, password, country: 'NG', human_token: wrongSurface })).json.error.code, 'human_check_required');

    const token = await solve('customer_signup');
    const signedUp = await post('/v1/store/account/signup', { name: 'Ada Obi', email, password, country: 'NG', human_token: token });
    assert.equal(signedUp.status, 201, JSON.stringify(signedUp.json));
    assert.equal((await post('/v1/store/account/signin', { email, password, human_token: token })).json.error.code, 'human_check_required', 'used once');
    assert.equal((await post('/v1/store/account/signin', { email, password, human_token: await solve('customer_signin') })).status, 200);

    // BitoCard's app has no puzzle yet: it passes while exempt, and not once the exemption is off.
    assert.equal((await post('/v1/store/account/signin', { email, password }, { 'bitocard-app': 'android/1.4.0' })).status, 200);
    assert.equal((await support.put('/v1/admin/human-check/settings', { app_exempt: false })).status, 403, 'operations only');
    assert.equal((await operations.put('/v1/admin/human-check/settings', { app_exempt: false })).json.app_exempt, false);
    assert.equal((await post('/v1/store/account/signin', { email, password }, { 'bitocard-app': 'android/1.4.0' })).json.error.code, 'human_check_required');

    // Resellers: the email code and sign-in ask for it; finishing sign-up with a confirmed email does not.
    const reseller = `seller-${Date.now()}@example.com`;
    assert.equal((await post('/v1/auth/signup/email', { email: reseller })).json.error.code, 'human_check_required');
    assert.equal((await post('/v1/auth/signup/email', { email: reseller, human_token: await solve('reseller_signup') })).status, 202);
    const code = await lastEmailCode(server.app, reseller);
    const verified = await post('/v1/auth/signup/email/verify', { email: reseller, code });
    const browser = client(server.base, { autoIdempotency: true });
    const made = await browser.post('/v1/auth/signup', { name: 'Ada Obi', email: reseller, password, country: 'NG', business_name: 'Ada Digital', signup_token: verified.json.signup_token });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal((await post('/v1/auth/signin', { identifier: reseller, password })).json.error.code, 'human_check_required');
    assert.equal((await post('/v1/auth/signin', { identifier: reseller, password, human_token: await solve('reseller_signin') })).status, 200);

    // Switched off for a surface, it is not asked.
    await operations.put('/v1/admin/human-check/settings', { reseller_signin: false });
    assert.equal((await post('/v1/auth/signin', { identifier: reseller, password })).status, 200);
  });

  test('admins see everything the check saw: counts, pass rate, suspicious addresses and events', async () => {
    const report = await support.get('/v1/admin/human-check/report?hours=24');
    assert.equal(report.status, 200, JSON.stringify(report.json));
    const { counts } = report.json;
    assert.ok(counts.issued >= 6 && counts.passed >= 5 && counts.locked >= 1 && counts.missing >= 3 && counts.used >= 4 && counts.app_exempt >= 1);
    assert.ok(counts.pass_rate > 0 && counts.pass_rate < 100);
    assert.ok(report.json.suspicious_addresses.length >= 1);
    const missing = await support.get('/v1/admin/human-check/report?kind=missing');
    assert.ok(missing.json.events.every(event => event.kind === 'missing') && missing.json.events.some(event => event.email?.startsWith('human-')));
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'human_check.settings_changed' } }));
  });
});
