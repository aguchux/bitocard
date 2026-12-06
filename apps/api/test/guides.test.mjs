// SHQ's implementation guides (the API and store wizards): every team member reads them with their own account's
// progress and values; admins edit a draft, publish it as a version and restore older ones; Helen reads a guide and
// drafts changes (only operations' Helen), which reach resellers only once an admin publishes them.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, resellerClient, startApp } from './helpers.mjs';
import { fakeAi } from './fakes.mjs';

const { defaultGuides, guideSchema } = await import('../dist/guides/content.js');

let server;
let ai;
let admin;
let support;
let reseller;

before(async () => {
  ai = await fakeAi();
  server = await startApp({ env: { ...ai.env, ANTHROPIC_API_KEY: 'good-anthropic-bitocard', HELEN_MODEL: 'anthropic:claude-sonnet-5-5', HELEN_EMBEDDINGS: 'none' } });
  admin = await adminClient(server);
  support = await adminClient(server, ['support']);
  reseller = await resellerClient(server);
});

after(async () => {
  await server?.close();
  await ai?.close();
});

describe('the default guides', () => {
  test('are valid, with unique step ids and only known checks and placeholders', () => {
    for (const [key, guide] of Object.entries(defaultGuides)) {
      assert.ok(guideSchema.safeParse(guide).success, key);
      const text = JSON.stringify(guide);
      for (const [, name] of text.matchAll(/\{\{([a-z_]+)\}\}/g)) assert.ok(['api_url', 'docs_url', 'store_url', 'subdomain', 'currency', 'country', 'business'].includes(name), `${key}: {{${name}}}`);
      assert.doesNotMatch(text, /reloadly|zendit|vtpass|prestmit|pawapay|remita/i, `${key} names no supplier`);
    }
  });
});

describe('resellers', () => {
  test('list both guides and read one with their progress and values', async () => {
    const list = await reseller.browser.get('/v1/guides');
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.data.map(item => item.key), ['api', 'store']);
    assert.equal(list.json.data[0].done, 0);

    const before = await reseller.browser.get('/v1/guides/api');
    assert.equal(before.status, 200);
    assert.equal(before.json.checks.test_key, false);
    assert.equal(before.json.context.business, 'Ada Digital');
    assert.equal(before.json.context.currency, 'NGN');
    assert.equal(before.json.version, 0);

    assert.equal((await reseller.browser.post('/v1/api-keys', { name: 'Website', mode: 'test' })).status, 201);
    const afterKey = await reseller.browser.get('/v1/guides/api');
    assert.equal(afterKey.json.checks.test_key, true);
    assert.equal((await reseller.browser.get('/v1/guides')).json.data[0].done, 1);

    assert.equal((await reseller.browser.get('/v1/guides/nope')).status, 404);
  });

  test('cannot reach the admin routes, and API keys cannot read the guides', async () => {
    assert.equal((await reseller.browser.get('/v1/admin/guides')).status, 401);
    const key = (await reseller.browser.post('/v1/api-keys', { name: 'Key', mode: 'test' })).json.secret;
    const res = await fetch(`${server.base}/v1/guides`, { headers: { authorization: `Bearer ${key}` } });
    assert.equal(res.status, 403);
  });
});

describe('admins', () => {
  test('save a draft, publish it to resellers, and restore an earlier version', async () => {
    const guide = (await admin.get('/v1/admin/guides/store')).json;
    assert.equal(guide.default, true);
    assert.equal(guide.draft, null);

    const bad = await admin.put('/v1/admin/guides/store/draft', { content: { ...guide.published, steps: [{ ...guide.published.steps[0], screen: { path: '//evil.example', label: 'x' } }] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'guide_invalid');
    assert.equal(bad.json.error.param, 'steps[0].screen.path');

    const content = { ...guide.published, title: 'Open your BitoCard store' };
    assert.equal((await support.put('/v1/admin/guides/store/draft', { content })).status, 403, 'support only reads');
    const saved = await admin.put('/v1/admin/guides/store/draft', { content, note: 'Shorter title' });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.draft.by, 'admin');
    assert.equal((await reseller.browser.get('/v1/guides/store')).json.title, guide.published.title, 'drafts never reach resellers');

    const published = await admin.post('/v1/admin/guides/store/publish', {});
    assert.equal(published.status, 200);
    assert.equal(published.json.version, 1);
    assert.equal(published.json.draft, null);
    const seen = (await reseller.browser.get('/v1/guides/store')).json;
    assert.equal(seen.title, 'Open your BitoCard store');
    assert.equal(seen.version, 1);
    assert.equal((await admin.post('/v1/admin/guides/store/publish', {})).json.error.code, 'no_draft');

    const restored = await admin.post('/v1/admin/guides/store/restore', { version: 0 });
    assert.equal(restored.json.draft.content.title, defaultGuides.store.title);
    const discarded = await admin.post('/v1/admin/guides/store/draft/discard', {});
    assert.equal(discarded.json.draft, null);
    assert.equal(discarded.json.versions.length, 1);
  });
});

describe('Helen', () => {
  test('reads a guide and drafts a change for an admin to publish', async () => {
    ai.state.script = [
      { tool: { name: 'read_guide', arguments: { guide: 'api' } } },
      { tool: { name: 'edit_guide', arguments: { guide: 'api', action: 'update', step_id: 'quote', step: { summary: 'A quote holds the price for 10 minutes.' }, note: 'Shorter summary' } } },
      { tool: { name: 'edit_guide', arguments: { guide: 'api', action: 'add', after_step_id: 'go-live', step: { id: 'support', title: 'Get help', summary: 'Where to ask.', body: 'Open a ticket from Support.' }, note: 'New last step' } } },
      { text: 'I drafted two changes to the API guide.' },
    ];
    const answer = await admin.post('/v1/admin/helen/messages', { message: 'Shorten the quote step of the API guide and add a help step.' });
    assert.equal(answer.status, 200);
    const results = JSON.stringify(ai.state.calls.at(-1).body.messages);
    assert.match(results, /\[quote\] Lock the price with a quote/);
    assert.match(results, /Saved to the api guide/);

    const guide = (await admin.get('/v1/admin/guides/api')).json;
    assert.equal(guide.draft.by, 'helen');
    assert.match(guide.draft.note, /Shorter summary/);
    assert.equal(guide.draft.content.steps.find(step => step.id === 'quote').summary, 'A quote holds the price for 10 minutes.');
    assert.equal(guide.draft.content.steps.at(-1).id, 'support');
    assert.equal((await reseller.browser.get('/v1/guides/api')).json.steps.length, defaultGuides.api.steps.length, 'not published');

    assert.equal((await admin.post('/v1/admin/guides/api/publish', {})).json.version, 1);
    assert.equal((await reseller.browser.get('/v1/guides/api')).json.steps.at(-1).id, 'support');
  });

  test('does not offer support admins the editing tool', async () => {
    ai.state.script = [{ tool: { name: 'edit_guide', arguments: { guide: 'api', action: 'remove', step_id: 'quote', note: 'x' } } }, { text: 'Done.' }];
    await support.post('/v1/admin/helen/messages', { message: 'Remove the quote step.' });
    const call = ai.state.calls.at(-1).body;
    assert.ok(!call.tools?.some(tool => tool.name === 'edit_guide'));
    assert.match(JSON.stringify(call.messages), /not available here/);
    assert.ok((await admin.get('/v1/admin/guides/api')).json.published.steps.some(step => step.id === 'quote'));
  });
});
