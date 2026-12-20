// Helen's watch: store customers and resellers scored on what BitoCard records (numbers topped up by many accounts,
// irregular names, generated addresses…) and read by Helen herself (her own 0 to 100 score and reasons), listed on
// Helen > Suspicious accounts; she blocks each one at once (the address barred from signing up again), the person
// emailed, and operations review her reasons and unblock it or mark it for deletion in 24 hours.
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

  test('Helen blocks the accounts she lists at once and tells them; admins unblock or mark for deletion, deleted after 24 hours', async () => {
    const phone = '+2348039990001';
    const farmer = await customer('Qwerty Xxxx');
    const others = [await customer('Bola Ade'), await customer('Tunde Bello'), await customer('Kemi Ojo')];
    for (const shopper of [farmer, ...others]) await topsUp(shopper, phone);
    const real = await customer('Chidinma Okafor');

    // Helen reads each account: the made-up name looks like fraud, the others sharing the number do not.
    ai.state.respond = body =>
      JSON.stringify(body).includes('Qwerty Xxxx')
        ? { text: '{"score": 91, "verdict": "fraud", "reasons": ["A keyboard-mash name", "Tops up a number four accounts top up"]}' }
        : { text: '{"score": 25, "verdict": "clear", "reasons": ["A family number"]}' };
    const report = await watch.run();
    assert.deepEqual([report.candidates, report.reviewed, report.blocked], [4, 4, 1], JSON.stringify(report));

    // Blocked at once by Helen: shut out, the address barred, the person emailed, admins told.
    const listed = await support.get('/v1/admin/helen/suspects');
    assert.equal(listed.status, 200);
    const row = listed.json.data.find(item => item.subject_id === farmer.id);
    assert.ok(row, 'the farmer is listed');
    assert.deepEqual([row.status, row.action, row.account.status], ['open', 'blocked', 'blocked']);
    assert.deepEqual(row.signals.map(item => item.code).sort(), ['crowded_number', 'irregular_name']);
    assert.deepEqual([row.ai.score, row.ai.verdict], [91, 'fraud']);
    assert.match(row.note, /^Helen: /);
    assert.equal(row.account.link, `/storefront/customers/${farmer.id}`);
    assert.ok(!listed.json.data.some(item => item.subject_id === real.id), 'a real name with no signals is never a candidate');
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } })).status, 'disabled');
    assert.ok((await outbox()).some(item => item.to === farmer.email && /is blocked/.test(item.subject)));
    assert.ok(await prisma.notification.findFirst({ where: { type: 'admin.helen.suspects' } }));
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'helen.account_blocked', targetId: farmer.id, actorId: null } }));
    const again = await storeServer().post('/v1/store/account/signup', { name: 'Another Name', email: farmer.email.toUpperCase(), password: 'correct horse battery', country: 'NG' });
    assert.equal(again.json.error?.code, 'email_blocked', JSON.stringify(again.json));
    // Running again blocks nothing twice.
    assert.equal((await watch.run()).blocked, 0);

    // Support reads; only operations unblock or delete.
    assert.equal((await support.post(`/v1/admin/helen/suspects/${row.id}/unblock`, { reason: 'Looks fine' })).status, 403);

    // Unblocked: open again, the address free, the person told; not blocked again while the scores stay the same.
    const unblocked = await operations.post(`/v1/admin/helen/suspects/${row.id}/unblock`, { reason: 'It was a family phone' });
    assert.equal(unblocked.status, 200, JSON.stringify(unblocked.json));
    assert.deepEqual([unblocked.json.status, unblocked.json.action], ['dismissed', null]);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } })).status, 'active');
    assert.equal(await prisma.blockedEmail.count(), 0);
    assert.ok((await outbox()).some(item => item.to === farmer.email && /unblocked/.test(item.subject)));
    assert.equal((await operations.post(`/v1/admin/helen/suspects/${row.id}/delete`, { reason: 'Too late' })).json.error.code, 'suspect_not_blocked');
    await watch.run();
    assert.equal((await support.get(`/v1/admin/helen/suspects/${row.id}`)).json.status, 'dismissed');

    // A score above the one it was unblocked at: Helen blocks it again.
    await prisma.helenSuspect.update({ where: { id: row.id }, data: { dismissedScore: 2 } });
    await watch.run();
    assert.equal((await support.get(`/v1/admin/helen/suspects/${row.id}`)).json.action, 'blocked');

    // Marked for deletion after review: still blocked, warned with the time, deleted by the closures job once due.
    const deleting = await operations.post(`/v1/admin/helen/suspects/${row.id}/delete`, { reason: 'Confirmed farming' });
    assert.equal(deleting.status, 200, JSON.stringify(deleting.json));
    assert.deepEqual([deleting.json.status, deleting.json.action], ['actioned', 'deletion']);
    assert.ok(deleting.json.account.deletes_at);
    assert.ok((await outbox()).some(item => item.to === farmer.email && /deleted in 24 hours/.test(item.subject)));
    const closures = server.app.get((await import('../dist/email-domains/accounts.js')).EmailDomainAccountsService);
    await closures.run(new Date(Date.now() + 60 * 60 * 1000));
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } })).deletedAt, null, 'not before the 24 hours');
    await closures.run(new Date(Date.now() + 25 * 60 * 60 * 1000));
    assert.ok((await prisma.customer.findUniqueOrThrow({ where: { id: farmer.id } })).deletedAt);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'helen.account_deleted', targetId: farmer.id } }));
    assert.ok(!(await support.get('/v1/admin/email-domains/accounts?status=closed')).json.data.some(item => item.subject_id === farmer.id));
    assert.equal((await operations.post(`/v1/admin/helen/suspects/${row.id}/unblock`, { reason: 'Too late' })).json.error.code, 'account_closed');
  });

  test('an account flagged for fraud that holds money is blocked, its money moved to the fraud reserve and logged, and deleted at the next run', async () => {
    const ledger = server.app.get((await import('../dist/ledger/ledger.service.js')).LedgerService);
    const fund = (shopper, kind, currency, amount) =>
      ledger.post({
        mode: 'live',
        type: 'adjustment',
        reference: `test-fund:${shopper.id}:${kind}:${currency}`,
        description: 'Test funds',
        lines: [
          { account: { kind: 'adjustments', currency }, debit: amount },
          { account: { kind, currency, customerId: shopper.id }, credit: amount },
        ],
      });
    const balance = async (shopper, kind, currency) => (await prisma.ledgerAccount.findFirst({ where: { customerId: shopper.id, kind, currency, mode: 'live' } }))?.balanceMinor ?? 0n;
    // Scores alone would only watch these accounts: the money and the fraud flag decide.
    await prisma.helenSettings.update({ where: { id: 1 }, data: { minScore: 50, aiMinScore: 95, watchEnabled: true } });
    await prisma.helenSuspect.deleteMany({});

    const thief = await customer('Zzzz Qqqq');
    const linked = await customer('Amaka Eze');
    const poor = await customer('Xxxx Wwww');
    await fund(thief, 'customer_wallet', 'NGN', 500000n);
    await fund(thief, 'customer_wallet_held', 'USD', 2500n);
    await fund(linked, 'customer_wallet', 'NGN', 120000n);
    // Linked to fraud: it tops up a number already on the blocked list. Helen herself finds nothing wrong.
    await prisma.blockedRecipient.create({ data: { phone: '+2348039990077', reason: 'Fraud ring' } });
    await topsUp(linked, '+2348039990077');
    ai.state.respond = body =>
      /Zzzz Qqqq|Xxxx Wwww/.test(JSON.stringify(body)) ? { text: '{"score": 82, "verdict": "fraud", "reasons": ["A keyboard-mash name"]}' } : { text: '{"score": 10, "verdict": "clear", "reasons": ["Looks ordinary"]}' };

    const report = await watch.run();
    assert.equal(report.swept, 2, JSON.stringify(report));
    const rows = (await support.get('/v1/admin/helen/suspects?status=actioned')).json.data;
    const thiefRow = rows.find(item => item.subject_id === thief.id);
    const linkedRow = rows.find(item => item.subject_id === linked.id);
    assert.deepEqual([thiefRow.action, thiefRow.fraud], ['deletion', 'Helen’s verdict: fraud']);
    assert.match(linkedRow.fraud, /^Linked to fraud: Has or tops up a blocked number/);
    assert.deepEqual(thiefRow.withheld.map(item => [item.currency, item.amount, item.returned]).sort(), [['NGN', 500000, false], ['USD', 2500, false]]);
    // A fraud flag with nothing to take keeps the scores' rule: watched, not blocked.
    const poorRow = await prisma.helenSuspect.findFirst({ where: { subjectId: poor.id } });
    assert.equal(poorRow.status, 'watching');

    // The wallets are empty; the reserve holds it, one credit per currency with the email, name and details.
    assert.deepEqual([await balance(thief, 'customer_wallet', 'NGN'), await balance(thief, 'customer_wallet_held', 'USD')], [0n, 0n]);
    assert.equal((await prisma.ledgerAccount.findFirst({ where: { kind: 'fraud_reserve', mode: 'live', currency: 'NGN' } })).balanceMinor, 620000n);
    assert.equal((await support.get('/v1/admin/helen/reserve')).status, 403, 'support cannot read the log: it names people');
    const reserve = await operations.get('/v1/admin/helen/reserve');
    assert.equal(reserve.status, 200, JSON.stringify(reserve.json));
    assert.deepEqual(reserve.json.balances, [{ currency: 'NGN', balance: 620000 }, { currency: 'USD', balance: 2500 }]);
    const credit = reserve.json.data.find(item => item.subject_id === thief.id && item.currency === 'NGN');
    assert.deepEqual([credit.email, credit.account_name, credit.amount, credit.sources], [thief.email, 'Zzzz Qqqq', 500000, [{ kind: 'customer_wallet', amount: 500000 }]]);
    const full = await operations.get(`/v1/admin/helen/reserve/${credit.id}`);
    assert.equal(full.json.metadata.customer.email, thief.email);
    assert.ok(!JSON.stringify(full.json.metadata).match(/password|pin_hash|pinHash|passwordHash/i), 'no secrets in the snapshot');
    assert.equal((await operations.get(`/v1/admin/helen/reserve?q=${encodeURIComponent(thief.email)}`)).json.data.length, 2);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'helen.fraud_funds_reserved', targetId: thief.id } }));
    assert.ok((await outbox()).some(item => item.to === thief.email && /is closed/.test(item.subject)));
    assert.ok(await prisma.blockedEmail.count());
    // Running again moves nothing twice.
    assert.equal((await watch.run()).swept, 0);

    // Unblocked by an admin: the money comes back (a hold's money released to the wallet), the credits marked returned.
    const unblocked = await operations.post(`/v1/admin/helen/suspects/${linkedRow.id}/unblock`, { reason: 'Shared phone in a family' });
    assert.equal(unblocked.status, 200, JSON.stringify(unblocked.json));
    assert.equal(await balance(linked, 'customer_wallet', 'NGN'), 120000n);
    assert.ok(unblocked.json.withheld.every(item => item.returned));
    assert.equal((await prisma.ledgerAccount.findFirst({ where: { kind: 'fraud_reserve', mode: 'live', currency: 'NGN' } })).balanceMinor, 500000n);
    assert.equal((await ledger.check()).ok, true, 'the books still balance');

    // The next deletion run deletes the fraud account (no 24-hour wait: its money is already out).
    const closures = server.app.get((await import('../dist/email-domains/accounts.js')).EmailDomainAccountsService);
    await closures.run(new Date(Date.now() + 60 * 1000));
    assert.ok((await prisma.customer.findUniqueOrThrow({ where: { id: thief.id } })).deletedAt);
    // The log keeps who it was after the account is gone.
    assert.equal((await operations.get(`/v1/admin/helen/reserve/${credit.id}`)).json.email, thief.email);
    await prisma.helenSettings.update({ where: { id: 1 }, data: { minScore: 5, aiMinScore: 70 } });
  });

  test('an account an admin marks for deletion has its money moved to the fraud reserve, then is deleted at the next run; unblocking gives it back', async () => {
    const ledger = server.app.get((await import('../dist/ledger/ledger.service.js')).LedgerService);
    const closures = server.app.get((await import('../dist/email-domains/accounts.js')).EmailDomainAccountsService);
    const reserveBalance = async () => (await prisma.ledgerAccount.findFirst({ where: { kind: 'fraud_reserve', mode: 'live', currency: 'NGN' } }))?.balanceMinor ?? 0n;
    const wallet = async shopper => (await prisma.ledgerAccount.findFirst({ where: { customerId: shopper.id, kind: 'customer_wallet', currency: 'NGN', mode: 'live' } }))?.balanceMinor ?? 0n;
    const fund = (shopper, amount, n) =>
      ledger.post({
        mode: 'live',
        type: 'adjustment',
        reference: `test-fund:${shopper.id}:${n}`,
        description: 'Test funds',
        lines: [
          { account: { kind: 'adjustments', currency: 'NGN' }, debit: amount },
          { account: { kind: 'customer_wallet', currency: 'NGN', customerId: shopper.id }, credit: amount },
        ],
      });
    const suspect = await customer('Vvvv Pppp');
    ai.state.respond = body => (JSON.stringify(body).includes('Vvvv Pppp') ? { text: '{"score": 88, "verdict": "suspicious", "reasons": ["A keyboard-mash name"]}' } : { text: '{"score": 5, "verdict": "clear", "reasons": ["Fine"]}' });
    await watch.run();
    const row = await prisma.helenSuspect.findFirstOrThrow({ where: { subjectId: suspect.id } });
    assert.equal(row.action, 'blocked');
    await fund(suspect, 300000n, 1);
    const before = await reserveBalance();

    // Marked for deletion: once due, Helen moves the money and keeps it one run.
    assert.equal((await operations.post(`/v1/admin/helen/suspects/${row.id}/delete`, { reason: 'Confirmed farming' })).status, 200);
    await closures.run(new Date(Date.now() + 25 * 60 * 60 * 1000));
    assert.equal(await wallet(suspect), 0n);
    assert.equal((await reserveBalance()) - before, 300000n);
    const closure = await prisma.emailDomainClosure.findFirstOrThrow({ where: { subjectId: suspect.id } });
    assert.deepEqual([closure.source, closure.keptReason, closure.closedAt], ['admin', 'moved_to_reserve', null]);
    const credit = await prisma.fraudReserveCredit.findFirstOrThrow({ where: { closureId: closure.id } });
    assert.match(credit.reason, /marked for deletion by an admin: Confirmed farming/);

    // Unblocked before the next run: the deletion cancelled and the money back.
    const unblocked = await operations.post(`/v1/admin/helen/suspects/${row.id}/unblock`, { reason: 'Wrong person' });
    assert.equal(unblocked.status, 200, JSON.stringify(unblocked.json));
    assert.equal(await wallet(suspect), 300000n);
    assert.equal(await reserveBalance(), before);

    // Blocked and marked again: moved, then deleted at the next run.
    await prisma.helenSuspect.update({ where: { id: row.id }, data: { dismissedScore: 0, dismissedAiScore: 0 } });
    await watch.run();
    assert.equal((await prisma.helenSuspect.findUniqueOrThrow({ where: { id: row.id } })).action, 'blocked');
    assert.equal((await operations.post(`/v1/admin/helen/suspects/${row.id}/delete`, { reason: 'Confirmed farming' })).status, 200);
    await closures.run(new Date(Date.now() + 25 * 60 * 60 * 1000));
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: suspect.id } })).deletedAt, null);
    assert.equal(await wallet(suspect), 0n);
    await closures.run(new Date(Date.now() + 26 * 60 * 60 * 1000));
    assert.ok((await prisma.customer.findUniqueOrThrow({ where: { id: suspect.id } })).deletedAt);
    assert.equal((await reserveBalance()) - before, 300000n);
    assert.equal((await ledger.check()).ok, true);
  });

  test('the settings are operations’, and the watch off finds and blocks nothing', async () => {
    const settings = await support.get('/v1/admin/helen/watch/settings');
    assert.deepEqual([settings.json.watch_enabled, settings.json.min_score, settings.json.ai_review, settings.json.ai_min_score, settings.json.ai_available], [true, 5, true, 70, true]);
    assert.equal((await support.put('/v1/admin/helen/watch/settings', { min_score: 8 })).status, 403);
    const changed = await operations.put('/v1/admin/helen/watch/settings', { min_score: 6, ai_min_score: 80, watch_enabled: false });
    assert.deepEqual([changed.status, changed.json.min_score, changed.json.ai_min_score, changed.json.watch_enabled], [200, 6, 80, false]);
    assert.deepEqual(await watch.run(), { skipped: 'watch_off' });
  });
});
