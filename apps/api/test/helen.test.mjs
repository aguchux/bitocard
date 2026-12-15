// Helen, BitoCard's internal assistant for admins: her index (guides and records, built by the `helen` job, searched by
// words, exact identifiers and meaning, limited by the admin's roles, kept up to date and swept of deleted records), her
// conversations in admin Support > Helen (tools, citations, one admin's threads private to them), and @Helen on tickets
// and chats (BitoCard-only notes that never reach the requester or the store, drafts staff send or discard).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { adminClient, lastEmailCode, resellerClient, startApp } from './helpers.mjs';
import { fakeAi } from './fakes.mjs';

const { chunkLines, refsInQuery, splitLine } = await import('../dist/helen/chunk.js');
const { guideSections, readGuides } = await import('../dist/helen/sources.js');
const { mentionsHelen } = await import('../dist/helen/prompt.js');
const { helenFailure } = await import('../dist/helen/helen.service.js');
const { ProviderError } = await import('../dist/payments/provider-error.js');

// A small copy of the guides, so the index reads something known.
const guides = mkdtempSync(join(tmpdir(), 'helen-guides-'));
mkdirSync(join(guides, 'docs'));
writeFileSync(join(guides, 'AGENTS.md'), '# BitoCard\n\nIntro text.\n\n## Bank deposits\n\nFinance credits a bank deposit only after finding the money in the bank, from Orders > Bank deposits.\n\n## Chargebacks\n\nA lost chargeback pays the gateway back from the hold.\n');
writeFileSync(join(guides, 'PLANS.md'), '# Plans\n\n## Pay-TV\n\nSmartcards are validated before payment.\n');
writeFileSync(join(guides, 'docs', 'NOTES.md'), '# Notes\n\nRefunds of wallet purchases go back to the wallet.\n');
writeFileSync(join(guides, 'docs', 'skip.csv'), 'a,b\n');

let server;
let ai;
let admin;
let support;
let prisma;
let index;
let counter = 0;

