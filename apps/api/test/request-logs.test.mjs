// SHQ's API logs: every sandbox call made with an API key is recorded (what was sent and answered, how long it took, why
// it failed), with secrets redacted, explained, traced to what followed (the order, its events), counted on the
// Developers overview and the home dashboard's insights, and kept 30 days. Live calls are never recorded.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, resellerClient, startApp } from './helpers.mjs';

let server;
let prisma;
let wallets;
let product;
let reseller;
let secret;

const sandbox = { 'bitocard-mode': 'test' };

/** Calls the API with the sandbox key, as a reseller's own system would. */
async function call(method, path, body, { key = secret, idempotencyKey } = {}) {
  const headers = { authorization: `Bearer ${key}`, 'user-agent': 'reseller-backend/1.0' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method === 'POST') headers['idempotency-key'] = idempotencyKey ?? crypto.randomUUID();
  const response = await fetch(`${server.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, json: await response.json(), requestId: response.headers.get('request-id') };
}

/** Logs are written after the response is sent: waits until the reseller has `count` of them. */
async function logged(count, resellerId = reseller.resellerId) {
  for (let tries = 0; tries < 100; tries += 1) {
    if ((await prisma.apiRequestLog.count({ where: { resellerId } })) >= count) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail(`expected ${count} logged calls`);
}

before(async () => {
  server = await startApp();
  const admin = await adminClient(server);
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  wallets = server.app.get((await import('../dist/ledger/wallet.service.js')).WalletService);
  for (const source of ['open_exchange_rates', 'flutterwave']) {
    await prisma.exchangeRate.create({ data: { currency: 'NGN', source, unitsPerUsd: 1500, fetchedAt: new Date(Date.now() + 3600_000) } });
  }
  await prisma.countryCategory.upsert({
    where: { countryCode_category: { countryCode: 'NG', category: 'software' } },
    create: { countryCode: 'NG', category: 'software', enabled: true },
    update: { enabled: true },
  });
  const created = await admin.post('/v1/admin/stock', {
    category: 'software',
    brand: 'Microsoft',
    duration_months: 12,
    title: 'Logged Suite',
    description: 'One PC.',
    redeem_instructions: 'Sign in and enter the key.',
    currency: 'USD',
    face_value: 2999,
    cost: 1500,
    listed: true,
    codes: [{ code: 'LOGGED-KEY-0001' }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  product = created.json.product;

  reseller = await resellerClient(server);
  await prisma.reseller.update({ where: { id: reseller.resellerId }, data: { status: 'active', verifiedAt: new Date() } });
  for (const mode of ['live', 'test']) await wallets.adjust(null, { resellerId: reseller.resellerId, mode, balance: 'funding', amount: 500_000_000, reason: 'Test funding' });
  const key = await reseller.browser.post('/v1/api-keys', { name: 'Backend', mode: 'test' });
  assert.equal(key.status, 201, JSON.stringify(key.json));
  secret = key.json.secret;
});

after(() => server?.close());

describe('sandbox API logs', () => {
  test('records each call, explains failures, redacts secrets and traces an order to what followed', async () => {
    const read = await call('GET', '/v1/catalogue/products');
    assert.equal(read.status, 200);
    const missing = await call('POST', '/v1/quotes', { face_value: 2999 });
    assert.equal(missing.status, 400);
    const quote = await call('POST', '/v1/quotes', { product_id: product.id, face_value: 2999, recipient: { email: 'buyer@example.com' } });
    assert.equal(quote.status, 201, JSON.stringify(quote.json));
    const key = crypto.randomUUID();
    const placed = await call('POST', '/v1/orders', { quote_id: quote.json.id }, { idempotencyKey: key });
    assert.equal(placed.status, 201, JSON.stringify(placed.json));
    const again = await call('POST', '/v1/orders', { quote_id: quote.json.id }, { idempotencyKey: key });
    assert.equal(again.status, 201);
    const unknown = await call('GET', `/v1/orders/${crypto.randomUUID()}`);
    assert.equal(unknown.status, 404);
    await logged(6);

    const list = await reseller.browser.get('/v1/developers/requests', sandbox);
    assert.equal(list.status, 200, JSON.stringify(list.json));
    assert.deepEqual([list.json.logging, list.json.retention_days, list.json.data.length], ['sandbox_only', 30, 6]);
    const newest = list.json.data[0];
    assert.deepEqual([newest.method, newest.status, newest.outcome, newest.error.code], ['GET', 404, 'failed', 'resource_missing']);
    assert.equal(newest.via, 'api_key');
    assert.ok(newest.duration_ms >= 0);

    const failed = await reseller.browser.get('/v1/developers/requests?outcome=failed', sandbox);
    assert.deepEqual(failed.json.data.map(row => row.status).sort(), [400, 404]);
    const missingRow = failed.json.data.find(row => row.status === 400);
    assert.equal(missingRow.request_id, missing.requestId);
    assert.equal(missingRow.route, '/v1/quotes');

    // The failure's detail: what was sent and answered, and what to do about it.
    const detail = (await reseller.browser.get(`/v1/developers/requests/${missingRow.id}`, sandbox)).json;
    assert.deepEqual(detail.request_body, { face_value: 2999 });
    assert.equal(detail.response_body.error.code, missing.json.error.code);
    assert.equal(detail.explanation.retry, 'after_fix');
    assert.match(detail.explanation.fix, /param/);
    assert.equal(detail.api_key.name, 'Backend');
    assert.equal(detail.user_agent, 'reseller-backend/1.0');

    // The order: codes and the order page link never kept, the replay found, the order and its events traced.
    const orderRow = list.json.data.find(row => row.method === 'POST' && row.route === '/v1/orders' && !row.replayed);
    assert.deepEqual([orderRow.object_type, orderRow.object_id], ['order', placed.json.id]);
    const order = (await reseller.browser.get(`/v1/developers/requests/${orderRow.id}`, sandbox)).json;
    const stored = JSON.stringify(order.response_body);
    for (const delivery of placed.json.deliveries ?? []) if (delivery.code) assert.ok(!stored.includes(delivery.code), 'codes are redacted');
    if (placed.json.access?.url) assert.ok(!stored.includes(placed.json.access.url), 'the order page link is redacted');
    assert.equal(order.retries.length, 1);
    assert.equal(order.retries[0].replayed, true);
    assert.ok(order.related.length >= 1, 'later calls about the same order');
    assert.equal(order.trace.order.id, placed.json.id);
    assert.equal(order.trace.order.status, placed.json.status);
    assert.ok(Array.isArray(order.trace.order.steps));
    assert.ok(!JSON.stringify(order.trace).includes('supplier'), 'never names a supplier');

    // Search by the order's ID finds the calls about it.
    const byObject = await reseller.browser.get(`/v1/developers/requests?object_id=${placed.json.id}`, sandbox);
    assert.ok(byObject.json.data.length >= 2);
    // Paging.
    const first = await reseller.browser.get('/v1/developers/requests?limit=4', sandbox);
    assert.equal(first.json.has_more, true);
    const next = await reseller.browser.get(`/v1/developers/requests?limit=4&starting_after=${first.json.data.at(-1).id}`, sandbox);
    assert.equal(next.json.data.length, 2);
    assert.equal(new Set([...first.json.data, ...next.json.data].map(row => row.id)).size, 6);
  });

  test('never records live calls, and only the account itself reads its logs, from a dashboard session', async () => {
    const before = await prisma.apiRequestLog.count({ where: { resellerId: reseller.resellerId } });
    const live = await reseller.browser.post('/v1/api-keys', { name: 'Live', mode: 'live' });
    assert.equal(live.status, 201, JSON.stringify(live.json));
    assert.equal((await call('GET', '/v1/catalogue/products', undefined, { key: live.json.secret })).status, 200);
    await call('GET', '/v1/wallet');
    await logged(before + 1);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await prisma.apiRequestLog.count({ where: { resellerId: reseller.resellerId, mode: 'live' } }), 0);

    // An API key cannot read the logs.
    assert.equal((await call('GET', '/v1/developers/requests')).status, 403);
    // Another reseller sees none of them.
    const other = await resellerClient(server);
    const some = await prisma.apiRequestLog.findFirstOrThrow({ where: { resellerId: reseller.resellerId } });
    assert.equal((await other.browser.get(`/v1/developers/requests/${some.id}`, sandbox)).status, 404);
    assert.equal((await other.browser.get('/v1/developers/requests', sandbox)).json.data.length, 0);
  });

  test('counted on the Developers overview and the home dashboard, and deleted after 30 days', async () => {
    const overview = (await reseller.browser.get('/v1/developers/overview', sandbox)).json;
    assert.ok(overview.sandbox_requests.total >= 7);
    assert.equal(overview.sandbox_requests.failed, 3, 'the 400, the 404 and the key refused the logs (403)');
    assert.ok(overview.sandbox_requests.top_errors.some(row => row.code === 'resource_missing'));
    assert.equal(overview.sandbox_requests.series.length, 7);
    assert.ok(overview.sandbox_requests.top_routes.length > 0);

    const insights = await reseller.browser.get('/v1/dashboard/insights?days=7', sandbox);
    assert.equal(insights.status, 200, JSON.stringify(insights.json));
    const body = insights.json;
    assert.deepEqual([body.object, body.mode, body.days, body.series.length], ['reseller_insights', 'test', 7, 7]);
    assert.equal(body.sales.orders, 1);
    assert.equal(body.channels.api, 1);
    assert.equal(body.top_products[0].id, product.id);
    assert.equal(body.categories[0].category, 'software');
    assert.ok(body.sandbox_requests.total >= 7);
    assert.ok(Array.isArray(body.attention));
    assert.equal((await reseller.browser.get('/v1/dashboard/insights?days=12', sandbox)).status, 400);
    assert.ok(body.wallet, 'owners see money in and out');
    // A support member sees the business but not the wallet's flows.
    await prisma.resellerMember.updateMany({ where: { resellerId: reseller.resellerId, userId: reseller.userId }, data: { role: 'support' } });
    const support = (await reseller.browser.get('/v1/dashboard/insights?days=7', sandbox)).json;
    await prisma.resellerMember.updateMany({ where: { resellerId: reseller.resellerId, userId: reseller.userId }, data: { role: 'owner' } });
    assert.equal(support.wallet, null);
    assert.equal(support.sales.orders, 1);
    // Live has no orders.
    assert.equal((await reseller.browser.get('/v1/dashboard/insights')).json.sales.orders, 0);

    const { RequestLogsService } = await import('../dist/developers/request-logs.js');
    const old = await prisma.apiRequestLog.findFirstOrThrow({ where: { resellerId: reseller.resellerId } });
    await prisma.apiRequestLog.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 31 * 86_400_000) } });
    const purged = await server.app.get(RequestLogsService).purge();
    assert.ok(purged.request_logs_deleted >= 1);
    assert.equal(await prisma.apiRequestLog.count({ where: { id: old.id } }), 0);
  });
});

describe('redacting bodies', () => {
  test('keeps an error code, hides delivered codes, PINs, keys and secrets wherever they are', async () => {
    const { redactBody } = await import('../dist/developers/request-logs.js');
    const clean = redactBody({
      error: { code: 'parameter_missing', message: 'x' },
      deliveries: [{ type: 'gift_card', code: 'ABCD-1234', pin: '9999' }],
      access: { url: 'https://store.bitocard.com/a/bca_secret' },
      note: 'my key is bc_test_abcdefghijklmnop',
      secret: 'whsec_abcdefghijkl',
    });
    assert.equal(clean.error.code, 'parameter_missing');
    assert.deepEqual(clean.deliveries[0], { type: 'gift_card', code: '[redacted]', pin: '[redacted]' });
    assert.equal(clean.access.url, '[redacted]');
    assert.equal(clean.note, 'my key is [redacted]');
    assert.equal(clean.secret, '[redacted]');
    const big = redactBody({ text: 'x'.repeat(30_000) });
    assert.equal(big._truncated, true);
  });
});
