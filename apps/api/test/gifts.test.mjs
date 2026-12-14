// Gifts (docs/BITOCARD_GIFTS_PLAN.md, phase 1): a customer sends airtime by link, paid now from their wallet (locked),
// and someone signed in at the same store claims it to their number: an ordinary checkout paid from the lock. A failed
// claim reopens the gift; cancelled, expired or failed three times, the lock goes back to the sender.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, fakeService, lastEmailCode, resellerClient, startApp } from './helpers.mjs';
import { responseChecker } from './openapi-docs.mjs';
import { fakeReloadly } from './fakes.mjs';

let server;
let reloadly;
let admin;
let prisma;
let ledger;
let gifts;
let mtn;
let airtel;
// Spaces, for senders' banners: what was stored, by key.
let bucket;
const objects = new Map();

before(async () => {
  reloadly = await fakeReloadly();
  bucket = await fakeService(call => {
    const key = decodeURIComponent(new URL(call.url, 'http://x').pathname).replace(/^\/bitocard-media\//, '');
    const stored = objects.get(key);
    if (call.method === 'PUT') {
      objects.set(key, { body: call.raw, acl: call.headers['x-amz-acl'], type: call.headers['content-type'] });
      return { status: 200, body: '' };
    }
    if (call.method === 'HEAD') return stored ? { status: 200, headers: { 'content-length': String(stored.body.length), 'content-type': stored.type }, body: '' } : { status: 404, body: '' };
    if (call.method === 'GET') return stored ? { status: 200, headers: { 'content-type': stored.type }, body: stored.body } : { status: 404, body: '' };
    if (call.method === 'DELETE') {
      objects.delete(key);
      return { status: 204, body: '' };
    }
    return { status: 405, body: '' };
  });
  const spaces = { SPACES_KEY: 'spaces-key', SPACES_SECRET: 'spaces-secret', SPACES_BUCKET: 'bitocard-media', SPACES_ENDPOINT: bucket.url, SPACES_PUBLIC_URL: 'https://media.bitocard.test', SPACES_ROOT: 'test' };
  server = await startApp({ env: { ...reloadly.env, ...spaces } });
  admin = await adminClient(server);
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  ledger = server.app.get((await import('../dist/ledger/ledger.service.js')).LedgerService);
  gifts = server.app.get((await import('../dist/gifts/gifts.service.js')).GiftsService);
  for (const source of ['open_exchange_rates', 'flutterwave']) {
    await prisma.exchangeRate.create({ data: { currency: 'NGN', source, unitsPerUsd: 1500, fetchedAt: new Date(Date.now() + 3600_000) } });
  }
  assert.equal((await admin.post('/v1/admin/suppliers/reloadly/sync')).status, 200);
  mtn = await prisma.product.findUniqueOrThrow({ where: { key: 'airtime:NG:mtn:topup' } });
  airtel = await prisma.product.findFirstOrThrow({ where: { category: 'airtime', country: 'NG', brand: 'airtel' } });
  assert.equal((await admin.post('/v1/admin/products/listing', { listed: true, product_ids: [mtn.id, airtel.id] })).status, 200);
});

after(async () => {
  await server?.close();
  await reloadly?.close();
  await bucket?.close();
});

const ledgerOk = async () => assert.equal((await admin.get('/v1/admin/ledger/check')).json.ok, true);
const giftsOn = async enabled => assert.equal((await admin.put('/v1/admin/switches/gifts', { enabled })).status, 200);

function store() {
  let token = null;
  const request = async (method, path, body) => {
    const res = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'bitocard-customer-session': token, 'bitocard-transaction-pin': '246802' } : {}),
        ...(method === 'POST' ? { 'idempotency-key': `gift-${Date.now()}-${Math.random()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.session?.token) token = json.session.token;
    return { status: res.status, json };
  };
  const upload = async (path, bytes, type) => {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), 'banner');
    const res = await fetch(`${server.base}${path}`, { method: 'POST', headers: { 'bitocard-customer-session': token }, body: form });
    return { status: res.status, json: await res.json() };
  };
  return { get: path => request('GET', path), post: (path, body = {}) => request('POST', path, body), upload };
}

/** A JPEG of the given size carrying an EXIF block with a position (which must never be published). */
function jpeg(width, height) {
  const u16 = value => Buffer.from([value >> 8, value & 0xff]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), Buffer.from('GPSDATA-IKEJA')]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), u16(exif.length + 2), exif]);
  const sof = Buffer.concat([Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08]), u16(height), u16(width), Buffer.from([0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00])]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof, sos, Buffer.from(`pixels-${Math.random()}`), Buffer.from([0xff, 0xd9])]);
}

let counter = 0;
async function customer(name = 'Chidi Okafor') {
  const shopper = store();
  const email = `gift${(counter += 1)}-${Date.now()}@example.com`;
  const signup = await shopper.post('/v1/store/account/signup', { name, email, password: 'correct horse battery', country: 'NG' });
  assert.equal(signup.status, 201, JSON.stringify(signup.json));
  assert.equal((await shopper.post('/v1/store/account/email/verify', { code: await lastEmailCode(server.app, email) })).status, 200);
  assert.equal((await shopper.post('/v1/store/account/transaction-pin/code')).status, 200);
  assert.equal((await shopper.post('/v1/store/account/transaction-pin', { code: await lastEmailCode(server.app, email), pin: '246802' })).status, 200);
  shopper.id = signup.json.customer.id;
  shopper.email = email;
  return shopper;
}

/** Money in a customer's live naira wallet (as a top-up would leave it). */
async function fund(shopper, amount) {
  await ledger.post({
    mode: 'live',
    type: 'adjustment',
    reference: `test-fund:${shopper.id}:${Date.now()}:${Math.random()}`,
    description: 'Test funds',
    lines: [
      { account: { kind: 'adjustments', currency: 'NGN' }, debit: BigInt(amount) },
      { account: { kind: 'customer_wallet', currency: 'NGN', customerId: shopper.id }, credit: BigInt(amount) },
    ],
  });
}

const balance = async (customerId, kind = 'customer_wallet') =>
  Number((await prisma.ledgerAccount.findFirst({ where: { kind, customerId, mode: 'live', currency: 'NGN' } }))?.balanceMinor ?? 0n);

const tokenOf = url => url.split('/g/')[1];

async function send(sender, body) {
  const preview = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'private', ...body, preview: true });
  assert.equal(preview.status, 201, JSON.stringify(preview.json));
  const sent = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'private', ...body, expected_amount: preview.json.amount, terms_version: preview.json.terms_version });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  return sent.json;
}

describe('gifts', () => {
  // Every request here comes from one address: room for the whole file (the limit has its own test).
  before(async () => {
    await giftsOn(true);
    assert.equal((await admin.put('/v1/admin/gifts/settings/NG', { claims_per_address_day: 1000 })).status, 200);
  });

  test('off until switched on: nothing can be sent', async () => {
    await giftsOn(false);
    const sender = await customer();
    assert.equal((await sender.get('/v1/store/gifts/options')).json.available, false);
    const refused = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'private', product_id: mtn.id, amount: 100_000 });
    assert.deepEqual([refused.status, refused.json.error.code], [403, 'gifts_unavailable']);
    await giftsOn(true);
    const options = (await sender.get('/v1/store/gifts/options')).json;
    assert.deepEqual([options.available, options.kinds, options.visibilities], [true, ['airtime', 'data', 'gift_card'], ['public', 'private']]);
  });

  test('sending locks the price from the wallet; terms, the price and the balance are checked first', async () => {
    const sender = await customer();
    const base = { kind: 'airtime', visibility: 'private', product_id: mtn.id, amount: 100_000, message: 'Happy birthday!' };
    const preview = await sender.post('/v1/store/gifts', { ...base, preview: true });
    assert.equal(preview.status, 201, JSON.stringify(preview.json));
    assert.ok(preview.json.amount > 0 && preview.json.amount <= 100_000, 'airtime never costs more than its face value');
    const noTerms = await sender.post('/v1/store/gifts', base);
    assert.deepEqual([noTerms.status, noTerms.json.error.code], [409, 'terms_not_accepted']);
    const changed = await sender.post('/v1/store/gifts', { ...base, terms_version: preview.json.terms_version, expected_amount: preview.json.amount + 1 });
    assert.equal(changed.json.error.code, 'price_changed');
    const empty = await sender.post('/v1/store/gifts', { ...base, terms_version: preview.json.terms_version });
    assert.deepEqual([empty.status, empty.json.error.code], [402, 'wallet_balance_low']);
    const link = await sender.post('/v1/store/gifts', { ...base, message: 'Call me on 0803 123 4567', terms_version: preview.json.terms_version });
    assert.deepEqual([link.status, link.json.error.param], [400, 'message']);

    await fund(sender, 500_000);
    const gift = await send(sender, base);
    assert.match(gift.url, /\/g\/bcg_[A-Za-z0-9_-]{22}$/);
    assert.match(gift.number, /^G-\d{6}$/);
    assert.deepEqual([gift.status, gift.network, gift.sender_name, gift.message], ['open', 'mtn', 'Chidi O.', 'Happy birthday!']);
    assert.equal(await balance(sender.id), 500_000 - gift.locked);
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), gift.locked);
    assert.equal((await sender.get(`/v1/store/gifts/${gift.id}`)).json.url, gift.url, 'the sender sees the link again');

    // A "From" of their own (a name or a brand) stands in for the sender's name; never a link or a number.
    const branded = await send(sender, { ...base, from_name: '  Okpogho   Kingdom ' });
    assert.equal(branded.sender_name, 'Okpogho Kingdom');
    for (const from_name of ['shop.example.com', 'Call 0803 123 4567', 'x', '<b>Hi</b>']) {
      const refused = await sender.post('/v1/store/gifts', { ...base, from_name, terms_version: preview.json.terms_version });
      assert.deepEqual([refused.status, refused.json.error.param], [400, 'from_name'], from_name);
    }
    await ledgerOk();
  });

  test("the app's signed banner upload: a link to a private staging object, PUT there by the phone, then checked and stored", async () => {
    const sender = await customer();
    const tooBig = await sender.post('/v1/store/gifts/backgrounds/uploads', { content_type: 'image/jpeg', size: 5 * 1024 * 1024 });
    assert.equal(tooBig.status, 400);
    const bytes = jpeg(1200, 630);
    const started = await sender.post('/v1/store/gifts/backgrounds/uploads', { content_type: 'image/jpeg', size: bytes.length });
    assert.equal(started.status, 201, JSON.stringify(started.json));
    assert.equal(started.json.upload.method, 'PUT');
    assert.match(started.json.upload.url, /X-Amz-Signature=/);
    assert.equal(started.json.upload.headers['x-amz-acl'], 'private');
    const early = await sender.post(`/v1/store/gifts/backgrounds/uploads/${started.json.id}/complete`);
    assert.deepEqual([early.status, early.json.error.code], [404, 'resource_missing'], 'nothing arrived yet');

    const put = await fetch(started.json.upload.url, { method: 'PUT', headers: started.json.upload.headers, body: bytes });
    assert.equal(put.status, 200);
    const staging = [...objects.keys()].find(key => key.includes(`gift-background-${sender.id}-${started.json.id}`));
    assert.ok(staging && objects.get(staging).acl === 'private', 'staged privately');

    const someoneElse = await customer('Ada Obi');
    assert.equal((await someoneElse.post(`/v1/store/gifts/backgrounds/uploads/${started.json.id}/complete`)).status, 404, "another customer cannot complete someone's upload");

    const done = await sender.post(`/v1/store/gifts/backgrounds/uploads/${started.json.id}/complete`);
    assert.equal(done.status, 201, JSON.stringify(done.json));
    assert.deepEqual([done.json.object, done.json.width, done.json.height], ['gift_background', 1200, 630]);
    const stored = [...objects.entries()].find(([key]) => done.json.url.endsWith(key));
    assert.ok(stored && stored[1].acl === 'public-read');
    assert.ok(!stored[1].body.includes('GPSDATA'), 'its location is removed');
    assert.equal(objects.has(staging), false, 'the staging copy is removed');

    const small = jpeg(400, 200);
    const again = await sender.post('/v1/store/gifts/backgrounds/uploads', { content_type: 'image/jpeg', size: small.length });
    await fetch(again.json.upload.url, { method: 'PUT', headers: again.json.upload.headers, body: small });
    const refused = await sender.post(`/v1/store/gifts/backgrounds/uploads/${again.json.id}/complete`);
    assert.deepEqual([refused.status, refused.json.error.code], [400, 'banner_too_small'], 'checked as a sent file is');

    // Kept light for the card and its link preview: over 1 MB is refused before any link is given, over 1600 pixels once checked.
    const heavy = await sender.post('/v1/store/gifts/backgrounds/uploads', { content_type: 'image/jpeg', size: 1024 * 1024 + 1 });
    assert.equal(heavy.status, 400);
    const huge = jpeg(2400, 1260);
    const third = await sender.post('/v1/store/gifts/backgrounds/uploads', { content_type: 'image/jpeg', size: huge.length });
    await fetch(third.json.upload.url, { method: 'PUT', headers: third.json.upload.headers, body: huge });
    const tooLarge = await sender.post(`/v1/store/gifts/backgrounds/uploads/${third.json.id}/complete`);
    assert.deepEqual([tooLarge.status, tooLarge.json.error.code], [400, 'banner_too_large']);
  });

  test('a banner behind the card: uploaded first (checked, its location removed, public), then named by the sender only', async () => {
    const sender = await customer();
    const small = await sender.upload('/v1/store/gifts/backgrounds', jpeg(400, 200), 'image/jpeg');
    assert.deepEqual([small.status, small.json.error.code], [400, 'banner_too_small']);
    const notImage = await sender.upload('/v1/store/gifts/backgrounds', Buffer.from('%PDF-1.4 hello'), 'image/jpeg');
    assert.equal(notImage.status, 400);
    const banner = await sender.upload('/v1/store/gifts/backgrounds', jpeg(1200, 630), 'image/jpeg');
    assert.equal(banner.status, 201, JSON.stringify(banner.json));
    assert.deepEqual([banner.json.object, banner.json.width, banner.json.height], ['gift_background', 1200, 630]);
    assert.ok(banner.json.url.startsWith(`https://media.bitocard.test/test/gifts/backgrounds/${sender.id}/`) && banner.json.url.endsWith('.jpg'), banner.json.url);
    const stored = [...objects.entries()].find(([key]) => banner.json.url.endsWith(key));
    assert.ok(stored, 'stored in Spaces');
    assert.equal(stored[1].acl, 'public-read');
    assert.ok(!stored[1].body.includes('GPSDATA'), 'its location is removed');

    const other = await customer('Ada Obi');
    await fund(other, 500_000);
    const base = { kind: 'airtime', visibility: 'public', product_id: mtn.id, amount: 100_000 };
    const someoneElses = await other.post('/v1/store/gifts', { ...base, background_id: banner.json.id, preview: true });
    assert.deepEqual([someoneElses.status, someoneElses.json.error.param], [400, 'background_id']);

    await fund(sender, 500_000);
    const gift = await send(sender, { ...base, background_id: banner.json.id });
    assert.equal(gift.background_url, banner.json.url);
    const view = await store().get(`/v1/store/gifts/claim/${tokenOf(gift.url)}`);
    assert.equal(view.json.background_url, banner.json.url, 'everyone with the link sees it');
    const plain = await send(sender, base);
    assert.equal(plain.background_url, null);
  });

  test('claimed by someone signed in: the airtime goes to their number, the rest of the lock back to the sender', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { product_id: mtn.id, amount: 100_000 });
    const token = tokenOf(gift.url);

    const view = await fetch(`${server.base}/v1/store/gifts/claim/${token}`).then(res => res.json());
    assert.deepEqual([view.status, view.face_value, view.sender_name, view.network, view.phone], ['open', 100_000, 'Chidi O.', 'mtn', null]);
    assert.equal((await fetch(`${server.base}/v1/store/gifts/claim/bcg_${'x'.repeat(22)}`)).status, 404);

    const signedOut = store();
    assert.equal((await signedOut.post(`/v1/store/gifts/claim/${token}`, { phone: '08031234567' })).status, 401);

    const friend = await customer('Ada Eze');
    const wrong = await friend.post(`/v1/store/gifts/claim/${token}`, { phone: '08021234567' });
    assert.deepEqual([wrong.status, wrong.json.error.code], [400, 'network_mismatch']);
    const claimed = await friend.post(`/v1/store/gifts/claim/${token}`, { phone: '08031234567' });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.deepEqual([claimed.json.status, claimed.json.claimed_by_you, claimed.json.phone], ['claimed', true, '+2348031234567']);

    const topup = Object.values(reloadly.state.transactions).at(-1);
    assert.match(topup.request.recipientPhone.number, /2348031234567$/);
    const row = await prisma.gift.findUniqueOrThrow({ where: { id: gift.id } });
    const checkout = await prisma.checkout.findUniqueOrThrow({ where: { id: row.checkoutId } });
    assert.deepEqual([checkout.gateway, checkout.status, checkout.customerId], ['gift', 'completed', sender.id]);
    assert.equal(await balance(sender.id), 500_000 - Number(checkout.amountMinor), 'the sender paid only the price');
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), 0);

    const mine = (await sender.get(`/v1/store/gifts/${gift.id}`)).json;
    assert.deepEqual([mine.status, mine.claimed_by], ['claimed', { phone: '+2348031234567', email: null }]);
    const notice = await prisma.notification.findFirst({ where: { customerId: sender.id, type: 'customer.gift.claimed' } });
    assert.match(notice.body, /claimed by \+2348031234567/);
    const again = await (await customer()).post(`/v1/store/gifts/claim/${token}`, { phone: '08039876543' });
    assert.equal(again.json.error.code, 'gift_already_claimed');
    await ledgerOk();
  });

  test('any network: the claimer’s number decides the product; one that cannot be supplied now leaves the gift open', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { country: 'NG', amount: 100_000 });
    assert.equal(gift.network, null);
    const friend = await customer();
    // The fake's Airtel offer cannot be priced: refused in the gift's words, nothing taken, the gift still open.
    const notNow = await friend.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08021234567' });
    assert.deepEqual([notNow.status, notNow.json.error.code], [409, 'gift_unavailable']);
    assert.equal((await sender.get(`/v1/store/gifts/${gift.id}`)).json.status, 'open');
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), gift.locked);
    const claimed = await friend.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.equal(claimed.json.status, 'claimed');
    const row = await prisma.gift.findUniqueOrThrow({ where: { id: gift.id } });
    const checkout = await prisma.checkout.findUniqueOrThrow({ where: { id: row.checkoutId } });
    const quote = await prisma.quote.findUniqueOrThrow({ where: { id: checkout.quoteId } });
    assert.equal(quote.productId, mtn.id, 'an MTN number, so MTN airtime');
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), 0);
    await ledgerOk();
  });

  test('a failed claim reopens the gift with its money back in the lock; three failures end it', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { product_id: mtn.id, amount: 100_000 });
    const token = tokenOf(gift.url);
    const friend = await customer();
    reloadly.state.orderReply = { status: 'FAILED' };
    try {
      const first = await friend.post(`/v1/store/gifts/claim/${token}`, { phone: '08031234567' });
      assert.equal(first.status, 200, JSON.stringify(first.json));
      assert.equal(first.json.status, 'open');
      assert.match(first.json.failure_reason, /could not be sent/);
      assert.equal(await balance(sender.id, 'customer_wallet_locked'), gift.locked, 'the whole lock again');
      assert.equal(await balance(sender.id), 500_000 - gift.locked);
      await friend.post(`/v1/store/gifts/claim/${token}`, { phone: '08031234567' });
      const third = await friend.post(`/v1/store/gifts/claim/${token}`, { phone: '08031234567' });
      assert.equal(third.json.status, 'failed');
    } finally {
      reloadly.state.orderReply = { status: 'SUCCESSFUL' };
    }
    assert.equal(await balance(sender.id), 500_000, 'everything back with the sender');
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), 0);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: sender.id, type: 'customer.gift.failed' } }));
    const claims = await prisma.giftClaim.findMany({ where: { giftId: gift.id } });
    assert.deepEqual(claims.map(claim => claim.outcome), ['failed', 'failed', 'failed']);
    await ledgerOk();
  });

  test('a public gift is claimed by anyone with the link, without an account; the sender sees the number', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { visibility: 'public', product_id: mtn.id, amount: 100_000 });
    assert.equal(gift.visibility, 'public');
    const named = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'public', product_id: mtn.id, amount: 100_000, recipient_email: 'a@example.com', preview: true });
    assert.deepEqual([named.status, named.json.error.param], [400, 'recipient_email']);

    const stranger = store();
    const otherStore = await fetch(`${server.base}/v1/store/gifts/claim/${tokenOf(gift.url)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `x-${Math.random()}`, 'bitocard-store': 'someone-else' },
      body: JSON.stringify({ phone: '08031234567' }),
    });
    assert.equal(otherStore.status, 404, "only at the store it was sent from");
    const claimed = await stranger.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.deepEqual([claimed.json.status, claimed.json.phone], ['claimed', '+2348031234567']);
    const row = await prisma.gift.findUniqueOrThrow({ where: { id: gift.id } });
    assert.equal(row.claimerId, null, 'claimed without an account');
    assert.deepEqual((await sender.get(`/v1/store/gifts/${gift.id}`)).json.claimed_by, { phone: '+2348031234567', email: null });
    const view = await fetch(`${server.base}/v1/store/gifts/claim/${tokenOf(gift.url)}`).then(res => res.json());
    assert.deepEqual([view.status, view.phone], ['claimed', null], 'never the number to whoever has the link');
    await ledgerOk();
  });

  test('claims are limited per gift and per address', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { visibility: 'public', product_id: mtn.id, amount: 100_000 });
    const stranger = store();
    for (let i = 0; i < 10; i += 1) {
      const wrong = await stranger.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '0802123456' + (i % 10) });
      assert.equal(wrong.json.error.code, 'network_mismatch');
    }
    const blocked = await stranger.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' });
    assert.deepEqual([blocked.status, blocked.json.error.code], [429, 'claim_limit']);

    assert.equal((await admin.put('/v1/admin/gifts/settings/NG', { claims_per_address_day: 1 })).status, 200);
    try {
      const next = await send(sender, { visibility: 'public', product_id: mtn.id, amount: 100_000 });
      const limited = await stranger.post(`/v1/store/gifts/claim/${tokenOf(next.url)}`, { phone: '08031234567' });
      assert.deepEqual([limited.status, limited.json.error.code], [429, 'claim_limit'], 'this address already tried today');
    } finally {
      await admin.put('/v1/admin/gifts/settings/NG', { claims_per_address_day: 1000 });
    }
  });

  test('two people claiming at once: one gets it, the other is told it is taken; the airtime is sent once', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { product_id: mtn.id, amount: 100_000 });
    const [a, b] = await Promise.all([customer(), customer()]);
    const sentBefore = Object.keys(reloadly.state.transactions).length;
    const results = await Promise.all([
      a.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' }),
      b.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08039876543' }),
    ]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    assert.equal(results.find(result => result.status === 409).json.error.code, 'gift_already_claimed');
    assert.equal(Object.keys(reloadly.state.transactions).length, sentBefore + 1);
    assert.equal(await prisma.checkout.count({ where: { giftId: gift.id } }), 1);
    await ledgerOk();
  });

  test('cancelled or expired: the lock goes back once; a named recipient only', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const cancelled = await send(sender, { product_id: mtn.id, amount: 100_000 });
    const done = await sender.post(`/v1/store/gifts/${cancelled.id}/cancel`);
    assert.equal(done.json.status, 'cancelled');
    assert.equal((await sender.post(`/v1/store/gifts/${cancelled.id}/cancel`)).json.error.code, 'gift_not_open');
    assert.equal(await balance(sender.id), 500_000);
    const claim = await (await customer()).post(`/v1/store/gifts/claim/${tokenOf(cancelled.url)}`, { phone: '08031234567' });
    assert.equal(claim.json.error.code, 'gift_ended');

    const named = await send(sender, { product_id: mtn.id, amount: 100_000, recipient_email: 'someone.else@example.com' });
    const stranger = await customer();
    assert.equal((await stranger.post(`/v1/store/gifts/claim/${tokenOf(named.url)}`, { phone: '08031234567' })).json.error.code, 'gift_not_for_you');
    assert.equal((await stranger.get(`/v1/store/gifts/${named.id}`)).status, 404, "never another customer's gift");

    await prisma.gift.update({ where: { id: named.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await gifts.job()).expired, 1);
    assert.equal((await gifts.job()).expired, 0, 'safe to run twice');
    assert.equal(await balance(sender.id), 500_000);
    assert.equal((await sender.get(`/v1/store/gifts/${named.id}`)).json.status, 'expired');
    await ledgerOk();
  });

  test('limits per market; admins see gifts without their link and cancel them', async () => {
    const sender = await customer();
    await fund(sender, 1_000_000);
    const set = await admin.put('/v1/admin/gifts/settings/NG', { max_per_day: 1 });
    assert.equal(set.status, 200, JSON.stringify(set.json));
    try {
      const gift = await send(sender, { product_id: mtn.id, amount: 100_000 });
      const second = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'private', product_id: mtn.id, amount: 100_000, terms_version: '2026-12-01' });
      assert.equal(second.json.error.code, 'gift_daily_limit');

      const listed = await admin.get(`/v1/admin/gifts?q=${gift.number}`);
      assert.equal(listed.json.data.length, 1);
      assert.equal(JSON.stringify(listed.json).includes('bcg_'), false, 'never the link');
      const cancelled = await admin.post(`/v1/admin/gifts/${gift.id}/cancel`, { reason: 'Reported as sent by mistake' });
      assert.equal(cancelled.json.status, 'cancelled');
      assert.ok(await prisma.auditLog.findFirst({ where: { action: 'gift.cancelled', targetId: gift.id } }));
      assert.equal(await balance(sender.id), 1_000_000);
    } finally {
      await admin.put('/v1/admin/gifts/settings/NG', { max_per_day: 20 });
    }
    await ledgerOk();
  });

  test('data: the plan is chosen when sending, and only its network can claim it', async () => {
    const plan = await prisma.product.findUniqueOrThrow({ where: { key: 'data:NG:mtn:1gb-1-day' } });
    assert.equal((await admin.post('/v1/admin/products/listing', { listed: true, product_ids: [plan.id] })).status, 200);
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { kind: 'data', product_id: plan.id });
    assert.deepEqual([gift.kind, gift.network, gift.face_value, gift.product_name], ['data', 'mtn', Number(plan.fixedValues[0]), plan.name]);
    const airtimeAsData = await sender.post('/v1/store/gifts', { kind: 'data', visibility: 'private', product_id: mtn.id, amount: 100_000, preview: true });
    assert.equal(airtimeAsData.json.error.code, 'resource_missing', 'a data gift is a data plan');

    const view = await fetch(`${server.base}/v1/store/gifts/claim/${tokenOf(gift.url)}`).then(res => res.json());
    assert.deepEqual(view.product, { name: plan.name, brand: 'mtn' });
    const friend = await customer();
    assert.equal((await friend.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08021234567' })).json.error.code, 'network_mismatch');
    const claimed = await friend.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08061234567' });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.equal(claimed.json.status, 'claimed');
    const notice = await prisma.notification.findFirst({ where: { customerId: sender.id, type: 'customer.gift.claimed' } });
    assert.match(notice.body, new RegExp(plan.name));
    await ledgerOk();
  });

  describe('gift cards', () => {
    let amazon;
    before(async () => {
      assert.equal((await admin.put('/v1/admin/gifts/settings/NG', { claims_per_address_day: 1000 })).status, 200);
      await prisma.countryCategory.upsert({
        where: { countryCode_category: { countryCode: 'NG', category: 'gift_cards' } },
        create: { countryCode: 'NG', category: 'gift_cards', enabled: true, customerVerification: false },
        update: { enabled: true, customerVerification: false },
      });
      amazon = await prisma.product.findUniqueOrThrow({ where: { key: 'gift_cards:US:amazon-us' } });
      assert.equal((await admin.post('/v1/admin/products/listing', { listed: true, product_ids: [amazon.id] })).status, 200);
    });

    const giftCard = { kind: 'gift_card', visibility: 'public', amount: 2500 };

    test('the price is locked with the market’s cushion', async () => {
      const sender = await customer();
      const at = async bps => {
        assert.equal((await admin.put('/v1/admin/gifts/settings/NG', { price_cushion_bps: bps })).status, 200);
        const preview = await sender.post('/v1/store/gifts', { ...giftCard, product_id: amazon.id, preview: true });
        assert.equal(preview.status, 201, JSON.stringify(preview.json));
        return preview.json;
      };
      const bare = await at(0);
      const cushioned = await at(1000);
      await at(500);
      assert.deepEqual([bare.face_value, bare.face_currency, bare.currency], [2500, 'USD', 'NGN']);
      assert.equal(cushioned.amount, bare.amount + Math.ceil(bare.amount / 10));
      const none = await sender.post('/v1/store/gifts', { kind: 'gift_card', visibility: 'public', amount: 2500, preview: true });
      assert.equal(none.json.error.param, 'product_id');
    });

    test('claimed by anyone with the link to an email: the code goes there only, the sender sees it masked', async () => {
      const sender = await customer();
      await fund(sender, 10_000_000);
      const gift = await send(sender, { ...giftCard, product_id: amazon.id });
      const anyone = store();
      const noEmail = await anyone.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' });
      assert.deepEqual([noEmail.status, noEmail.json.error.param], [400, 'email']);
      const claimed = await anyone.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { email: 'Ada.Friend@Example.com' });
      assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
      assert.deepEqual([claimed.json.status, claimed.json.email, claimed.json.phone], ['claimed', 'ada.friend@example.com', null]);

      const { EmailService } = await import('../dist/notifications/email.service.js');
      const emailed = server.app.get(EmailService).outbox.filter(item => item.to === 'ada.friend@example.com');
      assert.equal(emailed.length, 1, 'the code is emailed to the claimer');
      assert.equal(server.app.get(EmailService).outbox.some(item => item.to === sender.email && /AMZ-/.test(JSON.stringify(item))), false, 'never to the sender');

      const row = await prisma.gift.findUniqueOrThrow({ where: { id: gift.id } });
      const order = await prisma.order.findFirstOrThrow({ where: { id: (await prisma.checkout.findUniqueOrThrow({ where: { id: row.checkoutId } })).orderId } });
      assert.equal(order.recipient.gift, 'claimer', 'its order page is proved by the claimer’s email');
      const checkout = (await sender.get(`/v1/store/checkouts/${row.checkoutId}`)).json;
      assert.equal(checkout.status, 'completed');
      assert.equal(checkout.order.deliveries, undefined, 'the sender never sees the codes');
      assert.equal(checkout.recipient.email, 'a***@example.com');
      assert.equal(checkout.recipient.gift, undefined);
      const mine = (await sender.get(`/v1/store/gifts/${gift.id}`)).json;
      assert.deepEqual(mine.claimed_by, { phone: null, email: 'a***@example.com' });
      await ledgerOk();
    });

    test('a gift card giveaway: each mobile number claims once, confirmed by a texted code', async () => {
      const { SmsService } = await import('../dist/notifications/sms.service.js');
      const sms = server.app.get(SmsService);
      const codeFor = to => [...sms.outbox].reverse().find(item => item.to === to)?.text.match(/\b(\d{6})\b/)?.[1];
      const sender = await customer();
      await fund(sender, 50_000_000);
      const gift = await send(sender, { ...giftCard, product_id: amazon.id, claims: 3 });
      const token = tokenOf(gift.url);
      const anyone = store();
      const view = (await anyone.get(`/v1/store/gifts/claim/${token}`)).json;
      assert.deepEqual([view.confirm_number, view.number_country, view.country], [true, 'NG', 'US']);

      const noNumber = await anyone.post(`/v1/store/gifts/claim/${token}`, { email: 'one@example.com' });
      assert.deepEqual([noNumber.status, noNumber.json.error.param], [400, 'phone']);
      const noCode = await anyone.post(`/v1/store/gifts/claim/${token}`, { email: 'one@example.com', phone: '08035551001' });
      assert.deepEqual([noCode.status, noCode.json.error.code, noCode.json.error.param], [400, 'parameter_missing', 'code']);
      const notSent = await anyone.post(`/v1/store/gifts/claim/${token}`, { email: 'one@example.com', phone: '08035551001', code: '123456' });
      assert.equal(notSent.json.error.code, 'code_expired', 'no code was sent to that number');

      const sent = await anyone.post(`/v1/store/gifts/claim/${token}/code`, { phone: '0803 555 1001' });
      assert.equal(sent.status, 200, JSON.stringify(sent.json));
      assert.equal(sent.json.phone, '+2348035551001');
      const soon = await anyone.post(`/v1/store/gifts/claim/${token}/code`, { phone: '08035551001' });
      assert.deepEqual([soon.status, soon.json.error.code], [429, 'code_limit'], 'one a minute');
      const code = codeFor('+2348035551001');
      assert.ok(code, 'the code is texted to the number');
      const wrong = await anyone.post(`/v1/store/gifts/claim/${token}`, { email: 'one@example.com', phone: '08035551001', code: code === '000000' ? '111111' : '000000' });
      assert.equal(wrong.json.error.code, 'code_invalid');
      const first = await anyone.post(`/v1/store/gifts/claim/${token}`, { email: 'one@example.com', phone: '+234 803 555 1001', code });
      assert.equal(first.status, 200, JSON.stringify(first.json));
      assert.deepEqual([first.json.your_claim, first.json.giveaway.left], ['delivered', 2]);

      // The same number with another email address, in any format, signed in or not: refused, before and after a code.
      const replay = await anyone.post(`/v1/store/gifts/claim/${token}`, { email: 'two@example.com', phone: '08035551001', code });
      assert.deepEqual([replay.status, replay.json.error.code, replay.json.error.param], [409, 'giveaway_already_claimed', 'phone']);
      const again = await store().post(`/v1/store/gifts/claim/${token}/code`, { phone: '2348035551001' });
      assert.deepEqual([again.status, again.json.error.code], [409, 'giveaway_already_claimed'], 'no code for a number that has claimed');
      const friend = await customer();
      const signedIn = await friend.post(`/v1/store/gifts/claim/${token}`, { email: 'three@example.com', phone: '0803-555-1001', code });
      assert.equal(signedIn.json.error.code, 'giveaway_already_claimed');

      // Another number claims with its own code; a code is for its own number only.
      assert.equal((await friend.post(`/v1/store/gifts/claim/${token}/code`, { phone: '08035551002' })).status, 200);
      const crossed = await friend.post(`/v1/store/gifts/claim/${token}`, { email: 'four@example.com', phone: '08035551003', code: codeFor('+2348035551002') });
      assert.equal(crossed.json.error.code, 'code_expired');
      const second = await friend.post(`/v1/store/gifts/claim/${token}`, { email: 'four@example.com', phone: '08035551002', code: codeFor('+2348035551002') });
      assert.equal(second.json.your_claim, 'delivered');
      const rows = await prisma.giftClaim.findMany({ where: { giftId: gift.id, outcome: 'delivered' } });
      assert.equal(new Set(rows.map(row => row.numberHash)).size, 2);
      assert.ok(rows.every(row => row.numberHash && row.numberHash !== row.phoneHash), 'the number is kept beside the email address');
      await ledgerOk();
    });

    test('no gift card giveaways where codes cannot be texted; single gift cards need no number', async () => {
      const sender = await customer();
      await fund(sender, 50_000_000);
      const before = await prisma.country.findUniqueOrThrow({ where: { code: 'NG' }, select: { smsProvider: true, smsProviders: true } });
      await prisma.country.update({ where: { code: 'NG' }, data: { smsProvider: null, smsProviders: [] } });
      try {
        const refused = await sender.post('/v1/store/gifts', { ...giftCard, product_id: amazon.id, claims: 2, preview: true });
        assert.deepEqual([refused.status, refused.json.error.code], [409, 'giveaway_unavailable']);
      } finally {
        await prisma.country.update({ where: { code: 'NG' }, data: before });
      }
      const single = await send(sender, { ...giftCard, product_id: amazon.id });
      assert.equal((await store().get(`/v1/store/gifts/claim/${tokenOf(single.url)}`)).json.confirm_number, false);
      const noCode = await store().post(`/v1/store/gifts/claim/${tokenOf(single.url)}/code`, { phone: '08035551009' });
      assert.deepEqual([noCode.status, noCode.json.error.code], [409, 'code_not_needed']);
    });

    test('a private gift card goes to the claimer’s own email unless they give another', async () => {
      const sender = await customer();
      await fund(sender, 10_000_000);
      const gift = await send(sender, { ...giftCard, visibility: 'private', product_id: amazon.id });
      const friend = await customer('Ada Eze');
      const claimed = await friend.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, {});
      assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
      assert.equal(claimed.json.email, friend.email);
    });

    test('a price past the lock: the gift waits for its sender to add the difference, then can be claimed', async () => {
      assert.equal((await admin.put('/v1/admin/gifts/settings/NG', { price_cushion_bps: 0 })).status, 200);
      try {
        const sender = await customer();
        await fund(sender, 10_000_000);
        const gift = await send(sender, { ...giftCard, product_id: amazon.id });
        // The price rises by 1,000 after sending: the same as giving 1,000 of the lock back.
        await prisma.gift.update({ where: { id: gift.id }, data: { lockedMinor: BigInt(gift.locked - 1000) } });
        await ledger.post({
          mode: 'live',
          type: 'gift_unlock',
          reference: `test:${gift.id}:short`,
          description: 'Test',
          lines: [
            { account: { kind: 'customer_wallet_locked', currency: 'NGN', customerId: sender.id }, debit: 1000n },
            { account: { kind: 'customer_wallet', currency: 'NGN', customerId: sender.id }, credit: 1000n },
          ],
        });
        const anyone = store();
        const waits = await anyone.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { email: 'friend@example.com' });
        assert.deepEqual([waits.status, waits.json.error.code], [409, 'gift_needs_funds']);
        assert.equal((await fetch(`${server.base}/v1/store/gifts/claim/${tokenOf(gift.url)}`).then(res => res.json())).needs_funds, true);
        const mine = (await sender.get(`/v1/store/gifts/${gift.id}`)).json;
        assert.deepEqual([mine.status, mine.needs], ['open', 1000]);
        assert.ok(await prisma.notification.findFirst({ where: { customerId: sender.id, type: 'customer.gift.needs_funds' } }));
        assert.equal((await anyone.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { email: 'friend@example.com' })).json.error.code, 'gift_needs_funds');

        const preview = await sender.post(`/v1/store/gifts/${gift.id}/add-funds`, { preview: true });
        assert.deepEqual([preview.status, preview.json.amount], [200, 1000]);
        assert.equal((await sender.post(`/v1/store/gifts/${gift.id}/add-funds`, { expected_amount: 999 })).json.error.code, 'price_changed');
        const added = await sender.post(`/v1/store/gifts/${gift.id}/add-funds`, { expected_amount: 1000 });
        assert.deepEqual([added.status, added.json.needs, added.json.locked], [200, null, gift.locked]);
        assert.equal((await sender.post(`/v1/store/gifts/${gift.id}/add-funds`, {})).json.error.code, 'gift_funded', 'added once');
        const claimed = await anyone.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { email: 'friend@example.com' });
        assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
        assert.equal(await balance(sender.id, 'customer_wallet_locked'), 0);
        await ledgerOk();
      } finally {
        await admin.put('/v1/admin/gifts/settings/NG', { price_cushion_bps: 500 });
      }
    });
  });

  describe("resellers' own gifts (the API)", () => {
    const sandbox = { 'bitocard-mode': 'test' };
    let check;
    let walletService;
    before(async () => {
      check = await responseChecker(server.app);
      walletService = server.app.get((await import('../dist/ledger/wallet.service.js')).WalletService);
    });

    /** A reseller with a (draft) store and money in their sandbox wallet. */
    async function reseller(amount = 5_000_000) {
      const owner = await resellerClient(server);
      const created = await owner.browser.post('/v1/stores', { name: 'Ada Gifts', subdomain: `adagift${Date.now().toString(36)}${counter++}` });
      assert.equal(created.status, 201, JSON.stringify(created.json));
      owner.storeId = created.json.id;
      await walletService.adjust(null, { resellerId: owner.resellerId, mode: 'test', balance: 'funding', amount, reason: 'Test funding' });
      return owner;
    }
    const wallet = async owner => (await owner.browser.get('/v1/wallet', sandbox)).json;
    const events = (resellerId, type) => prisma.event.findMany({ where: { resellerId, type }, orderBy: { createdAt: 'asc' } });

    async function make(owner, body = {}) {
      const base = { kind: 'airtime', product_id: mtn.id, amount: 100_000, customer_reference: 'cust_8842', sender_name: 'Chidi Okafor', message: 'Happy birthday!', ...body };
      const preview = await owner.browser.post('/v1/gifts', { ...base, preview: true }, sandbox);
      assert.equal(preview.status, 201, JSON.stringify(preview.json));
      check('POST /v1/gifts', 201, preview.json);
      const made = await owner.browser.post('/v1/gifts', { ...base, expected_amount: preview.json.amount }, sandbox);
      assert.equal(made.status, 201, JSON.stringify(made.json));
      check('POST /v1/gifts', 201, made.json);
      return made.json;
    }

    test('made through the API: held from the wallet, claimed by anyone with the link as an order on their account', async () => {
      const owner = await reseller();
      const changed = await owner.browser.post('/v1/gifts', { kind: 'airtime', product_id: mtn.id, amount: 100_000, customer_reference: 'c1', sender_name: 'Chidi', expected_amount: 1 }, sandbox);
      assert.equal(changed.json.error.code, 'price_changed');
      const gift = await make(owner);
      assert.deepEqual([gift.source, gift.visibility, gift.status, gift.customer_reference, gift.sender_name, gift.store_id, gift.order_id], ['api', 'public', 'open', 'cust_8842', 'Chidi O.', owner.storeId, null]);
      // Its store is not published yet: the link is on bitocard.com's neutral claim page.
      assert.match(gift.url, /^https?:\/\/[^/]*\/g\/bcg_[A-Za-z0-9_-]{22}$/);
      assert.doesNotMatch(gift.url, /adagift/);
      assert.ok(gift.locked > 0 && gift.locked <= 100_000, 'airtime costs the reseller no more than its face value');
      assert.deepEqual([(await wallet(owner)).available, (await wallet(owner)).reserved], [5_000_000 - gift.locked, gift.locked]);
      assert.equal((await events(owner.resellerId, 'gift.created')).length, 1);
      const created = JSON.parse((await events(owner.resellerId, 'gift.created'))[0].payload).data.object;
      assert.equal(created.url, undefined, 'events never carry the link');

      // The page shows the store's brand; another store's address does not claim it.
      const view = await fetch(`${server.base}/v1/store/gifts/claim/${tokenOf(gift.url)}`).then(res => res.json());
      assert.deepEqual([view.store.name, view.store.subdomain, view.sender_name], ['Ada Gifts', 'bitocard', 'Chidi O.']);
      const elsewhere = await fetch(`${server.base}/v1/store/gifts/claim/${tokenOf(gift.url)}`, { method: 'POST', headers: { 'content-type': 'application/json', 'bitocard-store': 'someoneelse', 'idempotency-key': `g-${Math.random()}` }, body: JSON.stringify({ phone: '08031234567' }) });
      assert.equal(elsewhere.status, 404);

      const claimer = store();
      const claimed = await claimer.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' });
      assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
      assert.deepEqual([claimed.json.status, claimed.json.phone], ['claimed', '+2348031234567']);
      const mine = (await owner.browser.get(`/v1/gifts/${gift.id}`, sandbox)).json;
      check('GET /v1/gifts/{id}', 200, mine);
      assert.deepEqual([mine.status, mine.claimed_by], ['claimed', { phone: '+2348031234567', email: null }]);
      const order = (await owner.browser.get(`/v1/orders/${mine.order_id}`, sandbox)).json;
      assert.deepEqual([order.status, order.customer_reference, order.recipient.phone], ['completed', 'cust_8842', '+2348031234567']);
      // The gift's hold went back; the order took what it cost.
      assert.deepEqual([(await wallet(owner)).available, (await wallet(owner)).reserved], [5_000_000 - order.charged, 0]);
      assert.equal((await events(owner.resellerId, 'gift.claimed')).length, 1);
      assert.equal((await claimer.post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' })).json.error.code, 'gift_already_claimed');
      const list = (await owner.browser.get('/v1/gifts?source=api', sandbox)).json;
      check('GET /v1/gifts', 200, list);
      assert.deepEqual(list.data.map(item => item.id), [gift.id]);
      await ledgerOk();
    });

    test('a failed claim holds the money again and reopens the gift; the third ends it with everything back', async () => {
      const owner = await reseller();
      const gift = await make(owner, { simulate: 'failed' });
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const claimed = await store().post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08161234567' });
        assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
        const now = (await owner.browser.get(`/v1/gifts/${gift.id}`, sandbox)).json;
        assert.equal(now.claim_failures, attempt);
        if (attempt < 3) {
          assert.deepEqual([now.status, now.order_id], ['open', null]);
          assert.match(now.failure_reason, /could not be sent/);
          assert.deepEqual([(await wallet(owner)).available, (await wallet(owner)).reserved], [5_000_000 - gift.locked, gift.locked]);
        } else {
          assert.equal(now.status, 'failed');
          assert.deepEqual([(await wallet(owner)).available, (await wallet(owner)).reserved], [5_000_000, 0]);
        }
      }
      assert.equal((await events(owner.resellerId, 'gift.failed')).length, 1);
      await ledgerOk();
    });

    test('cancelled or expired: the hold goes back once; store customers’ gifts are listed without their link', async () => {
      const owner = await reseller();
      const gift = await make(owner);
      const cancelled = await owner.browser.post(`/v1/gifts/${gift.id}/cancel`, {}, sandbox);
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
      check('POST /v1/gifts/{id}/cancel', 200, cancelled.json);
      assert.equal(cancelled.json.status, 'cancelled');
      assert.equal((await owner.browser.post(`/v1/gifts/${gift.id}/cancel`, {}, sandbox)).json.error.code, 'gift_not_open');
      assert.deepEqual([(await wallet(owner)).available, (await wallet(owner)).reserved], [5_000_000, 0]);
      assert.equal((await store().post(`/v1/store/gifts/claim/${tokenOf(gift.url)}`, { phone: '08031234567' })).json.error.code, 'gift_ended');

      const later = await make(owner);
      await gifts.job(new Date(Date.now() + 365 * 24 * 3600_000));
      assert.equal((await owner.browser.get(`/v1/gifts/${later.id}`, sandbox)).json.status, 'expired');
      assert.deepEqual([(await wallet(owner)).available, (await wallet(owner)).reserved], [5_000_000, 0]);
      assert.deepEqual([(await events(owner.resellerId, 'gift.cancelled')).length, (await events(owner.resellerId, 'gift.expired')).length], [1, 1]);

      // A gift a customer of their store sent: listed, never its link, and only its sender cancels it.
      const theirs = await prisma.gift.create({
        data: {
          storeId: owner.storeId, resellerId: owner.resellerId, senderId: owner.storeId, mode: 'test', kind: 'airtime', visibility: 'public', country: 'NG',
          faceValueMinor: 100_000n, faceCurrency: 'NGN', lockedMinor: 100_000n, currency: 'NGN', senderName: 'Ngozi A.', tokenHash: `h-${Date.now()}`, tokenSealed: 'x', termsVersion: '2026-12-01', expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      const listed = (await owner.browser.get('/v1/gifts?source=store', sandbox)).json.data;
      assert.deepEqual(listed.map(item => [item.id, item.url, item.claimed_by]), [[theirs.id, null, null]]);
      assert.equal((await owner.browser.post(`/v1/gifts/${theirs.id}/cancel`, {}, sandbox)).json.error.code, 'gift_sent_by_customer');
      await ledgerOk();
    });

    test('only public gifts, only where switched on, only verified accounts live; keys need the gifts scopes', async () => {
      const owner = await reseller();
      const base = { kind: 'airtime', product_id: mtn.id, amount: 100_000, customer_reference: 'c1', sender_name: 'Chidi' };
      assert.equal((await owner.browser.post('/v1/gifts', { ...base, visibility: 'private' }, sandbox)).status, 400);
      const live = await owner.browser.post('/v1/gifts', base);
      assert.deepEqual([live.status, live.json.error.code], [403, 'reseller_not_verified']);
      await giftsOn(false);
      try {
        assert.equal((await owner.browser.post('/v1/gifts', base, sandbox)).json.error.code, 'gifts_unavailable');
      } finally {
        await giftsOn(true);
      }
      const key = await owner.browser.post('/v1/api-keys', { name: 'Gifts reader', mode: 'test', scopes: ['gifts:read'], store_id: owner.storeId });
      assert.equal(key.status, 201, JSON.stringify(key.json));
      const bearer = (method, path, body) =>
        fetch(`${server.base}${path}`, { method, headers: { authorization: `Bearer ${key.json.secret}`, 'content-type': 'application/json', 'idempotency-key': `k-${Math.random()}` }, body: body ? JSON.stringify(body) : undefined }).then(async res => ({ status: res.status, json: await res.json() }));
      assert.equal((await bearer('GET', '/v1/gifts')).status, 200);
      assert.equal((await bearer('POST', '/v1/gifts', { ...base, preview: true })).status, 403);
    });
  });
});

// Phase 5: giveaways (one link, many claims, each number and account once, funded by the sender) and the referral
// link-up (signing up through a gift's link counts as the sender's referral).
describe('giveaways', () => {
  const claimAnon = (token, phone) => store().post(`/v1/store/gifts/claim/${token}`, { phone });
  const paid = async giftId => (await prisma.checkout.findMany({ where: { giftId, status: 'completed' } })).reduce((sum, row) => sum + Number(row.amountMinor), 0);

  test('one link, many claims: each number once, the sender never, then all claimed and the rest back to the sender', async () => {
    const sender = await customer();
    await fund(sender, 1_000_000);
    const preview = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'public', product_id: mtn.id, amount: 100_000, claims: 3, preview: true });
    assert.equal(preview.status, 201, JSON.stringify(preview.json));
    assert.deepEqual([preview.json.claims, preview.json.amount], [3, preview.json.per_claim * 3]);
    const named = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'private', product_id: mtn.id, amount: 100_000, claims: 3, recipient_email: 'a@example.com', preview: true });
    assert.deepEqual([named.status, named.json.error.param], [400, 'recipient_email']);
    const tooMany = await sender.post('/v1/store/gifts', { kind: 'airtime', visibility: 'public', product_id: mtn.id, amount: 100_000, claims: 101, preview: true });
    assert.deepEqual([tooMany.status, tooMany.json.error.param], [400, 'claims']);

    const gift = await send(sender, { visibility: 'public', product_id: mtn.id, amount: 100_000, claims: 3 });
    assert.deepEqual(gift.giveaway, { claims: 3, left: 3, delivered: 0, per_claim: preview.json.per_claim });
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), preview.json.amount);
    const token = tokenOf(gift.url);

    const own = await sender.post(`/v1/store/gifts/claim/${token}`, { phone: '08035550009' });
    assert.deepEqual([own.status, own.json.error.code], [403, 'own_gift']);

    const first = await claimAnon(token, '08035550001');
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.deepEqual([first.json.status, first.json.your_claim, first.json.giveaway.left, first.json.giveaway.delivered], ['open', 'delivered', 2, 1]);
    const again = await claimAnon(token, '08035550001');
    assert.deepEqual([again.status, again.json.error.code], [409, 'giveaway_already_claimed'], 'each number once');
    const friend = await customer();
    assert.equal((await friend.post(`/v1/store/gifts/claim/${token}`, { phone: '08035550002' })).json.your_claim, 'delivered');
    const twice = await friend.post(`/v1/store/gifts/claim/${token}`, { phone: '08035550004' });
    assert.deepEqual([twice.status, twice.json.error.code], [409, 'giveaway_already_claimed'], 'each account once');
    assert.equal((await friend.get(`/v1/store/gifts/claim/${token}`)).json.claimed_by_you, true);

    const last = await claimAnon(token, '08035550003');
    assert.deepEqual([last.json.status, last.json.giveaway.left], ['claimed', 0]);
    const late = await claimAnon(token, '08035550005');
    assert.deepEqual([late.status, late.json.error.code], [409, 'gift_all_claimed']);

    const spent = await paid(gift.id);
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), 0, 'nothing left locked');
    assert.equal(await balance(sender.id), 1_000_000 - spent, 'only what the three claims cost');
    assert.equal((await prisma.gift.findUniqueOrThrow({ where: { id: gift.id } })).lockedMinor, 0n);
    assert.ok(await prisma.notification.findFirst({ where: { customerId: sender.id, type: 'customer.gift.claimed' } }));
    await ledgerOk();
  });

  test('a failed claim gives its place (and the number) back; cancelling unlocks what is left once', async () => {
    const sender = await customer();
    await fund(sender, 1_000_000);
    const gift = await send(sender, { visibility: 'public', product_id: mtn.id, amount: 100_000, claims: 2 });
    const token = tokenOf(gift.url);
    reloadly.state.orderReply = { status: 'FAILED' };
    let failed;
    try {
      failed = await claimAnon(token, '08035550011');
    } finally {
      reloadly.state.orderReply = { status: 'SUCCESSFUL' };
    }
    assert.equal(failed.status, 200, JSON.stringify(failed.json));
    assert.deepEqual([failed.json.your_claim, failed.json.giveaway.left, failed.json.status], ['failed', 2, 'open']);
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), gift.locked, 'its price is back in the lock');

    assert.equal((await claimAnon(token, '08035550011')).json.your_claim, 'delivered', 'the number may try again');
    const spent = await paid(gift.id);
    const cancelled = await sender.post(`/v1/store/gifts/${gift.id}/cancel`);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
    assert.deepEqual([cancelled.json.status, cancelled.json.giveaway.delivered], ['cancelled', 1]);
    assert.equal(await balance(sender.id, 'customer_wallet_locked'), 0);
    assert.equal(await balance(sender.id), 1_000_000 - spent);
    assert.equal((await claimAnon(token, '08035550012')).json.error.code, 'gift_ended');
    const outcomes = (await prisma.giftClaim.findMany({ where: { giftId: gift.id, outcome: { in: ['held', 'delivered', 'failed'] } } })).map(row => row.outcome).sort();
    assert.deepEqual(outcomes, ['delivered', 'failed']);
    await ledgerOk();
  });

  test('two people claiming the last place at once: one gets it', async () => {
    const sender = await customer();
    await fund(sender, 1_000_000);
    const gift = await send(sender, { visibility: 'public', product_id: mtn.id, amount: 100_000, claims: 2 });
    const token = tokenOf(gift.url);
    await claimAnon(token, '08035550021');
    const results = await Promise.all([claimAnon(token, '08035550022'), claimAnon(token, '08035550023')]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    assert.equal(await prisma.checkout.count({ where: { giftId: gift.id, status: 'completed' } }), 2);
    await ledgerOk();
  });

  test('signing up through a bitocard.com gift counts as its sender’s referral; a referral code wins', async () => {
    const sender = await customer();
    await fund(sender, 500_000);
    const gift = await send(sender, { visibility: 'public', product_id: mtn.id, amount: 100_000 });
    const signUp = async extra => {
      const shopper = store();
      const res = await shopper.post('/v1/store/account/signup', { name: 'Ada Obi', email: `ref${(counter += 1)}-${Date.now()}@example.com`, password: 'correct horse battery', country: 'NG', ...extra });
      assert.equal(res.status, 201, JSON.stringify(res.json));
      return (await prisma.customer.findUniqueOrThrow({ where: { id: res.json.customer.id } })).referredById;
    };
    assert.equal(await signUp({ gift_token: tokenOf(gift.url) }), sender.id);
    assert.equal(await signUp({ gift_token: 'bcg_AAAAAAAAAAAAAAAAAAAAAA' }), null, 'a gift that does not exist names nobody');
    const bad = await store().post('/v1/store/account/signup', { name: 'Ada Obi', email: `bad${Date.now()}@example.com`, password: 'correct horse battery', country: 'NG', gift_token: 'nope' });
    assert.equal(bad.status, 400);
    const inviter = await customer();
    const code = (await inviter.get('/v1/store/account/referrals')).json.code;
    assert.equal(await signUp({ gift_token: tokenOf(gift.url), referral_code: code }), inviter.id);
  });
});