const until = async (probe, tries = 80) => {
  for (let n = 0; n < tries; n += 1) {
    const value = await probe();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return probe();
};

before(async () => {
  ai = await fakeAi();
  server = await startApp({
    env: { ...ai.env, ANTHROPIC_API_KEY: 'good-anthropic-bitocard', OPENAI_API_KEY: 'good-openai-bitocard', HELEN_MODEL: 'anthropic:claude-sonnet-5-5', HELEN_EMBEDDINGS: 'openai:text-embedding-3-small', HELEN_GUIDES_DIR: guides, OPENAI_PRICES: 'text-embedding-3-small 0.02 0 0' },
  });
  process.env.HELEN_GUIDES_DIR = guides;
  admin = await adminClient(server);
  support = await adminClient(server, ['support']);
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  index = server.app.get((await import('../dist/helen/index.service.js')).HelenIndexService);
});

after(async () => {
  await server?.close();
  await ai?.close();
});

function storeServer(subdomain = null) {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: { ...(subdomain ? { 'bitocard-store': subdomain } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { 'bitocard-customer-session': token } : {}), ...(method === 'POST' ? { 'idempotency-key': `h-${Date.now()}-${Math.random()}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  return { get: path => request('GET', path), post: (path, body = {}) => request('POST', path, body) };
}

async function customer(subdomain = null) {
  const shopper = storeServer(subdomain);
  const email = `helen${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Chidi Okafor', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) });
  shopper.id = signup.json.customer.id;
  shopper.email = email;
  return shopper;
}

async function resellerStore() {
  const reseller = await resellerClient(server);
  await reseller.browser.post('/v1/auth/email/verify', { code: await lastEmailCode(server.app, reseller.email) });
  await prisma.reseller.update({ where: { id: reseller.resellerId }, data: { status: 'active', verifiedAt: new Date(), verifiedName: 'Ada Obi' } });
  const subdomain = `helen${(counter += 1)}${Date.now().toString(36)}`.slice(0, 30);
  const created = await reseller.browser.post('/v1/stores', { name: 'Ada Digital', subdomain });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal((await reseller.browser.post(`/v1/stores/${created.json.id}/publish`)).status, 200);
  await reseller.browser.patch(`/v1/stores/${created.json.id}`, { checkout_mode: 'live' });
  return { ...reseller, subdomain, storeId: created.json.id };
}

describe('the pieces of the index', () => {
  test('long text is split at sentences, each piece carrying its record’s header', () => {
    const long = Array.from({ length: 80 }, (_, n) => `Sentence number ${n} says something useful.`).join(' ');
    const pieces = splitLine(long, 500);
    assert.ok(pieces.length > 1 && pieces.every(piece => piece.length <= 500));
    assert.ok(pieces.every(piece => piece.endsWith('.')), 'cut at the end of a sentence');
    const parts = chunkLines(['Ticket T-000001', 'Status: open'], [long, 'Last line.'], 900);
    assert.ok(parts.length > 1);
    assert.ok(parts.every(part => part.startsWith('Ticket T-000001\nStatus: open')));
  });

  test('identifiers in a question are matched as typed, a reference also without its zeros', () => {
    const refs = refsInQuery('Why is T-123 stuck? Customer ada@example.com, phone +2348012345678, order 5f0c1d2e-0000-4000-8000-000000000001.');
    assert.ok(refs.includes('t-000123') && refs.includes('t-123'));
    assert.ok(refs.includes('ada@example.com'));
    assert.ok(refs.includes('2348012345678'));
    assert.ok(refs.includes('5f0c1d2e-0000-4000-8000-000000000001'));
    assert.ok(!refs.includes('why') && !refs.includes('stuck'));
  });

  test('guides become sections titled by their headings; only Markdown is read', () => {
    const sections = guideSections(join(guides, 'AGENTS.md'), '# A\n\nx\n\n## B\n\ny\n\n### C\n\nz\n', guides);
    assert.deepEqual(sections.map(section => section.title), ['AGENTS.md › A', 'AGENTS.md › A › B', 'AGENTS.md › A › B › C']);
    const all = readGuides(guides);
    assert.ok(all.docs.some(doc => doc.title.startsWith('docs/NOTES.md')));
    assert.ok(!all.docs.some(doc => doc.title.includes('skip.csv')));
  });

  test('@Helen is a mention anywhere, but not in an email address or a longer name', () => {
    assert.ok(mentionsHelen('@Helen what happened here?'));
    assert.ok(mentionsHelen('Thanks. @helen, draft a reply'));
    assert.ok(!mentionsHelen('write to me@helen.com'));
    assert.ok(!mentionsHelen('ask @helena'));
  });
});

describe('the index', () => {
  test('the job reads the guides and records, embeds them, and admins search by words, references and meaning', async () => {
    const shopper = await customer();
    const opened = await shopper.post('/v1/store/support/tickets', { subject: 'Bank transfer not credited', category: 'payment', message: 'I sent the transfer yesterday and my wallet shows nothing.' });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    const run = await admin.post('/v1/admin/helen/index/run');
    assert.equal(run.status, 200, JSON.stringify(run.json));
    assert.ok(run.json.report.guide.sections >= 4);
    assert.ok(run.json.report.ticket.read >= 1);

    const status = run.json.index;
    assert.equal(status.embedding_model, 'text-embedding-3-small');
    const tickets = status.sources.find(source => source.kind === 'ticket');
    assert.ok(tickets.records >= 1 && tickets.embedded === tickets.pieces, 'every piece embedded');
    const usage = await prisma.aiUsage.findFirst({ where: { kind: 'helen_index' } });
    assert.ok(usage && usage.inputTokens > 0, 'embedding calls are recorded');

    // By reference, typed without its zeros.
    const byRef = await admin.get(`/v1/admin/helen/search?q=${encodeURIComponent(`what about T-${String(opened.json.reference.slice(2) * 1)}`)}`);
    assert.equal(byRef.status, 200);
    assert.equal(byRef.json.data[0].source, 'ticket');
    assert.equal(byRef.json.data[0].link, `/support/${opened.json.id}`);
    // By the customer's email.
    const byEmail = await admin.get(`/v1/admin/helen/search?q=${encodeURIComponent(shopper.email)}`);
    assert.ok(byEmail.json.data.some(hit => hit.source === 'customer'));
    // By words in the guides.
    const byWords = await admin.get('/v1/admin/helen/search?q=how%20are%20bank%20deposits%20credited');
    assert.ok(byWords.json.data.some(hit => hit.source === 'guide' && hit.title.includes('Bank deposits')));
    // Running again changes nothing that did not change.
    const again = await admin.post('/v1/admin/helen/index/run');
    assert.deepEqual(again.json.report.guide, { unchanged: true });
  });

  test('a changed record is written again and embedded again; a deleted one leaves the index', async () => {
    const shopper = await customer();
    const opened = (await shopper.post('/v1/store/support/tickets', { subject: 'Voucher question', category: 'product', message: 'Is the voucher valid abroad?' })).json;
    await index.run();
    const before = await prisma.$queryRaw`SELECT "hash", "embedding" IS NOT NULL AS embedded FROM "helen_chunks" WHERE "source" = 'ticket' AND "source_id" = ${opened.id} AND "part" = 0`;
    assert.equal(before[0].embedded, true);
    await shopper.post(`/v1/store/support/tickets/${opened.id}/messages`, { body: 'Also: can I use it in Ghana?' });
    await index.run();
    const after = await prisma.$queryRaw`SELECT "hash", "body", "embedding" IS NOT NULL AS embedded FROM "helen_chunks" WHERE "source" = 'ticket' AND "source_id" = ${opened.id} AND "part" = 0`;
    assert.notEqual(after[0].hash, before[0].hash);
    assert.ok(after[0].body.includes('Ghana'));
    assert.equal(after[0].embedded, true, 'embedded again in the same run');

    await prisma.supportTicket.delete({ where: { id: opened.id } });
    await prisma.helenSource.updateMany({ where: { kind: 'ticket' }, data: { sweptAt: new Date(0) } });
    await prisma.helenSource.updateMany({ where: { kind: { not: 'ticket' } }, data: { sweptAt: new Date() } });
    await index.run();
    assert.equal(await prisma.helenChunk.count({ where: { source: 'ticket', sourceId: opened.id } }), 0);
  });

  test('each admin finds only what their roles may read; secrets never reach the index', async () => {
    const reseller = await resellerStore();
    const account = await prisma.bankAccount.create({ data: { resellerId: reseller.resellerId, mode: 'live', country: 'NG', currency: 'NGN', bankCode: '058', bankName: 'GTBank', accountNumberEncrypted: 'sealed', accountNumberLast4: '1234', accountName: 'Ada Obi', createdById: reseller.userId } });
    const payoutReference = `bc_po_helen_${Date.now()}`;
    await prisma.payout.create({ data: { resellerId: reseller.resellerId, mode: 'live', bankAccountId: account.id, amountMinor: 500000n, currency: 'NGN', reference: payoutReference, provider: 'sandbox', requestedById: reseller.userId } });
    await index.run();
    const forAdmin = await admin.get(`/v1/admin/helen/search?q=${payoutReference}`);
    const forSupport = await support.get(`/v1/admin/helen/search?q=${payoutReference}`);
    assert.equal(forAdmin.json.data[0]?.source, 'payout');
    assert.ok(!forSupport.json.data.some(hit => hit.source === 'payout'), 'support cannot read payouts');
    // Nothing secret: no password hashes, encrypted values or session tokens anywhere in the index.
    const leaks = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM "helen_chunks" WHERE "body" ~* '(argon2|password_hash|encrypted|bcc_|bca_)'`;
    assert.equal(leaks[0].n, 0);
  });

  test('the newer tables are indexed: fraud controls, sandbox tests, account number requests and email domains; numbers stay masked', async () => {
    const phone = `+234803${String(Date.now()).slice(-7)}`;
    await prisma.blockedRecipient.create({ data: { phone, reason: 'Farming spins to one number' } });
    const requestId = `20261215${String(Date.now()).slice(-8)}BCVT`;
    await prisma.vtpassSandboxTest.create({ data: { serviceId: 'mtn', service: 'MTN airtime', scenario: 'success', requestId, status: 'DELIVERED', responseCode: '000', details: {} } });
    const domain = `throwaway${Date.now()}.example`;
    await prisma.emailDomain.create({ data: { domain, source: 'admin', blocked: true, blockedAt: new Date(), note: 'Used by a spin farm' } });
    const allowed = `allowed${Date.now()}.example`;
    await prisma.emailDomain.create({ data: { domain: allowed, source: 'list', blocked: false } });
    await index.run();

    const blocked = await admin.get(`/v1/admin/helen/search?q=${encodeURIComponent(phone)}`);
    const hit = blocked.json.data.find(item => item.source === 'blocked_number');
    assert.ok(hit, JSON.stringify(blocked.json));
    const body = (await prisma.helenChunk.findFirst({ where: { source: 'blocked_number', sourceId: phone } })).body;
    assert.ok(body.includes(`ending ${phone.slice(-4)}`) && !body.includes(phone.slice(1)), 'the whole number is a ref, never in the text');
    assert.equal((await admin.get(`/v1/admin/helen/search?q=${requestId}`)).json.data[0]?.source, 'vtpass_sandbox_test');
    assert.ok(!(await support.get(`/v1/admin/helen/search?q=${requestId}`)).json.data.some(item => item.source === 'vtpass_sandbox_test'), 'sandbox tests are for operations and finance');
    assert.equal(await prisma.helenChunk.count({ where: { source: 'email_domain', sourceId: domain } }), 1);
    assert.equal(await prisma.helenChunk.count({ where: { source: 'email_domain', sourceId: allowed } }), 0, 'the thousands allowed by default are left out');

    // Her index page says what she reads and what she leaves out, and every table is one or the other.
    const status = (await admin.get('/v1/admin/helen/index')).json;
    assert.deepEqual(status.coverage.unclassified, []);
    assert.ok(status.coverage.indexed.some(item => item.model === 'FraudReserveCredit' && item.kind === 'fraud_reserve'));
    assert.ok(status.coverage.left_out.some(group => group.reason === 'secret' && group.models.includes('StockCode')));
    assert.ok(status.sources.some(source => source.kind === 'suspect'));
  });

  test('only operations and super admins run or rebuild the index', async () => {
    assert.equal((await support.post('/v1/admin/helen/index/run')).status, 403);
    const rebuilt = await admin.post('/v1/admin/helen/index/rebuild', { kind: 'ticket' });
    assert.equal(rebuilt.status, 200);
    assert.equal(rebuilt.json.sources.find(source => source.kind === 'ticket').indexed_to, null);
    assert.equal((await admin.post('/v1/admin/helen/index/rebuild', { kind: 'nothing' })).status, 400);
  });
});

describe('asking Helen in Support > Helen', () => {
  test('she searches, looks up, cites what she read, and the conversation is the admin’s alone', async () => {
    const shopper = await customer();
    const opened = (await shopper.post('/v1/store/support/tickets', { subject: 'Token never came', category: 'order', message: 'My electricity token never came.' })).json;
    await index.run();
    ai.state.script = [{ tool: { name: 'search', arguments: { query: 'how are bank deposits credited', kinds: ['guide'] } } }, { tool: { name: 'lookup', arguments: { identifier: opened.reference } } }, { text: 'Finance credits a deposit only once the money is in the bank [1]. The ticket is open [2].' }];
    const asked = await admin.post('/v1/admin/helen/messages', { message: 'How do bank deposits get credited, and what is T-1 about?' });
    assert.equal(asked.status, 200, JSON.stringify(asked.json));
    const answer = asked.json.messages.at(-1);
    assert.equal(answer.role, 'assistant');
    assert.match(answer.body, /money is in the bank \[1\]/);
    assert.ok(answer.sources.some(source => source.source === 'guide'));
    assert.ok(answer.sources.some(source => source.source === 'ticket' && source.link === `/support/${opened.id}`));
    assert.deepEqual(answer.tools.map(item => item.name), ['search', 'lookup']);
    // What the tools gave the model: the guide's words and the live ticket.
    const toolResults = JSON.stringify(ai.state.calls.at(-1).body.messages);
    assert.ok(toolResults.includes('finding the money in the bank'));
    assert.ok(toolResults.includes('electricity token never came'));
    assert.ok(ai.state.calls.at(-1).body.system.some(block => block.text.includes('You are Helen')));

    // A second question continues the same conversation, with the first as history.
    ai.state.next = 'It was opened today.';
    const followUp = await admin.post('/v1/admin/helen/messages', { thread_id: asked.json.id, message: 'When was it opened?' });
    assert.equal(followUp.json.messages.length, 4);
    assert.ok(JSON.stringify(ai.state.calls.at(-1).body.messages).includes('How do bank deposits get credited'));

    const list = await admin.get('/v1/admin/helen/threads');
    assert.ok(list.json.data.some(thread => thread.id === asked.json.id));
    assert.equal((await support.get(`/v1/admin/helen/threads/${asked.json.id}`)).status, 404, 'another admin cannot read it');
    assert.equal((await support.post('/v1/admin/helen/messages', { thread_id: asked.json.id, message: 'Hi' })).status, 404);
    assert.equal((await admin.delete(`/v1/admin/helen/threads/${asked.json.id}`)).status, 204);
    assert.equal((await admin.get(`/v1/admin/helen/threads/${asked.json.id}`)).status, 404);
  });

  test('counts and lists by status, within the admin’s roles', async () => {
    ai.state.script = [{ tool: { name: 'count', arguments: { kind: 'ticket' } } }, { tool: { name: 'list', arguments: { kind: 'ticket', status: 'open', limit: 3 } } }, { text: 'There are open tickets.' }];
    const asked = await admin.post('/v1/admin/helen/messages', { message: 'How many tickets are open?' });
    assert.equal(asked.status, 200);
    const results = ai.state.calls.at(-1).body.messages.flatMap(message => (Array.isArray(message.content) ? message.content : [])).filter(block => block.type === 'tool_result').map(block => block.content);
    assert.match(results[0], /Support tickets: \d+ in all\. .*open: \d+/);
    assert.match(results[1], /Ticket T-\d{6}/);
    // Support may not count payouts: the tool refuses.
    ai.state.script = [{ tool: { name: 'count', arguments: { kind: 'payout' } } }, { text: 'I cannot see payouts.' }];
    await support.post('/v1/admin/helen/messages', { message: 'How many payouts?' });
    const refused = ai.state.calls.at(-1).body.messages.flatMap(message => (Array.isArray(message.content) ? message.content : [])).find(block => block.type === 'tool_result');
    assert.match(refused.content, /cannot be counted or listed/);
  });

  test('when the AI fails she says why: the provider’s own reason, overload, or that it could not be reached', async () => {
    const refused = helenFailure(new ProviderError('anthropic', 'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header.', true, 400), 'Try again in a moment.');
    assert.match(refused, /Anthropic \(Claude\) refused the request \(This API key is not scoped to a workspace/);
    assert.match(refused, /Settings > Integrations > Anthropic \(Claude\)/);
    assert.match(helenFailure(new ProviderError('openai', 'request failed: fetch failed', false), 'Try again.'), /OpenAI did not respond \(request failed: fetch failed\)\. Try again\./);
    assert.match(helenFailure(new ProviderError('anthropic', 'Too many requests', false, 429), 'Try again.'), /rate limiting BitoCard/);
    // Through the console: an overloaded provider is named in her answer.
    ai.state.script = [{ status: 529 }, { status: 529 }, { status: 529 }];
    const asked = await admin.post('/v1/admin/helen/messages', { message: 'Anything new?' });
    assert.equal(asked.status, 200, JSON.stringify(asked.json));
    assert.match(asked.json.messages.at(-1).body, /Anthropic \(Claude\) is overloaded\. Try again in a moment\./);
    ai.state.script = null;
  });

  test('when Helen is off she says how to set her up', async () => {
    const { IntegrationsService } = await import('../dist/integrations/integrations.service.js');
    const integrations = server.app.get(IntegrationsService);
    const saved = integrations.config.HELEN_MODEL;
    integrations.config.HELEN_MODEL = '';
    try {
      const settings = await admin.get('/v1/admin/helen');
      assert.equal(settings.json.enabled, false);
      const asked = await admin.post('/v1/admin/helen/messages', { message: 'Hello?' });
      assert.equal(asked.status, 503);
      assert.equal(asked.json.error.code, 'helen_unavailable');
    } finally {
      integrations.config.HELEN_MODEL = saved;
    }
    assert.equal((await admin.get('/v1/admin/helen')).json.enabled, true);
  });
});

describe('@Helen on tickets and chats', () => {
  test('on a ticket: the question and her note stay with BitoCard; her draft is sent only by BitoCard’s staff', async () => {
    const store = await resellerStore();
    const shopper = await customer(store.subdomain);
    const opened = (await shopper.post('/v1/store/support/tickets', { subject: 'Data bundle missing', category: 'order', message: 'My data bundle never arrived.' })).json;
    ai.state.script = [{ tool: { name: 'draft_reply', arguments: { body: 'Sorry about this. We are checking your bundle now.' } } }, { text: 'The bundle order is still with the network; I drafted a reply.' }];
    const asked = await admin.post(`/v1/admin/support/tickets/${opened.id}/messages`, { body: '@Helen what is going on with this one? Draft a reply.' });
    assert.equal(asked.status, 201, JSON.stringify(asked.json));
    assert.equal(asked.json.status, 'open', 'asking Helen does not answer the requester');
    const note = await until(async () => (await prisma.supportTicketMessage.findMany({ where: { ticketId: opened.id, authorName: 'Helen', draft: false } }))[0]);
    assert.ok(note, 'Helen answered');
    assert.equal(note.visibility, 'bitocard');
    assert.match(note.body, /still with the network/);
    const seen = await admin.get(`/v1/admin/support/tickets/${opened.id}`);
    assert.ok(seen.json.messages.some(message => message.body.includes('@Helen')));
    const draft = seen.json.messages.find(message => message.draft);
    assert.ok(draft && draft.author_name === 'Helen');
    // Neither the customer nor the store sees any of it, nor can the store send her draft.
    const forCustomer = await shopper.get(`/v1/store/support/tickets/${opened.id}`);
    assert.ok(!JSON.stringify(forCustomer.json).includes('Helen'));
    const forStore = await store.browser.get(`/v1/support/tickets/${opened.id}`);
    assert.equal(forStore.status, 200);
    assert.ok(!JSON.stringify(forStore.json).includes('Helen'), 'the store never sees Helen');
    assert.equal((await store.browser.post(`/v1/support/tickets/${opened.id}/drafts/${draft.id}/send`, {})).status, 404);
    // BitoCard sends it: the customer reads it under Helen's name.
    const sent = await admin.post(`/v1/admin/support/tickets/${opened.id}/drafts/${draft.id}/send`, {});
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const after = await shopper.get(`/v1/store/support/tickets/${opened.id}`);
    assert.ok(after.json.messages.some(message => message.body === 'Sorry about this. We are checking your bundle now.' && message.author_name === 'Helen'));
    // The ticket and the asking admin are in what she was given.
    const given = JSON.stringify(ai.state.calls.find(call => JSON.stringify(call.body).includes('Data bundle missing'))?.body.messages ?? []);
    assert.ok(given.includes('My data bundle never arrived'));
  });

  test('in a chat: the question and her answer are staff notes; her draft goes out when staff send it', async () => {
    const shopper = await customer();
    const chat = (await shopper.post('/v1/store/support/chat/messages', { body: 'My gift card code does not work.' })).json;
    ai.state.script = [{ tool: { name: 'draft_reply', arguments: { body: 'Thanks for waiting: please send a photo of the card.' } } }, { text: 'Ask for a photo; I drafted it.' }];
    const asked = await admin.post(`/v1/admin/support/chats/${chat.id}/messages`, { body: '@helen suggest a reply' });
    assert.equal(asked.status, 201, JSON.stringify(asked.json));
    assert.notEqual(asked.json.status, 'with_staff', 'asking Helen does not take the chat');
    const note = await until(async () => (await prisma.supportChatMessage.findMany({ where: { conversationId: chat.id, authorName: 'Helen', draft: false } }))[0]);
    assert.equal(note.visibility, 'staff');
    const forAdmin = await admin.get(`/v1/admin/support/chats/${chat.id}`);
    const draft = forAdmin.json.messages.find(message => message.draft);
    assert.ok(draft && draft.visibility === 'staff');
    const forCustomer = await shopper.get('/v1/store/support/chat');
    assert.ok(!JSON.stringify(forCustomer.json.chat).includes('@helen') && !JSON.stringify(forCustomer.json.chat).includes('Helen'));
    const polled = await shopper.get(`/v1/store/support/chat/${chat.id}/messages`);
    assert.ok(!JSON.stringify(polled.json).includes('Helen'));

    const sent = await admin.post(`/v1/admin/support/chats/${chat.id}/drafts/${draft.id}/send`, { body: 'Please send a photo of the card, front and back.' });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    assert.equal(sent.json.status, 'with_staff');
    const read = await shopper.get('/v1/store/support/chat');
    const last = read.json.chat.messages.at(-1);
    assert.equal(last.body, 'Please send a photo of the card, front and back.');
    assert.notEqual(last.author_name, 'Helen', 'edited, it is the admin’s');
    assert.equal((await admin.post(`/v1/admin/support/chats/${chat.id}/drafts/${draft.id}/discard`)).status, 404, 'sent drafts are gone');
  });
});
