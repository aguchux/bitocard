// Support tickets: customers ask their store, the store answers (staff notes the customer never sees) and can pass a
// ticket to BitoCard, which answers, resolves or sends it back; resellers ask BitoCard (BitoCard's notes kept from
// them); bitocard.com's customers go straight to BitoCard; turns (`open`/`pending`), reopening, events, notices, the
// public API's scopes and its documented responses.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, client, lastEmailCode, resellerClient, startApp } from './helpers.mjs';
import { responseChecker } from './openapi-docs.mjs';

let server;
let admin;
let prisma;
let check;
let counter = 0;

before(async () => {
  server = await startApp();
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  admin = await adminClient(server);
  check = await responseChecker(server.app);
});

after(async () => {
  await server?.close();
});

/** A store's server: the store in `BitoCard-Store` (none: bitocard.com), the customer's session in a header. */
function storeServer(subdomain = null) {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(subdomain ? { 'bitocard-store': subdomain } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `store-${Date.now()}-${Math.random()}` } : {}),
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

async function customer(subdomain = null) {
  const shopper = storeServer(subdomain);
  const email = `asker${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name: 'Chidi Okafor', email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
  shopper.id = signup.json.customer.id;
  return shopper;
}

/** A verified reseller with a published store on <subdomain>.bitocard.com. */
async function resellerStore() {
  const reseller = await resellerClient(server);
  await reseller.browser.post('/v1/auth/email/verify', { code: await lastEmailCode(server.app, reseller.email) });
  await prisma.reseller.update({ where: { id: reseller.resellerId }, data: { status: 'active', verifiedAt: new Date(), verifiedName: 'Ada Obi' } });
  const subdomain = `help${(counter += 1)}${Date.now().toString(36)}`.slice(0, 30);
  const created = await reseller.browser.post('/v1/stores', { name: 'Ada Digital', subdomain });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal((await reseller.browser.post(`/v1/stores/${created.json.id}/publish`)).status, 200);
  // Customers' tickets follow the store's mode, as its orders do: a sandbox store's are sandbox tickets.
  assert.equal((await reseller.browser.patch(`/v1/stores/${created.json.id}`, { checkout_mode: 'live' })).status, 200);
  return { ...reseller, subdomain, storeId: created.json.id };
}

const events = (resellerId, type) => prisma.event.findMany({ where: { resellerId, type }, orderBy: { createdAt: 'asc' } });

describe('a customer’s ticket: the store answers, BitoCard helps when asked', () => {
  test('rich text: cleaned to the allowed tags, its words worked out again, and drawn the same for every party', async () => {
    const store = await resellerStore();
    const shopper = await customer(store.subdomain);
    const opened = await shopper.post('/v1/store/support/tickets', {
      subject: 'Token rejected',
      category: 'order',
      message: 'ignored: worked out again from the HTML',
      message_html: '<div><b>The meter</b> says <i>invalid</i>:<ul><li>Tried twice</li><li>Same error</li></ul><script>alert(1)</script><a href="javascript:x()">see</a></div>',
    });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    const [first] = opened.json.messages;
    assert.equal(first.body_html, '<p><strong>The meter</strong> says <em>invalid</em>:</p><ul><li>Tried twice</li><li>Same error</li></ul><p>see</p>');
    assert.equal(first.body, ['The meter says invalid:', '', '• Tried twice', '• Same error', '', 'see'].join('\n'));

    const answered = await store.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'x', body_html: '<p>Open <a href="https://bitocard.com/help" onclick="x()">the help page</a>.</p>' });
    check('POST /v1/support/tickets/{id}/messages', 201, answered.json);
    assert.equal(answered.json.messages.at(-1).body_html, '<p>Open <a href="https://bitocard.com/help">the help page</a>.</p>');
    assert.equal(answered.json.messages.at(-1).body, 'Open the help page (https://bitocard.com/help).');
    const seen = (await shopper.get(`/v1/store/support/tickets/${opened.json.id}`)).json;
    assert.equal(seen.messages.at(-1).body_html, answered.json.messages.at(-1).body_html);
    const asAdmin = (await admin.get(`/v1/admin/support/tickets/${opened.json.id}`)).json;
    assert.equal(asAdmin.messages[0].body_html, first.body_html);

    // Plain text stays plain; HTML with no words is refused.
    const plain = await shopper.post(`/v1/store/support/tickets/${opened.json.id}/messages`, { body: 'Thanks <3' });
    assert.deepEqual([plain.json.messages.at(-1).body, plain.json.messages.at(-1).body_html], ['Thanks <3', null]);
    const empty = await shopper.post(`/v1/store/support/tickets/${opened.json.id}/messages`, { body: 'x', body_html: '<p><b> </b><img src=x></p>' });
    assert.deepEqual([empty.status, empty.json.error.code, empty.json.error.param], [400, 'parameter_missing', 'body_html']);
  });

  test('opened on the store, answered with staff notes the customer never sees, turns taken, reopened, resolved', async () => {
    const store = await resellerStore();
    const shopper = await customer(store.subdomain);
    const opened = await shopper.post('/v1/store/support/tickets', { subject: 'Where is my token?', category: 'order', message: 'I paid an hour ago and have no electricity token.' });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    assert.match(opened.json.reference, /^T-\d{6}$/);
    assert.deepEqual([opened.json.status, opened.json.messages.length], ['open', 1]);
    assert.equal(opened.json.mode, undefined, 'customers see no internal fields');
    assert.ok(await prisma.notification.findFirst({ where: { type: 'support.ticket_created', resellerId: store.resellerId } }), 'the store is told');
    assert.equal((await events(store.resellerId, 'support_ticket.created')).length, 1);

    const stranger = await customer(store.subdomain);
    assert.equal((await stranger.get(`/v1/store/support/tickets/${opened.json.id}`)).status, 404, 'only the customer’s own');

    const list = await store.browser.get('/v1/support/tickets');
    check('GET /v1/support/tickets', 200, list.json);
    assert.deepEqual(list.json.data.map(item => [item.id, item.requester, item.queue, item.status]), [[opened.json.id, 'customer', 'reseller', 'open']]);

    const note = await store.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'Checked: the biller is slow today.', visibility: 'staff' });
    assert.equal(note.json.status, 'open', 'a note is not an answer');
    const answered = await store.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'Your token is on the order page now.' });
    check('POST /v1/support/tickets/{id}/messages', 201, answered.json);
    assert.equal(answered.json.status, 'pending', 'the customer’s turn');
    const seen = (await shopper.get(`/v1/store/support/tickets/${opened.json.id}`)).json;
    assert.deepEqual(seen.messages.map(item => [item.author, item.author_name, item.body]), [
      ['customer', 'Chidi Okafor', 'I paid an hour ago and have no electricity token.'],
      ['reseller', null, 'Your token is on the order page now.'],
    ], 'never the staff note, never staff names');
    assert.ok(await prisma.notification.findFirst({ where: { type: 'customer.support.ticket_replied', customerId: shopper.id } }));

    const replied = await shopper.post(`/v1/store/support/tickets/${opened.json.id}/messages`, { body: 'Got it, thanks!' });
    assert.equal(replied.json.status, 'open');
    assert.equal((await events(store.resellerId, 'support_ticket.message_received')).length, 1);

    const resolved = await store.browser.post(`/v1/support/tickets/${opened.json.id}/resolve`, { note: 'Glad it arrived.' });
    check('POST /v1/support/tickets/{id}/resolve', 200, resolved.json);
    assert.equal(resolved.json.status, 'resolved');
    assert.equal((await store.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'More?' })).json.error.code, 'ticket_resolved');
    const reopened = await shopper.post(`/v1/store/support/tickets/${opened.json.id}/messages`, { body: 'Actually the token was rejected by my meter.' });
    assert.deepEqual([reopened.json.status, reopened.json.resolved_at], ['open', null], 'the customer’s reply reopens it');
    const updates = await events(store.resellerId, 'support_ticket.updated');
    assert.deepEqual(updates.map(item => item.payload && JSON.parse(item.payload).data.object.status), ['pending', 'open', 'resolved', 'open']);
  });

  test('passed to BitoCard with a note, answered by BitoCard, sent back; the store is told throughout', async () => {
    const store = await resellerStore();
    const shopper = await customer(store.subdomain);
    const opened = (await shopper.post('/v1/store/support/tickets', { subject: 'Token rejected', category: 'order', message: 'The meter rejects the token.' })).json;
    const escalated = await store.browser.post(`/v1/support/tickets/${opened.id}/escalate`, { note: 'The token looks right; please check with the biller.' });
    check('POST /v1/support/tickets/{id}/escalate', 200, escalated.json);
    assert.deepEqual([escalated.json.queue, escalated.json.status, Boolean(escalated.json.escalated_at)], ['bitocard', 'open', true]);
    assert.equal((await store.browser.post(`/v1/support/tickets/${opened.id}/escalate`, { note: 'Again, please, it is urgent.' })).json.error.code, 'ticket_not_yours');
    // The admin app's ticket page is /support/<id> (a /support/tickets/<id> link was a 404).
    const told = await prisma.notification.findFirst({ where: { type: 'admin.support.ticket_created', link: `/support/${opened.id}` } });
    assert.ok(told, 'admins are told with a link to the ticket page');

    const queue = (await admin.get('/v1/admin/support/tickets')).json.data;
    assert.ok(queue.some(item => item.id === opened.id && item.reseller_id === store.resellerId));
    const adminNote = await admin.post(`/v1/admin/support/tickets/${opened.id}/messages`, { body: 'Biller confirms a delay.', visibility: 'staff' });
    assert.equal(adminNote.json.status, 'open');
    const answer = await admin.post(`/v1/admin/support/tickets/${opened.id}/messages`, { body: 'The biller re-sent your token: try it again.' });
    assert.equal(answer.json.status, 'pending');
    const storeView = (await store.browser.get(`/v1/support/tickets/${opened.id}`)).json;
    assert.deepEqual(storeView.messages.map(item => item.author), ['customer', 'reseller', 'bitocard', 'bitocard'], 'the store sees BitoCard’s notes on its customers’ tickets');
    assert.equal(storeView.assignee_id, null);
    const customerView = (await shopper.get(`/v1/store/support/tickets/${opened.id}`)).json;
    assert.deepEqual(customerView.messages.map(item => item.author), ['customer', 'bitocard']);

    const returned = await admin.post(`/v1/admin/support/tickets/${opened.id}/return`, { note: 'Please follow up with the customer tomorrow.' });
    assert.deepEqual([returned.status, returned.json.queue, returned.json.status], [200, 'reseller', 'open']);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'support_ticket.returned', targetId: opened.id } }));
    assert.ok(await prisma.notification.findFirst({ where: { type: 'support.ticket_updated', resellerId: store.resellerId } }));
  });

  test('priority and assignment; one store never reaches another’s tickets; customers cannot flood the queue', async () => {
    const store = await resellerStore();
    const other = await resellerStore();
    const shopper = await customer(store.subdomain);
    const opened = (await shopper.post('/v1/store/support/tickets', { subject: 'Account email', category: 'account', message: 'How do I change my email?' })).json;
    const updated = await store.browser.patch(`/v1/support/tickets/${opened.id}`, { priority: 'high', assignee_id: store.userId });
    check('PATCH /v1/support/tickets/{id}', 200, updated.json);
    assert.deepEqual([updated.json.priority, updated.json.assignee_id], ['high', store.userId]);
    assert.equal((await store.browser.patch(`/v1/support/tickets/${opened.id}`, { assignee_id: other.userId })).json.error.param, 'assignee_id', 'only their own team');
    assert.equal((await other.browser.get(`/v1/support/tickets/${opened.id}`)).status, 404);

    const flood = await customer(store.subdomain);
    for (let n = 0; n < 10; n += 1) assert.equal((await flood.post('/v1/store/support/tickets', { subject: `Question ${n}`, category: 'other', message: 'Hello there' })).status, 201);
    assert.equal((await flood.post('/v1/store/support/tickets', { subject: 'One more', category: 'other', message: 'Hello there' })).json.error.code, 'too_many_tickets');
    const first = (await flood.get('/v1/store/support/tickets')).json.data.at(-1);
    assert.equal((await flood.post(`/v1/store/support/tickets/${first.id}/close`)).json.status, 'resolved');
    assert.equal((await flood.post('/v1/store/support/tickets', { subject: 'One more', category: 'other', message: 'Hello there' })).status, 201, 'closing one makes room');
  });
});

describe('BitoCard’s own store and resellers’ questions', () => {
  test('a bitocard.com customer’s ticket goes straight to BitoCard and cannot be sent back', async () => {
    const shopper = await customer(null);
    const opened = (await shopper.post('/v1/store/support/tickets', { subject: 'Card declined', category: 'payment', message: 'My card was declined twice.' })).json;
    const row = await prisma.supportTicket.findUniqueOrThrow({ where: { id: opened.id } });
    assert.equal(row.queue, 'bitocard');
    assert.equal((await admin.post(`/v1/admin/support/tickets/${opened.id}/return`, { note: 'Back to the store' })).json.error.code, 'ticket_not_returnable');
    const resolved = await admin.post(`/v1/admin/support/tickets/${opened.id}/resolve`, { note: 'Your bank released the hold.' });
    assert.equal(resolved.json.status, 'resolved');
    assert.ok(await prisma.notification.findFirst({ where: { type: 'customer.support.ticket_resolved', customerId: shopper.id } }));
  });

  test('a reseller asks BitoCard: BitoCard’s notes stay BitoCard’s, the reseller’s reply reopens, they resolve it', async () => {
    const reseller = await resellerClient(server);
    const opened = await reseller.browser.post('/v1/support/tickets', { requester: 'reseller', subject: 'Webhooks failing', category: 'technical', message: 'Deliveries fail since this morning.' });
    check('POST /v1/support/tickets', 201, opened.json);
    assert.deepEqual([opened.json.requester, opened.json.queue, opened.json.source], ['reseller', 'bitocard', 'form']);
    assert.equal((await reseller.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'A note', visibility: 'staff' })).json.error.param, 'visibility');
    await admin.post(`/v1/admin/support/tickets/${opened.json.id}/messages`, { body: 'Their endpoint returns 301.', visibility: 'staff' });
    await admin.post(`/v1/admin/support/tickets/${opened.json.id}/messages`, { body: 'Your endpoint redirects: use the final address.' });
    const got = await reseller.browser.get(`/v1/support/tickets/${opened.json.id}`);
    check('GET /v1/support/tickets/{id}', 200, got.json);
    assert.deepEqual([got.json.status, got.json.messages.map(item => item.author)], ['pending', ['reseller', 'bitocard']], 'never BitoCard’s note');
    assert.ok(await prisma.notification.findFirst({ where: { type: 'support.ticket_replied', resellerId: reseller.resellerId } }));
    const again = await reseller.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'Fixed, thanks.' });
    assert.equal(again.json.status, 'open');
    assert.equal((await reseller.browser.post(`/v1/support/tickets/${opened.json.id}/resolve`, {})).json.status, 'resolved');
  });

  test('API keys: read needs support:read, writing support:write; tickets opened by key are marked api', async () => {
    const reseller = await resellerClient(server);
    const readOnly = (await reseller.browser.post('/v1/api-keys', { name: 'Read', mode: 'test', scopes: ['support:read'] })).json.secret;
    const writer = (await reseller.browser.post('/v1/api-keys', { name: 'Write', mode: 'test', scopes: ['support:read', 'support:write'] })).json.secret;
    const api = client(server.base, { origin: null, autoIdempotency: true });
    const read = { authorization: `Bearer ${readOnly}` };
    assert.equal((await api.get('/v1/support/tickets', read)).status, 200);
    assert.equal((await api.post('/v1/support/tickets', { requester: 'reseller', subject: 'Hello', category: 'other', message: 'Hello there' }, read)).status, 403);
    const opened = await api.post('/v1/support/tickets', { requester: 'customer', subject: 'Customer asks', category: 'product', message: 'Which gift card works in Ghana?', customer_reference: 'cust_42' }, { authorization: `Bearer ${writer}` });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    assert.deepEqual([opened.json.source, opened.json.mode, opened.json.queue, opened.json.customer_reference], ['api', 'test', 'reseller', 'cust_42']);
  });
});

describe('BitoCard opens tickets for people who reached it another way, and finds tickets by search', () => {
  const adminIdOf = async email => (await prisma.user.findFirst({ where: { email, realm: 'admin' } })).id;

  test('finds customers and resellers as an admin types, and opens a ticket for a store’s customer handed to teams', async () => {
    const store = await resellerStore();
    const shopper = await customer(store.subdomain);
    const email = (await prisma.customer.findUnique({ where: { id: shopper.id } })).email;
    const finance = await adminClient(server, ['finance']);
    const support = await adminClient(server, ['support']);

    assert.deepEqual((await admin.get(`/v1/admin/support/tickets/requesters?kind=customer&q=a`)).json.data, [], 'one character finds nothing');
    const found = await admin.get(`/v1/admin/support/tickets/requesters?kind=customer&q=${encodeURIComponent(email.slice(0, 12))}`);
    assert.equal(found.status, 200);
    const match = found.json.data.find(item => item.id === shopper.id);
    assert.ok(match, 'the customer is found by their email');
    assert.equal(match.store.name, 'Ada Digital');

    const resellers = await admin.get(`/v1/admin/support/tickets/requesters?kind=reseller&q=${encodeURIComponent(store.email)}`);
    assert.ok(resellers.json.data.some(item => item.id === store.resellerId), 'a reseller is found by its owner’s email');

    const assignees = await admin.get('/v1/admin/support/tickets/assignees');
    assert.ok(assignees.json.data.some(item => item.email === support.admin.email && item.roles.includes('support')));

    const missing = await admin.post('/v1/admin/support/tickets', { requester: 'customer', subject: 'Help', category: 'order', message: 'From WhatsApp' });
    assert.equal(missing.status, 400);

    const supportId = await adminIdOf(support.admin.email);
    const opened = await admin.post('/v1/admin/support/tickets', {
      requester: 'customer',
      customer_id: shopper.id,
      subject: 'Card not received (WhatsApp)',
      category: 'order',
      priority: 'high',
      message: 'They paid an hour ago and have no code yet.',
      teams: ['finance'],
      assignee_id: supportId,
    });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    assert.equal(opened.json.source, 'staff');
    assert.equal(opened.json.queue, 'bitocard');
    assert.equal(opened.json.status, 'open');
    assert.equal(opened.json.priority, 'high');
    assert.deepEqual(opened.json.teams, ['finance']);
    assert.equal(opened.json.assignee_id, supportId);
    assert.equal(opened.json.customer_id, shopper.id);
    assert.ok(opened.json.opened_by_id);

    // The customer reads it and replies; the store sees it as passed to BitoCard; the teams and assignee are told.
    const theirs = await shopper.get(`/v1/store/support/tickets/${opened.json.id}`);
    assert.equal(theirs.status, 200);
    assert.equal(theirs.json.messages[0].body, 'They paid an hour ago and have no code yet.');
    assert.ok((await prisma.notification.findFirst({ where: { customerId: shopper.id, type: 'customer.support.ticket_replied' } })));
    const storeView = await store.browser.get(`/v1/support/tickets/${opened.json.id}`);
    assert.equal(storeView.status, 200);
    assert.ok(storeView.json.escalated_at);
    for (const who of [finance, support]) {
      const told = await prisma.notification.findFirst({ where: { userId: await adminIdOf(who.admin.email), type: 'admin.support.ticket_assigned' } });
      assert.ok(told, `${who.admin.email} is told`);
    }
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'support_ticket.opened', targetId: opened.json.id } }));

    // Finance may now read the queue, and finds it under Assigned to me (its team).
    const mine = await finance.get('/v1/admin/support/tickets?assigned=me');
    assert.equal(mine.status, 200);
    assert.ok(mine.json.data.some(item => item.id === opened.json.id));
    assert.ok(!(await support.get('/v1/admin/support/tickets?team=operations')).json.data.some(item => item.id === opened.json.id));

    // Handing it to another team tells only the newly handed.
    const operations = await adminClient(server, ['operations']);
    const updated = await admin.patch(`/v1/admin/support/tickets/${opened.json.id}`, { teams: ['finance', 'operations'] });
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.json.teams.sort(), ['finance', 'operations']);
    assert.ok(await prisma.notification.findFirst({ where: { userId: await adminIdOf(operations.admin.email), type: 'admin.support.ticket_assigned' } }));
    assert.equal((await admin.patch(`/v1/admin/support/tickets/${opened.json.id}`, { teams: ['nobody'] })).status, 400);

    // Search: by reference, subject and the customer's email, across both queues and every status.
    for (const words of [opened.json.reference, 'not received (whatsapp', email]) {
      const result = await admin.get(`/v1/admin/support/tickets?q=${encodeURIComponent(words)}`);
      assert.equal(result.status, 200);
      assert.ok(result.json.data.some(item => item.id === opened.json.id), `found by ${words}`);
    }
    assert.ok(!(await admin.get('/v1/admin/support/tickets?q=zzzz-nothing-like-this')).json.data.some(item => item.id === opened.json.id));
    // The store finds it the same way; another store never does.
    assert.ok((await store.browser.get(`/v1/support/tickets?q=${encodeURIComponent(email)}`)).json.data.some(item => item.id === opened.json.id));
    const other = await resellerStore();
    assert.equal((await other.browser.get(`/v1/support/tickets?q=${encodeURIComponent(email)}`)).json.data.length, 0);
  });

  test('a ticket for a reseller is theirs to read and reply to; a support-only admin cannot open one for nobody', async () => {
    const store = await resellerStore();
    const opened = await admin.post('/v1/admin/support/tickets', { requester: 'reseller', reseller_id: store.resellerId, subject: 'Payout account', category: 'account', message: 'Called about changing their payout bank.' });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    assert.equal(opened.json.requester, 'reseller');
    const theirs = await store.browser.get(`/v1/support/tickets/${opened.json.id}`);
    assert.equal(theirs.status, 200);
    assert.equal(theirs.json.source, 'staff');
    assert.equal((await store.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'Thanks, here is the new account.' })).status, 201);
    assert.ok(await prisma.notification.findFirst({ where: { resellerId: store.resellerId, type: 'support.ticket_created' } }));
    assert.equal((await admin.post('/v1/admin/support/tickets', { requester: 'reseller', reseller_id: '00000000-0000-4000-8000-000000000000', subject: 'X y z', category: 'other', message: 'Nobody' })).status, 400);
  });
});

describe('tagging people on tickets', () => {
  const adminIdOf = async email => (await prisma.user.findFirst({ where: { email, realm: 'admin' } })).id;

  /** A member of the store's team with the role given (any role can be tagged and handle tickets). */
  async function teamMember(store, role) {
    const staff = await resellerClient(server);
    await prisma.resellerMember.deleteMany({ where: { userId: staff.userId } });
    await prisma.resellerMember.create({ data: { resellerId: store.resellerId, userId: staff.userId, role } });
    return staff;
  }

  test('BitoCard tags any admin: each is told and finds it under Assigned to me; only admins can be tagged', async () => {
    const store = await resellerStore();
    const ops = await adminClient(server, ['operations']);
    const opsId = await adminIdOf(ops.admin.email);
    const refused = await admin.post('/v1/admin/support/tickets', { requester: 'reseller', reseller_id: store.resellerId, subject: 'Tag test', category: 'other', message: 'Tagging a reseller', tagged_ids: [store.userId] });
    assert.equal(refused.status, 400);
    assert.equal(refused.json.error.param, 'tagged_ids');
    const opened = await admin.post('/v1/admin/support/tickets', { requester: 'reseller', reseller_id: store.resellerId, subject: 'Tag test', category: 'other', message: 'Tagging an admin', tagged_ids: [opsId] });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    assert.deepEqual(opened.json.tagged_ids, [opsId]);
    assert.ok(await prisma.notification.findFirst({ where: { userId: opsId, type: 'admin.support.ticket_assigned' } }));
    assert.ok((await ops.get('/v1/admin/support/tickets?assigned=me')).json.data.some(item => item.id === opened.json.id));
    // The reseller sees none of BitoCard's people.
    assert.deepEqual((await store.browser.get(`/v1/support/tickets/${opened.json.id}`)).json.tagged_ids, []);
    const untagged = await admin.patch(`/v1/admin/support/tickets/${opened.json.id}`, { tagged_ids: [] });
    assert.deepEqual(untagged.json.tagged_ids, []);
    assert.ok(!(await ops.get('/v1/admin/support/tickets?assigned=me')).json.data.some(item => item.id === opened.json.id));
  });

  test('a store opens a ticket for its own customer found by search, assigns and tags its team; every role can handle it', async () => {
    const store = await resellerStore();
    const shopper = await customer(store.subdomain);
    const email = (await prisma.customer.findUnique({ where: { id: shopper.id } })).email;
    const developer = await teamMember(store, 'developer');
    const finance = await teamMember(store, 'finance');

    const found = await store.browser.get(`/v1/support/tickets/requesters?q=${encodeURIComponent(email.slice(0, 10))}`);
    assert.equal(found.status, 200);
    check('GET /v1/support/tickets/requesters', 200, found.json);
    assert.ok(found.json.data.some(item => item.id === shopper.id));
    const other = await resellerStore();
    assert.equal((await other.browser.get(`/v1/support/tickets/requesters?q=${encodeURIComponent(email)}`)).json.data.length, 0, 'another store never finds them');
    const team = await store.browser.get('/v1/support/tickets/assignees');
    check('GET /v1/support/tickets/assignees', 200, team.json);
    assert.ok(team.json.data.some(person => person.id === developer.userId && person.roles.includes('developer')));

    const outsider = await other.browser.post('/v1/support/tickets', { requester: 'customer', customer_id: shopper.id, subject: 'Not mine', category: 'order', message: 'Should fail' });
    assert.equal(outsider.status, 400);
    assert.equal((await store.browser.post('/v1/support/tickets', { requester: 'customer', subject: 'Bad tag', category: 'order', message: 'Tagging an outsider', tagged_ids: [other.userId] })).json.error.param, 'tagged_ids');

    const opened = await store.browser.post('/v1/support/tickets', {
      requester: 'customer',
      customer_id: shopper.id,
      subject: 'Called about a missing code',
      category: 'order',
      priority: 'urgent',
      message: 'They rang: the code did not arrive.',
      assignee_id: finance.userId,
      tagged_ids: [developer.userId],
    });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    check('POST /v1/support/tickets', 201, opened.json);
    assert.equal(opened.json.source, 'staff');
    assert.equal(opened.json.queue, 'reseller');
    assert.equal(opened.json.customer_id, shopper.id);
    assert.equal(opened.json.priority, 'urgent');
    assert.equal(opened.json.assignee_id, finance.userId);
    assert.deepEqual(opened.json.tagged_ids, [developer.userId]);

    // The customer is told and can reply; the team members handed it are told and find it under Assigned to me.
    assert.equal((await shopper.get(`/v1/store/support/tickets/${opened.json.id}`)).json.messages[0].body, 'They rang: the code did not arrive.');
    assert.ok(await prisma.notification.findFirst({ where: { customerId: shopper.id, type: 'customer.support.ticket_replied' } }));
    for (const who of [developer, finance]) {
      assert.ok(await prisma.notification.findFirst({ where: { userId: who.userId, type: 'support.ticket_assigned' } }));
      const mine = await who.browser.get('/v1/support/tickets?assigned=me');
      assert.equal(mine.status, 200, 'any team role reads tickets');
      assert.deepEqual(mine.json.data.map(item => item.id), [opened.json.id]);
    }
    assert.equal((await store.browser.get('/v1/support/tickets?assigned=me')).json.data.length, 0, 'the owner was not handed it');
    assert.equal((await developer.browser.post(`/v1/support/tickets/${opened.json.id}/messages`, { body: 'Resent the code.' })).status, 201);

    const retagged = await developer.browser.patch(`/v1/support/tickets/${opened.json.id}`, { tagged_ids: [developer.userId, store.userId] });
    assert.equal(retagged.status, 200);
    assert.deepEqual(retagged.json.tagged_ids, [developer.userId, store.userId]);
    assert.ok(await prisma.notification.findFirst({ where: { userId: store.userId, type: 'support.ticket_assigned' } }), 'the owner, newly tagged, is told');

    // Their own question to BitoCard cannot be handed to their team.
    assert.equal((await store.browser.post('/v1/support/tickets', { requester: 'reseller', subject: 'For BitoCard', category: 'other', message: 'A question', tagged_ids: [developer.userId] })).status, 400);
  });
});

describe('searching lists', () => {
  test('resellers by business, owner email or id; activity by change or who; chats by the customer', async () => {
    const store = await resellerStore();
    const byEmail = await admin.get(`/v1/admin/resellers?q=${encodeURIComponent(store.email.toUpperCase())}`);
    assert.equal(byEmail.status, 200);
    assert.deepEqual(byEmail.json.data.map(item => item.id), [store.resellerId]);
    assert.ok((await admin.get(`/v1/admin/resellers?q=${store.resellerId}`)).json.data.some(item => item.id === store.resellerId));
    assert.equal((await admin.get('/v1/admin/resellers?q=zzzz-no-such-business')).json.data.length, 0);

    await admin.patch(`/v1/admin/support/tickets/${(await admin.post('/v1/admin/support/tickets', { requester: 'reseller', reseller_id: store.resellerId, subject: 'Audit me', category: 'other', message: 'Something' })).json.id}`, { priority: 'low' });
    const activity = await admin.get(`/v1/admin/activity?q=${encodeURIComponent('support ticket opened')}`);
    assert.equal(activity.status, 200);
    assert.ok(activity.json.data.length > 0 && activity.json.data.every(entry => entry.action.includes('support_ticket')));
    assert.ok((await admin.get(`/v1/admin/activity?q=${encodeURIComponent(admin.admin.email)}`)).json.data.length > 0, 'found by who made the change');

    const shopper = await customer(store.subdomain);
    const email = (await prisma.customer.findUnique({ where: { id: shopper.id } })).email;
    const started = await shopper.post('/v1/store/support/chat/messages', { body: 'Hello, anyone there?' });
    assert.equal(started.status, 201, JSON.stringify(started.json));
    const chats = await store.browser.get(`/v1/support/chats?q=${encodeURIComponent(email)}`);
    assert.equal(chats.status, 200);
    assert.equal(chats.json.data.length, 1);
    assert.equal((await store.browser.get('/v1/support/chats?q=zzzz-nobody')).json.data.length, 0);
  });
});

describe('retention', () => {
  test('tickets resolved more than two years ago are deleted; open and recent ones stay', async () => {
    const tickets = server.app.get((await import('../dist/support/tickets.service.js')).TicketsService);
    const reseller = await resellerClient(server);
    const base = { resellerId: reseller.resellerId, mode: 'live', requester: 'reseller', queue: 'bitocard', category: 'other', subject: 'Old' };
    const old = await prisma.supportTicket.create({ data: { ...base, status: 'resolved', resolvedAt: new Date(Date.now() - 800 * 24 * 3600_000) } });
    const open = await prisma.supportTicket.create({ data: { ...base, status: 'open', createdAt: new Date(Date.now() - 800 * 24 * 3600_000) } });
    assert.ok((await tickets.purgeOld()) >= 1);
    assert.equal(await prisma.supportTicket.count({ where: { id: old.id } }), 0);
    assert.equal(await prisma.supportTicket.count({ where: { id: open.id } }), 1);
  });
});
