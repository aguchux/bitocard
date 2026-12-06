// Helen in SHQ: a reseller's team asks about their own account. She reads only that account (synced into her separate
// account index) and the public API documentation, never another account and never a supplier's name (the supplier
// guard replaces it in what she reads and writes); SHQ's "something went wrong" feed lists the account's new failures
// with the question to ask her. Dashboard sessions only.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { resellerClient, startApp } from './helpers.mjs';
import { fakeAi } from './fakes.mjs';

const { scrubSuppliers, supplierPattern, supplierTerms } = await import('../dist/helen/reseller/scrub.js');

const docs = mkdtempSync(join(tmpdir(), 'helen-docs-'));
writeFileSync(join(docs, 'webhooks.md'), '# Webhooks\n\n## Verifying signatures\n\nCompute an HMAC-SHA256 of "t.body" with your whsec secret and compare it with v1.\n');

let server;
let ai;
let prisma;
let ada;
let ben;
const sandbox = { 'bitocard-mode': 'test' };

const log = (resellerId, over) =>
  prisma.apiRequestLog.create({ data: { resellerId, mode: 'test', via: 'api_key', requestId: `req_${Math.random().toString(36).slice(2)}`, method: 'POST', path: '/v1/orders', route: '/v1/orders', status: 200, durationMs: 40, ...over } });

before(async () => {
  ai = await fakeAi();
  process.env.HELEN_DOCS_DIR = docs;
  server = await startApp({ env: { ...ai.env, ANTHROPIC_API_KEY: 'good-anthropic-bitocard', HELEN_MODEL: 'anthropic:claude-sonnet-5-5', HELEN_EMBEDDINGS: 'none', HELEN_DOCS_DIR: docs } });
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  ada = await resellerClient(server, { business: 'Ada Digital' });
  ben = await resellerClient(server, { business: 'Ben Mobile', name: 'Ben Okoro' });
  await log(ada.resellerId, { requestId: 'req_ada_funds', status: 402, errorType: 'invalid_request_error', errorCode: 'insufficient_funds', errorMessage: 'Reloadly could not fill this order: add funds to your wallet.' });
  await log(ben.resellerId, { requestId: 'req_ben_secret', status: 400, errorType: 'invalid_request_error', errorCode: 'parameter_invalid', errorMessage: 'Ben’s own failure.' });
});

after(async () => {
  delete process.env.HELEN_DOCS_DIR;
  await server?.close();
  await ai?.close();
});

describe('the supplier guard', () => {
  test('hides suppliers’ names and codes, but not payment gateways or the reseller’s own connection', () => {
    const suppliers = [
      { code: 'reloadly', name: 'Reloadly' },
      { code: 'africas_talking', name: 'Africa’s Talking' },
      { code: 'flutterwave', name: 'Flutterwave' },
      { code: 'zendit', name: 'Zendit' },
      { code: 'stock', name: 'BitoCard stock' },
    ];
    const pattern = supplierPattern(supplierTerms(suppliers, ['zendit']));
    const text = scrubSuppliers('Reloadly failed, then africas_talking and Africa\'s Talking; paid by Flutterwave; own Zendit; stock left.', pattern);
    assert.doesNotMatch(text, /reloadly|africa/i);
    assert.match(text, /Flutterwave/);
    assert.match(text, /Zendit/);
    assert.match(text, /stock left/);
    assert.equal((text.match(/BitoCard’s supplier/g) ?? []).length, 3);
  });
});

