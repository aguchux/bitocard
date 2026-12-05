// Shared test setup. Every test file starts its own app against an empty, fully migrated database:
// - default: in-process Postgres (PGlite), so `npm test` needs nothing running;
// - `npm run test:docker`: the Docker Postgres (TEST_DATABASE_URL, a *_test database reset each time) and the
//   Upstash-compatible Redis (TEST_REDIS_REST_URL). Files then run one at a time because they share the database.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite/vector';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { Body, Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { IsInt, IsString, Min } from 'class-validator';
import { Secret, TOTP } from 'otpauth';
import { createApp } from '../dist/bootstrap.js';
import { Public, Scopes } from '../dist/auth/caller.js';

export const dockerUrl = process.env.TEST_DATABASE_URL;
export const useRedis = Boolean(process.env.TEST_REDIS_REST_URL);
export const appOrigin = 'http://localhost:3004';

/** Settings every test app starts with; tests can override any of them. */
const baseEnv = {
  // Request logs only in the Docker run, where CI needs them to diagnose failures.
  LOG_LEVEL: dockerUrl ? 'error' : 'silent',
  // High, like the other limits: in the Docker run every test file shares one Redis and one address, so signed-out
  // requests from files running at once all count together. The rate-limit tests set their own small limits.
  RATE_LIMIT_PER_MINUTE: '100000',
  ADDRESS_RATE_LIMIT_PER_MINUTE: '100000',
  AUTH_RATE_LIMIT_PER_MINUTE: '100000',
  PASSWORD_BREACH_CHECK: 'off',
  // One test app serves both products' routes (docs/UDOZO_SPINOFF_PLAN.md); product-mode.test.mjs keeps them apart.
  PRODUCT_ROUTES: 'all',
  ALLOWED_ORIGINS: `${appOrigin},https://*.bitocard.com`,
  // Udozo's instance defaults to udozo.com admins (config.ts, productDefaults); the test admins are bitocard.com's.
  ADMIN_EMAIL_DOMAINS: 'bitocard.com,golojan.co.uk',
  COOKIE_SECURE: 'off',
  RESEND_API_KEY: '',
  MAILERSEND_API_KEY: '',
  TERMII_API_KEY: '',
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  ...(useRedis ? { UPSTASH_REDIS_REST_URL: process.env.TEST_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN: process.env.TEST_REDIS_REST_TOKEN } : {}),
};

export function migrationSql() {
  const dir = new URL('../prisma/migrations/', import.meta.url);
  return readdirSync(dir)
    .filter(entry => /^\d+_/.test(entry))
    .sort()
    .map(name => readFileSync(new URL(`${name}/migration.sql`, dir), 'utf8'));
}

