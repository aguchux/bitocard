// BitoCard's agent skill for resellers (skills/bitocard-api, installed with `npx skills add`): its generated references
// match the API document and the docs guides, its metadata follows the Agent Skills format, every reference it links
// exists, every operation and event a key can meet is described in full, and the client it hands to resellers keeps
// one Idempotency-Key across retries and never retries a refusal.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const skill = join(root, 'skills', 'bitocard-api');
const read = file => readFileSync(join(skill, file), 'utf8').replace(/\r\n/g, '\n');

describe('the bitocard-api agent skill', () => {
  test('its generated references are up to date (run node scripts/agent-skill.mjs)', () => {
    execFileSync(process.execPath, [join(root, 'scripts', 'agent-skill.mjs'), '--check'], { stdio: 'pipe' });
  });

  test('its metadata follows the Agent Skills format', () => {
    const text = read('SKILL.md');
    const front = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '';
    const name = front.match(/^name: (.+)$/m)?.[1];
    const description = front.match(/^description: (.+)$/m)?.[1] ?? '';
    assert.equal(name, 'bitocard-api', 'the name matches its folder');
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(description.length > 100 && description.length <= 1024, 'a description of at most 1024 characters');
    assert.ok(text.split('\n').length < 500, 'SKILL.md stays under 500 lines; details go in references/');
  });

  test('every reference it links exists, and every endpoint it names is a real operation', () => {
    const text = read('SKILL.md');
    const links = [...text.matchAll(/\]\((references\/[^)]+)\)/g)].map(([, path]) => path);
    assert.ok(links.length >= 10);
    for (const link of links) assert.ok(existsSync(join(skill, link)), `${link} exists`);
    const openapi = JSON.parse(readFileSync(join(root, 'apps', 'api', 'openapi.json'), 'utf8'));
    const known = new Set(Object.entries(openapi.paths).flatMap(([path, item]) => Object.keys(item).map(method => `${method.toUpperCase()} ${path}`)));
    const named = [...text.matchAll(/`(GET|POST|PUT|PATCH|DELETE) (\/v1\/[^`?\s]+)/g)].map(([, method, path]) => `${method} ${path}`);
    assert.ok(named.length >= 8);
    for (const op of named) assert.ok(known.has(op), `${op} is in the API document`);
  });

  test('every operation and event an API key can meet has its full reference, linked from SKILL.md', () => {
    const openapi = JSON.parse(readFileSync(join(root, 'apps', 'api', 'openapi.json'), 'utf8'));
    const text = read('SKILL.md');
    const areas = readdirSync(join(skill, 'references', 'api'));
    for (const area of areas) assert.ok(text.includes(`(references/api/${area})`), `SKILL.md links api/${area}`);
    const all = areas.map(area => read(`references/api/${area}`)).join('\n');
    for (const [path, item] of Object.entries(openapi.paths)) {
      for (const [method, op] of Object.entries(item)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(method) || op['x-bitocard-auth'] === 'session' || op.tags?.[0] === 'Authentication') continue;
        assert.ok(all.includes(`## \`${method.toUpperCase()} ${path}\``), `${method.toUpperCase()} ${path} is described in full`);
      }
    }
    const events = read('references/events.md');
    for (const type of Object.keys(openapi.webhooks ?? {})) assert.ok(events.includes(`## \`${type}\``), `${type} is described in full`);
  });

  test('it never names a supplier', () => {
    const references = readdirSync(join(skill, 'references'), { recursive: true }).filter(name => String(name).endsWith('.md')).map(name => `references/${String(name).replace(/\\/g, '/')}`);
    const all = ['SKILL.md', ...references].map(read).join('\n');
    for (const supplier of ['Reloadly', 'Zendit', 'VTpass', 'Prestmit', 'pawaPay', 'Remita', "Africa's Talking", 'VPNresellers', 'Nexway']) {
      assert.ok(!all.includes(supplier), `${supplier} is never named`);
    }
  });
});

describe("the skill's Node.js client", () => {
  let server;
  let base;
  const seen = [];
  let script = [];

  before(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, key: req.headers['idempotency-key'], auth: req.headers.authorization, body });
        const [status, payload, headers = {}] = script.shift() ?? [500, {}];
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(payload));
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  /** The client exactly as the skill gives it, pointed at the fake server. */
  async function client() {
    const doc = read('references/client-examples.md');
    const source = doc.match(/```js\n(\/\/ bitocard\.js[\s\S]*?)```/)[1].replace("const BASE = 'https://api.bitocard.com';", `const BASE = '${base}';`);
    assert.ok(source.includes(`'${base}'`), 'the client names its base address');
    const file = join(mkdtempSync(join(tmpdir(), 'bitocard-skill-')), 'bitocard.mjs');
    writeFileSync(file, source.replace(/await sleep\(/g, 'await sleep(0 * '));
    return import(pathToFileURL(file).href);
  }

  test('a POST retried after a 503 and a 429 keeps its Idempotency-Key, then returns the answer', async () => {
    process.env.BITOCARD_API_KEY = 'bc_test_skill';
    const { bitocard } = await client();
    seen.length = 0;
    script = [[503, { error: { type: 'api_error', code: 'api_error' } }], [429, { error: { type: 'rate_limit_error' } }, { 'retry-after': '1' }], [201, { object: 'order', id: 'o1', status: 'completed' }]];
    const order = await bitocard('POST', '/v1/orders', { idempotencyKey: 'sale-42-order', body: { quote_id: 'q1' } });
    assert.equal(order.id, 'o1');
    assert.equal(seen.length, 3);
    assert.deepEqual(seen.map(call => call.key), ['sale-42-order', 'sale-42-order', 'sale-42-order']);
    assert.ok(seen.every(call => call.auth === 'Bearer bc_test_skill' && call.body === '{"quote_id":"q1"}'));
  });

  test('a refusal is never retried and comes back with its code and request ID', async () => {
    const { bitocard, BitoCardError } = await client();
    seen.length = 0;
    script = [[402, { error: { type: 'invalid_request_error', code: 'insufficient_funds', message: 'Top up.', request_id: 'req_1' } }]];
    await assert.rejects(bitocard('POST', '/v1/orders', { idempotencyKey: 'k', body: { quote_id: 'q1' } }), error => {
      assert.ok(error instanceof BitoCardError);
      assert.equal(error.status, 402);
      assert.equal(error.code, 'insufficient_funds');
      assert.equal(error.requestId, 'req_1');
      return true;
    });
    assert.equal(seen.length, 1);
  });

  test('GET sends no Idempotency-Key and passes its query', async () => {
    const { bitocard } = await client();
    seen.length = 0;
    script = [[200, { object: 'list', data: [], has_more: false }]];
    await bitocard('GET', '/v1/orders', { query: { customer_reference: 'cust 1', status: undefined } });
    assert.equal(seen[0].key, undefined);
    assert.equal(seen[0].url, '/v1/orders?customer_reference=cust+1');
  });
});