describe('asking Helen in SHQ', () => {
  test('she is on for the account', async () => {
    const status = await ada.browser.get('/v1/helen');
    assert.equal(status.status, 200);
    assert.equal(status.json.enabled, true);
    assert.equal(status.json.asked_today, 0);
  });

  test('reads only this account and the public docs, and never a supplier’s name', async () => {
    ai.state.script = [
      { tool: { name: 'search', arguments: { query: 'insufficient_funds' } } },
      { tool: { name: 'api_call', arguments: { id: 'req_ada_funds' } } },
      { tool: { name: 'api_call', arguments: { id: 'req_ben_secret' } } },
      { tool: { name: 'search', arguments: { query: 'verify webhook signatures', kinds: ['docs'] } } },
      { text: 'Your wallet was short [1]. Reloadly is not something I can discuss.' },
    ];
    const answer = await ada.browser.post('/v1/helen/messages', { message: 'Why did my order call fail?' }, sandbox);
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    const reply = answer.json.messages.at(-1);
    assert.equal(reply.role, 'assistant');
    assert.doesNotMatch(reply.body, /reloadly/i, 'her answer is guarded too');
    assert.match(reply.body, /BitoCard’s supplier/);
    assert.ok(reply.sources.some(source => source.link === '/developers/logs/' + source.source_id || source.link?.startsWith('/developers/logs/')));

    const sent = JSON.stringify(ai.state.calls.at(-1).body);
    assert.match(sent, /insufficient_funds/);
    assert.match(sent, /HMAC-SHA256/, 'the public docs are searchable');
    assert.match(sent, /No sandbox API call with that id/, 'another account’s call is not found');
    assert.doesNotMatch(sent, /Ben’s own failure/);
    assert.doesNotMatch(sent, /reloadly/i, 'no supplier reaches the model');
    assert.doesNotMatch(sent, /AGENTS\.md|PLANS\.md/, 'BitoCard’s internal guides are not hers here');

    const chunks = await prisma.helenAccountChunk.findMany({ where: { resellerId: ada.resellerId } });
    assert.ok(chunks.length > 0, 'the account was synced');
    assert.ok(chunks.every(chunk => !/reloadly/i.test(chunk.body)), 'stored pieces are guarded');
    assert.equal(await prisma.helenAccountChunk.count({ where: { resellerId: ada.resellerId, sourceId: { in: (await prisma.apiRequestLog.findMany({ where: { resellerId: ben.resellerId } })).map(row => row.id) } } }), 0);
  });

  test('keeps what went wrong with the question, and conversations are the person’s own', async () => {
    ai.state.script = [{ text: 'Add funds to your sandbox wallet, then retry with a new Idempotency-Key.' }];
    const answer = await ada.browser.post('/v1/helen/messages', { message: 'Help with this error', context: { kind: 'error', method: 'post', path: '/v1/orders?x=1', status: 402, code: 'insufficient_funds', message: 'Add funds', request_id: 'req_ada_funds', page: '/orders/new' } }, sandbox);
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.json.messages[0].context, { kind: 'error', method: 'POST', path: '/v1/orders', status: 402, code: 'insufficient_funds', message: 'Add funds', request_id: 'req_ada_funds', page: '/orders/new' });
    assert.match(JSON.stringify(ai.state.calls.at(-1).body.messages), /What just went wrong in SHQ/);

    assert.equal((await ben.browser.get(`/v1/helen/threads/${answer.json.id}`)).status, 404);
    assert.equal((await ada.browser.get('/v1/helen/threads')).json.data.length, 2);
    assert.equal((await ben.browser.get('/v1/helen/threads')).json.data.length, 0);
    assert.equal((await ada.browser.get('/v1/helen')).json.asked_today, 2);
  });

  test('refuses other fields in the context and API keys', async () => {
    const bad = await ada.browser.post('/v1/helen/messages', { message: 'x', context: { kind: 'error', body: 'secret' } });
    assert.equal(bad.status, 400);
    const key = (await ada.browser.post('/v1/api-keys', { name: 'Site', mode: 'test' })).json.secret;
    const res = await fetch(`${server.base}/v1/helen`, { headers: { authorization: `Bearer ${key}` } });
    assert.equal(res.status, 403);
  });
});

describe('SHQ calling Helen up', () => {
  test('lists the account’s new failures with the question to ask, in the dashboard’s mode', async () => {
    const since = new Date(Date.now() - 3_600_000).toISOString();
    const feed = await ada.browser.get(`/v1/helen/attention?since=${encodeURIComponent(since)}`, sandbox);
    assert.equal(feed.status, 200);
    const item = feed.json.data.find(entry => entry.kind === 'api_failed' && entry.title.includes('insufficient_funds'));
    assert.ok(item, JSON.stringify(feed.json));
    assert.match(item.title, /insufficient_funds/);
    assert.doesNotMatch(item.detail, /reloadly/i);
    assert.match(item.ask, /req_ada_funds/);
    assert.equal(item.link.startsWith('/developers/logs/'), true);

    assert.equal((await ada.browser.get('/v1/helen/attention')).json.data.filter(entry => entry.kind === 'api_failed').length, 0, 'live mode has no sandbox calls');
    assert.ok(!(await ben.browser.get('/v1/helen/attention', sandbox)).json.data.some(entry => entry.ask.includes('req_ada_funds')));
  });
});