async function dockerDatabase(url) {
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to reset "${name}": TEST_DATABASE_URL must point at a *_test database.`);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  for (const sql of migrationSql()) await client.query(sql);
  await client.end();
  return { adapter: new PrismaPg({ connectionString: url }), close: async () => {} };
}

async function pgliteDatabase() {
  // pg_trgm (BitoCard Shop's search) and pgvector (Helen's index), as on Neon and in the Docker images.
  const db = new PGlite({ extensions: { pg_trgm, vector } });
  for (const sql of migrationSql()) await db.exec(sql);
  return { adapter: new PrismaPGlite(db), close: () => db.close() };
}

/** Configuration is read when the app is created, so env overrides apply only to that app. */
async function withEnv(overrides, fn) {
  const saved = {};
  for (const [name, value] of Object.entries(overrides)) {
    saved[name] = process.env[name];
    if (value === undefined || value === '') delete process.env[name];
    else process.env[name] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/**
 * Starts the API on a random port. `database: 'auto'` uses Docker Postgres when configured, otherwise PGlite;
 * `'pglite'` forces a private in-process database (for extra apps inside one test file).
 */
export async function startApp({ env = {}, extraModules = [], database = 'auto', staticAccounts = false, fraudControls = false, humanCheck = false } = {}) {
  const db = database === 'auto' && dockerUrl ? await dockerDatabase(dockerUrl) : await pgliteDatabase();
  const app = await withEnv({ ...baseEnv, ...env }, () => createApp({ databaseAdapter: db.adapter, extraModules }));
  // Nigeria and Ghana fund local wallets only through account numbers (migration `…_static_account_funding`). Most tests
  // are about gateway top-ups, so it starts off unless a test asks for it (`staticAccounts: true`).
  if (!staticAccounts) {
    const { PrismaService } = await import('../dist/database/prisma.service.js');
    await app.get(PrismaService).featureSwitch.deleteMany({ where: { key: 'static_account_funding' } });
  }
  // Fraud controls (one number, many accounts; spins need a confirmed number) are on in production. Tests send many
  // accounts to the same test numbers and spin without phones, so they start off unless asked (`fraudControls: true`).
  if (!fraudControls) {
    const { PrismaService } = await import('../dist/database/prisma.service.js');
    await app.get(PrismaService).fraudSettings.update({ where: { id: 1 }, data: { recipientGuard: false, spinRequiresPhone: false } });
  }
  // The human check (a puzzle before signing in or up) is on in production; tests sign in constantly, so it starts off
  // unless asked (`humanCheck: true`).
  if (!humanCheck) {
    const { PrismaService } = await import('../dist/database/prisma.service.js');
    await app.get(PrismaService).humanCheckSettings.update({ where: { id: 1 }, data: { customerSignin: false, customerSignup: false, resellerSignin: false, resellerSignup: false } });
  }
  app.useLogger(dockerUrl ? ['error'] : false);
  await app.listen(0);
  const base = (await app.getUrl()).replace('[::1]', 'localhost');
  return {
    app,
    base,
    async close() {
      await app.close();
      await db.close();
    },
  };
}

/**
 * A minimal browser-like client: keeps cookies, sends the app Origin on changes and JSON bodies.
 * `json` is the parsed body (or null); the raw Response is returned too.
 */
export function client(base, { origin = appOrigin, autoIdempotency = false } = {}) {
  const jar = new Map();
  async function request(method, path, body, headers = {}) {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...(origin && method !== 'GET' ? { origin } : {}),
        ...(autoIdempotency && method === 'POST' ? { 'idempotency-key': `auto-${Date.now()}-${Math.random()}` } : {}),
        ...headers,
      },
      // A Buffer is sent as it is (a file's bytes), anything else as JSON.
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(';');
      const [name, value] = pair.split('=');
      const expired = attributes.some(attr => /expires=Thu, 01 Jan 1970/i.test(attr) || /max-age=0/i.test(attr));
      if (expired || value === '') jar.delete(name.trim());
      else jar.set(name.trim(), value);
    }
    const text = await res.text();
    return { res, status: res.status, json: text ? JSON.parse(text) : null };
  }
  return {
    jar,
    get: (path, headers) => request('GET', path, undefined, headers),
    post: (path, body = {}, headers) => request('POST', path, body, headers),
    /** A file's bytes as the body, with its type (`POST â€¦/media/:id/content`). */
    send: (path, bytes, type) => request('POST', path, bytes, { 'content-type': type }),
    patch: (path, body = {}, headers) => request('PATCH', path, body, headers),
    put: (path, body = {}, headers) => request('PUT', path, body, headers),
    delete: (path, headers) => request('DELETE', path, undefined, headers),
  };
}

/** A local HTTP server standing in for an outside service (email provider, breach check, Google, Termii). */
export async function fakeService(handler) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const body = raw.toString('utf8');
    // `raw` keeps binary bodies (encrypted pushes) intact.
    const call = { method: req.method, url: req.url, headers: req.headers, body: body ? safeJson(body) : null, raw };
    calls.push(call);
    const reply = await handler(call);
    res.writeHead(reply.status ?? 200, reply.headers ?? { 'content-type': 'application/json' });
    res.end(typeof reply.body === 'string' || Buffer.isBuffer(reply.body) ? reply.body : JSON.stringify(reply.body ?? {}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, calls, close: () => new Promise(resolve => server.close(resolve)) };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The last code emailed to an address, read from the outbox used when no email provider is configured. */
export async function lastEmailCode(app, to) {
  const { EmailService } = await import('../dist/notifications/email.service.js');
  const message = app.get(EmailService).outbox.filter(item => item.to === to).at(-1);
  return message ? /\b(\d{6})\b/.exec(message.subject)?.[1] ?? null : null;
}

let adminCounter = 0;

/** The admin realm's address domain, sign-in routes, authenticator name and app. */
const adminRealmTest = {
  admin: { domain: 'bitocard.com', auth: '/v1/admin/auth', issuer: 'BitoCard Admin', origin: appOrigin },
};

/**
 * A signed-in admin (password plus authenticator) with the given roles, as a browser-like client.
 */
export async function adminClient(server, roles = ['super_admin'], { stepUp = true, realm = 'admin' } = {}) {
  const { AdminAuthService } = await import('../dist/auth/admin-auth.service.js');
  const settings = adminRealmTest[realm];
  const email = `admin${(adminCounter += 1)}-${Date.now()}@${settings.domain}`;
  const password = 'admin passphrase long';
  await server.app.get(AdminAuthService).createAdmin({ email, name: 'Test Admin', password, roles, realm });
  // Like the admin app, sends an Idempotency-Key with every POST.
  const browser = client(server.base, { autoIdempotency: true, origin: settings.origin });
  const { json: challenge } = await browser.post(`${settings.auth}/signin`, { email, password });
  const { json: setup } = await browser.post(`${settings.auth}/mfa/setup`, { challenge_token: challenge.challenge_token });
  const code = new TOTP({ issuer: settings.issuer, label: email, secret: Secret.fromBase32(setup.secret) }).generate();
  const verified = await browser.post(`${settings.auth}/mfa/verify`, { challenge_token: challenge.challenge_token, code });
  if (verified.status !== 200) throw new Error(`Admin sign-in failed: ${JSON.stringify(verified.json)}`);
  browser.admin = { email, secret: setup.secret, realm };
  if (!stepUp) return browser;
  // Like the admin app: a sensitive action outside the step-up window answers step_up_required, so the admin enters
  // their authenticator code (opening 5 minutes) and the action is tried again once.
  for (const method of ['post', 'patch', 'put', 'delete']) {
    const send = browser[method];
    browser[method] = async (...args) => {
      const first = await send(...args);
      if (first.status !== 403 || first.json?.error?.code !== 'step_up_required') return first;
      const opened = await browser.post(`${settings.auth}/step-up`, { code: await adminCode(server, browser) });
      if (opened.status !== 200) throw new Error(`Admin step-up failed: ${JSON.stringify(opened.json)}`);
      return send(...args);
    };
  }
  return browser;
}

/**
 * A current authenticator code for an admin client, for step-up checks. A code's time step can be used only once, so
 * this forgets the last used step first (tests may need several codes within 30 seconds).
 */
export async function adminCode(server, browser) {
  const { PrismaService } = await import('../dist/database/prisma.service.js');
  const prisma = server.app.get(PrismaService);
  const realm = browser.admin.realm ?? 'admin';
  const user = await prisma.user.findFirstOrThrow({ where: { realm, email: browser.admin.email } });
  await prisma.totpCredential.update({ where: { userId: user.id }, data: { lastUsedStep: null } });
  return new TOTP({ issuer: adminRealmTest[realm].issuer, label: browser.admin.email, secret: Secret.fromBase32(browser.admin.secret) }).generate();
}

/** A newly signed-up reseller owner. */
export async function resellerClient(server, { country = 'NG', name = 'Ada Obi', business = 'Ada Digital', mfa = true } = {}) {
  const browser = client(server.base, { autoIdempotency: true });
  const email = `owner${(adminCounter += 1)}-${Date.now()}@example.com`;
  const { status, json } = await browser.post('/v1/auth/signup', { name, email, password: 'correct horse battery', country, business_name: business });
  if (status !== 201) throw new Error(`Sign-up failed: ${JSON.stringify(json)}`);
  // Most tests are about reseller business behaviour, not the mandatory SHQ sign-in ceremony. Complete the email
  // method once for their fixture owner; the dedicated two-step tests ask for `mfa: false` and exercise setup itself.
  if (mfa) {
    const setup = await browser.post('/v1/auth/two-step/setup', { method: 'email' });
    if (setup.status !== 200) throw new Error(`Two-step setup failed: ${JSON.stringify(setup.json)}`);
    const code = await lastEmailCode(server.app, email);
    // Where emails go to a fake provider instead of the outbox, the authenticator stands in.
    if (code) {
      const confirmed = await browser.post('/v1/auth/two-step/setup/confirm', { code });
      if (confirmed.status !== 200) throw new Error(`Two-step confirmation failed: ${JSON.stringify(confirmed.json)}`);
    } else await passTwoStep(browser);
    // The fixture's own setup leaves no notice behind: tests count people's notifications from an empty inbox.
    const { PrismaService } = await import('../dist/database/prisma.service.js');
    await server.app.get(PrismaService).notification.deleteMany({ where: { userId: json.user.id, type: 'security.two_step_changed' } });
  }
  return { browser, email, userId: json.user.id, resellerId: json.memberships[0].reseller.id };
}

/**
 * Every SHQ account must use two-step sign-in, so a reseller session is pending until it is done. This finishes it for
 * a test's client: a person without a method sets up an authenticator (its secret kept on the client as `totpSecret`),
 * one with a method enters a current code. Pass `server` when the same person signs in again within 30 seconds (a
 * code's time step is used once; the last used step is forgotten first). Does nothing when the session is not pending.
 */
export async function passTwoStep(browser, server = null) {
  const session = await browser.get('/v1/auth/session');
  const state = session.json?.two_step;
  if (!state?.pending) return browser;
  const code = () => new TOTP({ secret: Secret.fromBase32(browser.totpSecret) }).generate();
  if (state.setup_required || !browser.totpSecret) {
    const setup = await browser.post('/v1/auth/two-step/setup', { method: 'authenticator' });
    if (setup.status !== 200) throw new Error(`Two-step setup failed: ${JSON.stringify(setup.json)}`);
    browser.totpSecret = setup.json.secret;
    const confirmed = await browser.post('/v1/auth/two-step/setup/confirm', { code: code() });
    if (confirmed.status !== 200) throw new Error(`Two-step confirmation failed: ${JSON.stringify(confirmed.json)}`);
    browser.recoveryCodes = confirmed.json.recovery_codes;
    return browser;
  }
  if (server) {
    const { PrismaService } = await import('../dist/database/prisma.service.js');
    const userId = session.json.user?.id;
    if (userId) await server.app.get(PrismaService).totpCredential.updateMany({ where: { userId }, data: { lastUsedStep: null } });
  }
  const verified = await browser.post('/v1/auth/two-step/verify', { code: code() });
  if (verified.status !== 200) throw new Error(`Two-step sign-in failed: ${JSON.stringify(verified.json)}`);
  return browser;
}

/** The last code texted to a number, read from the SMS outbox used when Termii is not configured. */
export async function lastSmsCode(app, to) {
  const { SmsService } = await import('../dist/notifications/sms.service.js');
  const message = app.get(SmsService).outbox.filter(item => item.to === to).at(-1);
  return message ? /\b(\d{6})\b/.exec(message.text)?.[1] ?? null : null;
}

// Fixture endpoints for testing cross-cutting behaviour, declared without decorator syntax (plain JavaScript).
class CreateThing {}
IsString()(CreateThing.prototype, 'name');
IsInt()(CreateThing.prototype, 'quantity');
Min(1)(CreateThing.prototype, 'quantity');

export const fixtureCalls = { count: 0 };
class ThingsController {
  create(body) {
    fixtureCalls.count += 1;
    if (body.name === 'explode') throw new Error('boom');
    return { id: `thing_${fixtureCalls.count}`, ...body };
  }

  accept() {
    fixtureCalls.count += 1;
    return { accepted: true };
  }
}
Reflect.defineMetadata('design:paramtypes', [CreateThing], ThingsController.prototype, 'create');
Body()(ThingsController.prototype, 'create', 0);
const createDescriptor = Object.getOwnPropertyDescriptor(ThingsController.prototype, 'create');
Post()(ThingsController.prototype, 'create', createDescriptor);
const acceptDescriptor = Object.getOwnPropertyDescriptor(ThingsController.prototype, 'accept');
Post('accept')(ThingsController.prototype, 'accept', acceptDescriptor);
HttpCode(202)(ThingsController.prototype, 'accept', acceptDescriptor);
Public()(ThingsController);
Controller('fixtures/things')(ThingsController);

// An API-key route needing the orders:write scope (for scope and plan-restriction tests).
class ScopedController {
  check() {
    return { ok: true };
  }
}
const checkDescriptor = Object.getOwnPropertyDescriptor(ScopedController.prototype, 'check');
Get()(ScopedController.prototype, 'check', checkDescriptor);
Scopes('orders:write')(ScopedController.prototype, 'check', checkDescriptor);
Controller('fixtures/scoped')(ScopedController);

export class FixturesModule {}
Module({ controllers: [ThingsController, ScopedController] })(FixturesModule);

/**
 * Lists products for a test's store without the listing checks (resellers must get a discount on discount products,
 * tested in listings.test.mjs), so fixtures keep BitoCard's default prices: everything on bitocard.com, or the given
 * products on a reseller's store.
 */
export async function listForTest(server, { resellerId, productIds } = {}) {
  const { PrismaService } = await import('../dist/database/prisma.service.js');
  const prisma = server.app.get(PrismaService);
  if (resellerId) return prisma.resellerListing.createMany({ data: productIds.map(productId => ({ resellerId, productId })), skipDuplicates: true });
  return prisma.product.updateMany({ where: { listed: false }, data: { listed: true, listedAt: new Date() } });
}

