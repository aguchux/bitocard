import { z } from 'zod';

/**
 * SHQ's implementation guides: step-by-step wizards for resellers. `api` is for resellers selling from their own website
 * or app (white label, through the API); `store` for those building on BitoCard's hosted store (a BitoCard subdomain or
 * their own domain). Each guide is content, not code: BitoCard's admins edit it in the admin app (Helen > Implementation
 * guides) and Helen drafts changes for them to publish (`edit_guide`). Until an admin publishes a version, SHQ shows
 * the default below.
 */
export const guideKeys = ['api', 'store'] as const;
export type GuideKey = (typeof guideKeys)[number];

/** What SHQ can tick off from the reseller's own account, so each step shows whether it is done. */
export const guideChecks = {
  identity_verified: 'The owner’s identity check passed',
  test_key: 'A sandbox API key exists',
  test_call: 'A sandbox API call was made',
  sandbox_funded: 'The sandbox wallet holds money',
  test_order: 'A sandbox order was placed',
  webhook_endpoint: 'A sandbox webhook endpoint is on',
  webhook_delivered: 'A sandbox webhook was delivered',
  live_active: 'BitoCard activated the account for live selling',
  live_key: 'A live API key exists',
  live_funded: 'The live wallet holds money',
  store_created: 'A store exists',
  design_published: 'A store home page is published',
  products_listed: 'Products are listed for the stores',
  prices_set: 'Your own prices or markups are set',
  store_published: 'A store is published',
  checkout_live: 'A store takes live payments',
  domain_connected: 'A store has its own domain working',
} as const;
export type GuideCheck = keyof typeof guideChecks;
const checkKeys = Object.keys(guideChecks) as [GuideCheck, ...GuideCheck[]];

export const codeLanguages = ['bash', 'node', 'python', 'php', 'json', 'dns', 'text'] as const;

/** An address in SHQ (`/store/new`) or an https:// page (the API docs). */
const href = z
  .string()
  .trim()
  .max(300)
  .refine(
    value => (value.startsWith('/') && !value.startsWith('//')) || /^https:\/\/[^\s]+$/.test(value) || /^\{\{(docs_url|store_url|api_url)\}\}(\/[^\s]*)?$/.test(value),
    'Use an SHQ path such as /store/new, an https:// address, or one starting {{docs_url}}.',
  );

const line = (max: number) => z.string().trim().min(1).max(max);

export const guideStepSchema = z.object({
  /** Stable, for progress and for Helen's edits: lower-case letters, digits and hyphens. */
  id: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use lower-case letters, digits and hyphens.'),
  title: line(80),
  summary: line(200),
  /** Paragraphs separated by a blank line; lines starting "- " are a list; **bold** and `code` work. */
  body: line(4000),
  /** The SHQ screen this step happens on, opened from the step. */
  screen: z.object({ path: href, label: line(60) }).nullable().default(null),
  /** Screen by screen: what the reseller sees and does there, in order. */
  shows: z.array(line(300)).max(12).default([]),
  code: z
    .array(z.object({ language: z.enum(codeLanguages), label: line(40), code: z.string().min(1).max(6000) }))
    .max(8)
    .default([]),
  tips: z.array(line(300)).max(8).default([]),
  links: z.array(z.object({ label: line(60), href })).max(6).default([]),
  /** Done when every check is true for the reseller (none: the reseller marks it done). */
  checks: z.array(z.enum(checkKeys)).max(4).default([]),
});

export const guideSchema = z
  .object({
    title: line(80),
    intro: line(600),
    steps: z.array(guideStepSchema).min(1).max(30),
  })
  .superRefine((guide, ctx) => {
    const seen = new Set<string>();
    guide.steps.forEach((step, index) => {
      if (seen.has(step.id)) ctx.addIssue({ code: 'custom', path: ['steps', index, 'id'], message: `Two steps are called ${step.id}.` });
      seen.add(step.id);
    });
  });

export type GuideStep = z.infer<typeof guideStepSchema>;
export type GuideContent = z.infer<typeof guideSchema>;

/**
 * Placeholders a step's words, code and paths may use; SHQ fills them in with the reseller's own values:
 * {{api_url}}, {{docs_url}}, {{store_url}}, {{subdomain}}, {{currency}}, {{country}}, {{business}}.
 */
export const guidePlaceholders = ['api_url', 'docs_url', 'store_url', 'subdomain', 'currency', 'country', 'business'] as const;

const step = (input: z.input<typeof guideStepSchema>) => guideStepSchema.parse(input);

const curlAccount = `curl {{api_url}}/v1/account \\
  -H "Authorization: Bearer $BITOCARD_API_KEY"`;

const nodeClient = `// bitocard.js: one small client for every call (Node.js 18+, no packages needed).
import { randomUUID } from 'node:crypto';

const API = '{{api_url}}';
const KEY = process.env.BITOCARD_API_KEY; // bc_test_… in the sandbox, bc_live_… live

export async function bitocard(method, path, body, idempotencyKey) {
  const headers = { Authorization: 'Bearer ' + KEY };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // Every POST needs an Idempotency-Key. Keep the same key when you retry the same request.
  if (method === 'POST') headers['Idempotency-Key'] = idempotencyKey ?? randomUUID();
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) {
    const error = new Error(json.error?.message ?? 'BitoCard request failed');
    Object.assign(error, { status: res.status, code: json.error?.code, param: json.error?.param, requestId: json.error?.request_id });
    throw error;
  }
  return json;
}

const account = await bitocard('GET', '/v1/account');
console.log(account.reseller.name, account.authenticated_as.mode); // "{{business}}" "test"`;

const pythonClient = `# bitocard.py: one small client for every call (pip install requests).
import os, uuid, requests

API = "{{api_url}}"
KEY = os.environ["BITOCARD_API_KEY"]  # bc_test_… in the sandbox, bc_live_… live

def bitocard(method, path, body=None, idempotency_key=None):
    headers = {"Authorization": f"Bearer {KEY}"}
    if method == "POST":
        # Every POST needs an Idempotency-Key. Keep the same key when you retry the same request.
        headers["Idempotency-Key"] = idempotency_key or str(uuid.uuid4())
    res = requests.request(method, API + path, json=body, headers=headers, timeout=30)
    data = res.json()
    if not res.ok:
        error = data.get("error", {})
        raise RuntimeError(f"{res.status_code} {error.get('code')}: {error.get('message')} ({error.get('request_id')})")
    return data

account = bitocard("GET", "/v1/account")
print(account["reseller"]["name"], account["authenticated_as"]["mode"])`;

const phpClient = `<?php
// bitocard.php: one small client for every call (PHP 8, cURL).
function bitocard(string $method, string $path, ?array $body = null, ?string $idempotencyKey = null): array {
    $headers = ['Authorization: Bearer ' . getenv('BITOCARD_API_KEY'), 'Content-Type: application/json'];
    if ($method === 'POST') {
        // Every POST needs an Idempotency-Key. Keep the same key when you retry the same request.
        $headers[] = 'Idempotency-Key: ' . ($idempotencyKey ?? bin2hex(random_bytes(16)));
    }
    $ch = curl_init('{{api_url}}' . $path);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_POSTFIELDS => $body === null ? null : json_encode($body),
    ]);
    $data = json_decode(curl_exec($ch), true);
    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($status >= 400) {
        throw new RuntimeException($status . ' ' . $data['error']['code'] . ': ' . $data['error']['message']);
    }
    return $data;
}

$account = bitocard('GET', '/v1/account');
echo $account['reseller']['name'] . ' ' . $account['authenticated_as']['mode'];`;

const nodeVerify = `// webhook.js: Express, verifying BitoCard-Signature before trusting anything.
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyBitoCardSignature(rawBody, header, secret, now = Math.floor(Date.now() / 1000)) {
  const parts = String(header ?? '').split(',').map(part => part.trim().split('='));
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1]);
  if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > 300) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex'));
  return parts.some(([key, value]) => key === 'v1' && value?.length === expected.length && timingSafeEqual(Buffer.from(value), expected));
}

const app = express();
app.post('/webhooks/bitocard', express.raw({ type: 'application/json' }), (req, res) => {
  const body = req.body.toString('utf8');
  if (!verifyBitoCardSignature(body, req.get('BitoCard-Signature'), process.env.BITOCARD_WEBHOOK_SECRET)) return res.sendStatus(400);
  const event = JSON.parse(body);
  res.sendStatus(200);           // 1. acknowledge within 10 seconds
  queue.add('bitocard', event);  // 2. process later; skip event.id values you have handled
});`;

const pythonVerify = `# webhook.py: Flask, verifying BitoCard-Signature before trusting anything.
import hashlib, hmac, os, time
from flask import Flask, abort, request

def verify_bitocard_signature(raw_body: bytes, header: str, secret: str) -> bool:
    parts = [p.strip().split("=", 1) for p in (header or "").split(",")]
    timestamp = next((v[0] for k, *v in parts if k == "t" and v), None)
    if not timestamp or not timestamp.isdigit() or abs(int(time.time()) - int(timestamp)) > 300:
        return False
    expected = hmac.new(secret.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    return any(k == "v1" and v and hmac.compare_digest(v[0], expected) for k, *v in parts)

app = Flask(__name__)

@app.post("/webhooks/bitocard")
def bitocard_webhook():
    if not verify_bitocard_signature(request.get_data(), request.headers.get("BitoCard-Signature", ""), os.environ["BITOCARD_WEBHOOK_SECRET"]):
        abort(400)
    enqueue(request.get_json())  # process later; skip event ids you have handled
    return "", 200`;

const phpVerify = `<?php
// webhook.php: verify BitoCard-Signature before trusting anything.
function verifyBitoCardSignature(string $rawBody, string $header, string $secret): bool {
    $timestamp = null; $signatures = [];
    foreach (explode(',', $header) as $part) {
        [$key, $value] = array_pad(explode('=', trim($part), 2), 2, '');
        if ($key === 't') $timestamp = $value;
        if ($key === 'v1') $signatures[] = $value;
    }
    if (!ctype_digit((string) $timestamp) || abs(time() - (int) $timestamp) > 300) return false;
    $expected = hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
    foreach ($signatures as $signature) {
        if (hash_equals($expected, $signature)) return true;
    }
    return false;
}

$body = file_get_contents('php://input');
if (!verifyBitoCardSignature($body, $_SERVER['HTTP_BITOCARD_SIGNATURE'] ?? '', getenv('BITOCARD_WEBHOOK_SECRET'))) {
    http_response_code(400);
    exit;
}
$event = json_decode($body, true);
http_response_code(200);
// Queue $event for processing; skip $event['id'] values you have handled.`;

/** The API guide: a reseller selling BitoCard's catalogue from their own website or app, under their own brand. */
export const defaultApiGuide: GuideContent = guideSchema.parse({
  title: 'Sell from your own website or app',
  intro:
    'A step-by-step guide to selling BitoCard’s catalogue under your own brand through the API: your customers never see BitoCard. Work through it in the sandbox first (test money, simulated orders), then go live. Each step ticks itself off as your account does it.',
  steps: [
    step({
      id: 'how-it-works',
      title: 'How it works',
      summary: 'Your website or app asks BitoCard for prices and orders; BitoCard fulfils them and tells you the outcome.',
      body: 'Everything BitoCard sells is available through one REST API at `{{api_url}}`. Your own system stays in charge of your customers, your prices and your payments: BitoCard is the supplier behind it.\n\nEvery sale is the same four moves:\n- **Catalogue**: list the products you want to sell, with your price for each value.\n- **Quote**: lock the price and check the recipient (a phone, meter or smartcard number) for 10 minutes.\n- **Order**: place the quote. Your wholesale cost is taken from your pre-funded wallet.\n- **Outcome**: the order completes (with codes or a confirmation), or fails and your money is returned. Webhooks tell your server either way.\n\nAmounts are always **whole minor units** of your wallet currency ({{currency}}): `150000` means 1,500.00.',
      shows: [
        'Your customer chooses a product on your website or app.',
        'Your server asks BitoCard for a quote and shows your customer the price.',
        'Your customer pays you, the way you already take payments.',
        'Your server places the order; BitoCard delivers and sends a webhook.',
        'You show your customer what was delivered (a gift card code, an airtime confirmation, a token).',
      ],
      tips: ['Sandbox keys start with `bc_test_` and live keys with `bc_live_`. The address is the same: the key decides which world you are in.', 'Nothing in the sandbox touches real money or real suppliers.'],
      links: [
        { label: 'API reference', href: '{{docs_url}}/reference' },
        { label: 'Quickstart', href: '{{docs_url}}/guides/quickstart' },
      ],
    }),
    step({
      id: 'verify-business',
      title: 'Verify your business',
      summary: 'Start the identity check now: you need it to go live, and it can take a little while.',
      body: 'You can build and test everything in the sandbox without it, but live selling, live keys and withdrawals need the business owner’s passed identity check, and then BitoCard’s activation. Start it now so it is done by the time your integration is ready.',
      screen: { path: '/settings/verification', label: 'Settings › Identity check' },
      shows: [
        'Open Settings › Identity check.',
        'Choose whether you sell as an individual or a registered business.',
        'Press Start the check: you are taken to the secure verification page.',
        'Have your ID ready; you will take photos of it and a short selfie video.',
        'Back in SHQ, the card says In review until BitoCard decides; you are notified.',
      ],
      checks: ['identity_verified'],
    }),
    step({
      id: 'sandbox-key',
      title: 'Create a sandbox API key',
      summary: 'A test key lets your code call the API without touching real money.',
      body: 'Make sure SHQ is in **Sandbox** (the switch at the top right), then create a key. The key is shown **once**: copy it straight into your server’s environment. Never put it in a mobile app, a browser or your code repository: anyone with it can spend your wallet.',
      screen: { path: '/developers/keys', label: 'Developers › API keys' },
      shows: [
        'Switch SHQ to Sandbox with the Live/Sandbox switch at the top right.',
        'Open Developers › API keys and press Create key.',
        'Name it after where it will run (for example "Website server") and choose its store if you have several.',
        'Leave every scope ticked for now; you can make tighter keys later.',
        'Copy the key that starts with bc_test_. It will not be shown again.',
      ],
      code: [
        { language: 'bash', label: 'Shell', code: 'export BITOCARD_API_KEY="bc_test_…"' },
        { language: 'text', label: '.env file', code: '# .env (never commit this file)\nBITOCARD_API_KEY=bc_test_…\nBITOCARD_WEBHOOK_SECRET=whsec_…' },
      ],
      tips: ['Lost a key? Revoke it and create another; nothing else changes.'],
      checks: ['test_key'],
    }),
    step({
      id: 'first-call',
      title: 'Make your first call',
      summary: 'Check your key with GET /v1/account, and set up one small client for every later call.',
      body: '`GET /v1/account` tells you which account and mode your key belongs to. The client below is all you need for the rest of the guide: it adds your key, an `Idempotency-Key` on every POST, and turns BitoCard’s errors into exceptions with their `code` and `request_id`.',
      code: [
        { language: 'bash', label: 'cURL', code: curlAccount },
        { language: 'node', label: 'Node.js', code: nodeClient },
        { language: 'python', label: 'Python', code: pythonClient },
        { language: 'php', label: 'PHP', code: phpClient },
        {
          language: 'json',
          label: 'Response',
          code: '{\n  "object": "account",\n  "reseller": { "object": "reseller", "id": "8b1f…", "name": "{{business}}", "country": "{{country}}", "status": "pending" },\n  "authenticated_as": { "type": "api_key", "api_key_id": "3c9e…", "mode": "test", "scopes": ["catalogue:read", "…"] }\n}',
        },
      ],
      tips: ['Every sandbox call you make appears in Developers › API logs, with what you sent, what came back and why it failed.'],
      links: [{ label: 'Authentication', href: '{{docs_url}}/guides/authentication' }],
      checks: ['test_call'],
    }),
    step({
      id: 'fund-sandbox',
      title: 'Fund your sandbox wallet',
      summary: 'Orders are paid from your wallet. In the sandbox you add test money and simulate the payment.',
      body: 'BitoCard never sells on credit: an order needs enough in your wallet to cover your wholesale cost. Start a top-up, then simulate its payment. You can also do it from SHQ’s Wallet › Top-ups while in Sandbox.',
      screen: { path: '/wallet/top-ups', label: 'Wallet › Top-ups' },
      code: [
        {
          language: 'bash',
          label: 'cURL',
          code: 'curl -X POST {{api_url}}/v1/wallet/top-ups \\\n  -H "Authorization: Bearer $BITOCARD_API_KEY" \\\n  -H "Idempotency-Key: $(uuidgen)" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"amount": 5000000}\'\n\n# then, with the top-up\'s id:\ncurl -X POST {{api_url}}/v1/wallet/top-ups/TOP_UP_ID/simulate \\\n  -H "Authorization: Bearer $BITOCARD_API_KEY" \\\n  -H "Idempotency-Key: $(uuidgen)" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"outcome": "succeeded"}\'',
        },
        {
          language: 'node',
          label: 'Node.js',
          code: "import { bitocard } from './bitocard.js';\n\nconst topUp = await bitocard('POST', '/v1/wallet/top-ups', { amount: 5000000 });\nawait bitocard('POST', '/v1/wallet/top-ups/' + topUp.id + '/simulate', { outcome: 'succeeded' });\n\nconst wallet = await bitocard('GET', '/v1/wallet');\nconsole.log('Available:', wallet.available, wallet.currency);",
        },
      ],
      checks: ['sandbox_funded'],
    }),
    step({
      id: 'catalogue',
      title: 'Show your catalogue',
      summary: 'Read the products you can sell and your price for each value, then show them in your own design.',
      body: 'Each product has a stable `id` and `key`, a `category`, a `country`, the face values it comes in (or a range for any-amount products) and `pricing`: your wholesale price and, if you set them in SHQ, your own prices. Cache the catalogue on your server for a few minutes rather than reading it on every page view.\n\nYou decide what your customers pay. Your markups and fixed prices from Catalogue › Pricing are applied here and in quotes, within BitoCard’s price cap.',
      screen: { path: '/catalogue', label: 'Catalogue › Products' },
      code: [
        { language: 'bash', label: 'cURL', code: 'curl "{{api_url}}/v1/catalogue/products?category=airtime&country={{country}}" \\\n  -H "Authorization: Bearer $BITOCARD_API_KEY"' },
        {
          language: 'node',
          label: 'Node.js',
          code: "import { bitocard } from './bitocard.js';\n\nconst { data: products } = await bitocard('GET', '/v1/catalogue/products?category=gift_cards&limit=50');\nfor (const product of products) {\n  // Show product.name, its logo_url and its values to your customers, in your own design.\n  console.log(product.id, product.name, product.pricing);\n}",
        },
        {
          language: 'python',
          label: 'Python',
          code: 'from bitocard import bitocard\n\nproducts = bitocard("GET", "/v1/catalogue/products?category=data&country={{country}}")["data"]\nfor product in products:\n    print(product["id"], product["name"], product["pricing"])',
        },
      ],
      tips: ['Lists are paged: pass `starting_after` with the last id while `has_more` is true.', 'BitoCard never names its suppliers: what you see is what your customers can buy.'],
      links: [{ label: 'Pagination', href: '{{docs_url}}/guides/pagination' }],
    }),
    step({
      id: 'quote',
      title: 'Lock the price with a quote',
      summary: 'A quote holds the price, your cost and the recipient check for 10 minutes.',
      body: 'Ask for a quote when your customer is ready to buy. Airtime and data need a mobile number from the product’s country; bills and pay-TV a meter or smartcard number, which BitoCard checks and returns with the account holder’s name for your customer to confirm. Gift cards and software can name the customer’s email for delivery under your store’s name.\n\nShow your customer the quote’s `price`. Use your own `customer_reference` to find their orders later.',
      code: [
        {
          language: 'node',
          label: 'Node.js',
          code: "const quote = await bitocard('POST', '/v1/quotes', {\n  product_id: 'PRODUCT_ID',\n  face_value: 100000,                       // 1,000.00 in minor units\n  recipient: { phone: '+2348031234567' },   // airtime and data\n  customer_reference: 'cust_1042',          // your own id for the customer\n});\nconsole.log(quote.id, quote.price, quote.expires_at);",
        },
        {
          language: 'python',
          label: 'Python',
          code: 'quote = bitocard("POST", "/v1/quotes", {\n    "product_id": "PRODUCT_ID",\n    "face_value": 100000,\n    "recipient": {"phone": "+2348031234567"},\n    "customer_reference": "cust_1042",\n})\nprint(quote["id"], quote["price"], quote["expires_at"])',
        },
        {
          language: 'php',
          label: 'PHP',
          code: "$quote = bitocard('POST', '/v1/quotes', [\n    'product_id' => 'PRODUCT_ID',\n    'face_value' => 100000,\n    'recipient' => ['phone' => '+2348031234567'],\n    'customer_reference' => 'cust_1042',\n]);\necho $quote['price'];",
        },
      ],
      tips: ['A quote that expires is simply asked for again; nothing was charged.'],
      links: [{ label: 'Orders guide', href: '{{docs_url}}/guides/orders' }],
    }),
    step({
      id: 'order',
      title: 'Place the order',
      summary: 'Place the quote once your customer has paid you. Processing is not failed.',
      body: 'Send the quote’s id. Store the `Idempotency-Key` with your own order before you call, and reuse it if you retry (after a timeout, for example): BitoCard then answers with the same order instead of placing a second one.\n\nThe order comes back as:\n- `completed`: delivered. `deliveries` holds what your customer receives.\n- `processing`: the supplier has not confirmed yet. **This is not a failure.** Wait for the webhook or read the order again; never place it again.\n- `failed`: nothing was delivered and your wallet was given its money back.\n\nIn the sandbox, rehearse each outcome with `"simulate": "pending"` or `"simulate": "failed"`.',
      code: [
        {
          language: 'node',
          label: 'Node.js',
          code: "// The key is saved with your own order first, so a retry reuses it.\nconst idempotencyKey = myOrder.bitocardKey ?? (myOrder.bitocardKey = crypto.randomUUID());\nawait db.save(myOrder);\n\nconst order = await bitocard('POST', '/v1/orders', { quote_id: quote.id }, idempotencyKey);\nif (order.status === 'completed') showDelivery(order);\nelse if (order.status === 'processing') showWaiting(order); // the webhook will finish it\nelse refundMyCustomer(order);                                // failed: your wallet was refunded",
        },
        {
          language: 'bash',
          label: 'cURL',
          code: 'curl -X POST {{api_url}}/v1/orders \\\n  -H "Authorization: Bearer $BITOCARD_API_KEY" \\\n  -H "Idempotency-Key: 6f0d3c3e-2b7a-4d5e-9c1f-0a1b2c3d4e5f" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"quote_id": "QUOTE_ID", "simulate": "pending"}\'',
        },
      ],
      checks: ['test_order'],
    }),
    step({
      id: 'delivery',
      title: 'Show what was delivered',
      summary: 'Codes, PINs and tokens are only on the single order: read them there and show them to your customer.',
      body: 'Lists and webhooks never carry codes. When an order completes, read it with `GET /v1/orders/:id` and show its `deliveries` to your customer: a gift card code and PIN, a software licence key, an electricity token, or a top-up confirmation.\n\nTreat codes like cash: show them only to the customer who bought them, never write them to logs, and do not email them from a shared inbox.',
      code: [
        { language: 'bash', label: 'cURL', code: 'curl {{api_url}}/v1/orders/ORDER_ID \\\n  -H "Authorization: Bearer $BITOCARD_API_KEY"' },
        {
          language: 'json',
          label: 'Delivery',
          code: '{\n  "object": "order",\n  "status": "completed",\n  "deliveries": [\n    { "kind": "gift_card", "code": "SANDBOX-7K2M-9QXA", "pin": "4417", "serial": null, "details": {} }\n  ]\n}',
        },
      ],
      tips: ['Each order also has its own order page link (`access.url`) you can give your customer, branded as your store.'],
    }),
    step({
      id: 'webhooks',
      title: 'Receive webhooks',
      summary: 'Let BitoCard tell your server when orders complete or fail, instead of asking over and over.',
      body: 'Add an endpoint in SHQ (or with `POST /v1/webhook-endpoints`). Its secret (`whsec_…`) is shown once: put it in your server’s environment. On every delivery:\n- verify the `BitoCard-Signature` header on the **raw** body, and refuse anything older than 5 minutes;\n- reply `2xx` within 10 seconds, then do the work from a queue;\n- skip event ids you have already handled (each event may come more than once);\n- keep the newest version of an object (events can arrive out of order).',
      screen: { path: '/developers/webhooks', label: 'Developers › Webhooks' },
      shows: [
        'Open Developers › Webhooks (still in Sandbox) and press Add endpoint.',
        'Enter your https:// address, for example https://yourshop.com/webhooks/bitocard.',
        'Choose the events (order.completed and order.failed at least), or every event.',
        'Copy the signing secret that starts with whsec_. It will not be shown again.',
        'Press Send test event to check your endpoint answers 200.',
      ],
      code: [
        { language: 'node', label: 'Node.js', code: nodeVerify },
        { language: 'python', label: 'Python', code: pythonVerify },
        { language: 'php', label: 'PHP', code: phpVerify },
      ],
      links: [
        { label: 'Webhooks guide', href: '{{docs_url}}/guides/webhooks' },
        { label: 'Every event type', href: '{{docs_url}}/reference/webhook-events/order.completed' },
      ],
      checks: ['webhook_endpoint'],
    }),
    step({
      id: 'test-webhooks',
      title: 'Test the whole flow',
      summary: 'Place sandbox orders that complete, wait and fail, and watch your server handle each.',
      body: 'Run your real checkout against the sandbox three times: once normally, once with `simulate: "pending"` (then finish it from the order’s page in SHQ) and once with `simulate: "failed"`. Your server should show the codes, wait patiently, and give your customer their money back, in that order.\n\nIf your server was down, catch up with `GET /v1/events?since=<last event id>`: the API, not the webhook, is the record.',
      screen: { path: '/developers/events', label: 'Developers › Events' },
      shows: [
        'Developers › Webhooks shows each delivery with its response code; Resend any that failed.',
        'Developers › Events lists every event, oldest first.',
        'Orders › All orders shows each sandbox order; a processing one has Simulate buttons.',
      ],
      code: [
        {
          language: 'bash',
          label: 'Catch up',
          code: 'curl "{{api_url}}/v1/events?since=LAST_EVENT_ID&type=order.completed" \\\n  -H "Authorization: Bearer $BITOCARD_API_KEY"',
        },
      ],
      checks: ['webhook_delivered'],
    }),
    step({
      id: 'errors',
      title: 'Handle errors and retries',
      summary: 'Every error has a type, a code and a request id. Retry only what is safe to retry.',
      body: 'Errors always look like `{ "error": { "type", "code", "message", "param", "request_id" } }`.\n- `400` and `402`: fix the request (`param` names the field), or top up (`insufficient_funds`).\n- `401` and `403`: the key is wrong, revoked or lacks a scope.\n- `409`: idempotency or a state conflict; read the object again.\n- `429`: slow down and retry after a pause that grows each time.\n- `5xx` or a timeout: retry with the **same** Idempotency-Key.\n\nQuote the `request_id` when you contact BitoCard: it finds the call at once.',
      screen: { path: '/developers/logs', label: 'Developers › API logs' },
      code: [
        {
          language: 'node',
          label: 'Retry safely',
          code: "export async function withRetry(call, attempts = 4) {\n  for (let attempt = 1; ; attempt += 1) {\n    try {\n      return await call();\n    } catch (error) {\n      const retryable = error.status === 429 || error.status >= 500 || error.status === undefined;\n      if (!retryable || attempt === attempts) throw error;\n      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));\n    }\n  }\n}\n\n// The same key on every attempt: BitoCard answers the first order again, never a second one.\nconst order = await withRetry(() => bitocard('POST', '/v1/orders', { quote_id }, myOrder.bitocardKey));",
        },
      ],
      links: [
        { label: 'Errors', href: '{{docs_url}}/guides/errors' },
        { label: 'Idempotency', href: '{{docs_url}}/guides/idempotency' },
        { label: 'Rate limits', href: '{{docs_url}}/guides/rate-limits' },
      ],
    }),
    step({
      id: 'go-live',
      title: 'Go live',
      summary: 'Once BitoCard activates your account, swap in a live key and fund your live wallet.',
      body: 'Going live changes only the key: the address, the requests and the webhooks are the same.\n- BitoCard activates your account after your identity check passes.\n- Switch SHQ to **Live**, create a live key (`bc_live_…`) and a live webhook endpoint (live has its own secret).\n- Fund your live wallet: card, bank transfer or your virtual account, where your country offers it.\n- Put the live key and secret in your production environment, and make one small real sale to yourself.',
      screen: { path: '/developers', label: 'Developers › Overview' },
      shows: [
        'Developers › Overview says whether live is open and, if not, what is missing.',
        'Use the Live/Sandbox switch to change to Live.',
        'Create a live key in Developers › API keys and a live endpoint in Developers › Webhooks.',
        'Fund the live wallet in Wallet › Top-ups or Wallet › Virtual accounts.',
      ],
      tips: ['Keep your sandbox key for your test environment: both work side by side.', 'Your profit becomes withdrawable after the payout hold; see Wallet › Withdrawals.'],
      links: [{ label: 'Sandbox and live', href: '{{docs_url}}/guides/sandbox-and-live' }],
      checks: ['live_active', 'live_key', 'live_funded'],
    }),
  ],
});

/** The store guide: a reseller selling on BitoCard's hosted store, on a BitoCard subdomain or their own domain. */
export const defaultStoreGuide: GuideContent = guideSchema.parse({
  title: 'Build your store on BitoCard',
  intro:
    'A screen-by-screen guide to opening your own branded store on BitoCard: no code needed. Your store starts at {{subdomain}}.bitocard.com and can move to your own domain later. Each step ticks itself off as you do it.',
  steps: [
    step({
      id: 'how-it-works',
      title: 'How your store works',
      summary: 'A ready-made store under your brand: you choose what it sells and the prices, BitoCard delivers.',
      body: 'Your store is a copy of BitoCard’s own store, under your name, logo and colours. Your customers create accounts at your store, pay you, and get their codes and top-ups at once. Your profit is the difference between your price and BitoCard’s wholesale price.\n\nYou will:\n- choose a template and design, and your store’s address;\n- list the products you want to sell and set your prices;\n- fund your wallet so every order can be paid for;\n- publish, test in the sandbox, then take live payments.',
      shows: ['Everything happens in SHQ, mostly under Store and Catalogue.', 'Your store is private until you publish it.'],
      tips: ['Setting up takes minutes; your identity check and payments may take longer.'],
    }),
    step({
      id: 'verify',
      title: 'Verify your identity',
      summary: 'Needed before your store can take live payments. Start it now.',
      body: 'You can build and test your store without it, but live checkout and withdrawals need the owner’s passed identity check and BitoCard’s activation.',
      screen: { path: '/settings/verification', label: 'Settings › Identity check' },
      shows: ['Open Settings › Identity check and press Start the check.', 'Take photos of your ID and a short selfie video on the secure page.', 'SHQ shows In review until BitoCard decides; you are notified.'],
      checks: ['identity_verified'],
    }),
    step({
      id: 'create-store',
      title: 'Create your store',
      summary: 'Pick a template, a design and colours, then your store’s name and address.',
      body: 'A template decides what your store sells: everything, top-ups only, gift cards only, or a single product. Each template has designs with their own look and colour themes; you can change the design and colours whenever you like.',
      screen: { path: '/store/new', label: 'Store › New store' },
      shows: [
        'Open Store › Your stores and press New store.',
        'Choose a template. A closed one says why.',
        'Choose a design and a colour theme: the drawing shows your store as you go.',
        'Enter your store’s name and its address: yourname.bitocard.com.',
        'Press Create store. You land on its design page.',
      ],
      tips: ['Choose a short address customers can type: letters and digits only.'],
      checks: ['store_created'],
    }),
    step({
      id: 'design',
      title: 'Design your home page',
      summary: 'Arrange your home page’s sections, add your logo, and publish it.',
      body: 'The editor shows your page as sections you can drag into order, resize, hide or duplicate, with a form for each: the hero, product rails, categories, brands, promotions, questions and more. Your changes save as you go; shoppers see them only once you press Publish.',
      screen: { path: '/store', label: 'Store › Your stores › Design' },
      shows: [
        'Open Store › Your stores and press Design on your store.',
        'Upload your logo and set your colours at the top.',
        'Drag sections into order; choose one to edit it on the right.',
        'Use the desktop, tablet and phone buttons to check every size.',
        'Press Preview to see the real page, then Publish.',
      ],
      tips: ['Versions keeps every published page: restore an older one at any time.', 'Write only what is true: never claim to own the brands you sell.'],
      checks: ['design_published'],
    }),
    step({
      id: 'products',
      title: 'Choose your products',
      summary: 'List the products your store sells. Only listed products appear.',
      body: 'The catalogue holds everything available in your country. List what you want to sell: one at a time, or everything matching a search. A product that cannot be sold yet says why.',
      screen: { path: '/catalogue', label: 'Catalogue › Products' },
      shows: [
        'Open Catalogue › Products and filter by category, country or brand.',
        'Press List on a product, or List all to list everything shown.',
        'Listing opens the product’s pricing, with the profit on each sale.',
        'Use the Listed filter to see what your store sells.',
      ],
      checks: ['products_listed'],
    }),
    step({
      id: 'prices',
      title: 'Set your prices',
      summary: 'Add your markup, or give part of your discount to customers. You keep the profit.',
      body: 'Airtime, data, bills and pay-TV sell at face value or below: you choose how much of your discount to pass on. Gift cards, software and other products sell at your markup on BitoCard’s price, up to BitoCard’s price cap. Set a general rule, then categories and single products where you want something different.',
      screen: { path: '/catalogue/pricing', label: 'Catalogue › Pricing' },
      shows: [
        'Open Catalogue › Pricing.',
        'Set your general markup and customer discount.',
        'Add a category or a product to give it its own price.',
        'Each product’s Pricing shows your price, BitoCard’s price and your profit before you save.',
      ],
      checks: ['prices_set'],
    }),
    step({
      id: 'fund',
      title: 'Fund your wallet',
      summary: 'Every order’s cost comes from your wallet, so keep it topped up.',
      body: 'When a customer buys, BitoCard takes your wholesale cost from your wallet and your profit is added to your earnings. Top up by card or bank transfer, or open your own virtual account number where your country offers it, so transfers land in your wallet automatically.',
      screen: { path: '/wallet/top-ups', label: 'Wallet › Top-ups' },
      shows: ['Open Wallet › Top-ups and press Top up, or Wallet › Virtual accounts for your own account number.', 'Pay on the payment page; your balance updates once the payment is confirmed.', 'Wallet › Balance shows what is available, held and earned.'],
      tips: ['If your wallet runs low, your store’s checkout pauses until you top up.'],
      checks: ['live_funded'],
    }),
    step({
      id: 'publish',
      title: 'Publish your store',
      summary: 'Make your store visible at its address.',
      body: 'Publishing opens your store to shoppers at {{store_url}}. You need a confirmed email. Your store’s checkout stays in the sandbox (simulated payments) until you switch it to live.',
      screen: { path: '/store', label: 'Store › Your stores' },
      shows: ['Open Store › Your stores and press Settings on your store.', 'Press Publish store.', 'Open your store’s address to see it as shoppers do.'],
      checks: ['store_published'],
    }),
    step({
      id: 'test-checkout',
      title: 'Test a purchase',
      summary: 'While checkout is in the sandbox, buy something yourself with simulated payment.',
      body: 'Create a customer account on your own store, buy a product and complete the simulated payment. You will see what your customers see: the price, the payment, and the delivered code or confirmation on the order page and by email.',
      code: [{ language: 'text', label: 'Your store', code: '{{store_url}}' }],
      shows: ['Open your store and create a customer account (a different email from your SHQ one is easiest).', 'Choose a product, see the price and pay with the simulated payment page.', 'Check the order page and the email, then find the order in SHQ’s Orders.'],
    }),
    step({
      id: 'go-live',
      title: 'Take live payments',
      summary: 'Switch your store’s checkout from the sandbox to live.',
      body: 'Once BitoCard activates your account, switch Customer checkout to Live in your store’s settings. Customers then pay for real, either through BitoCard’s payment gateways (the money reaching your wallet) or your own gateway if you have connected one in Integrations.',
      screen: { path: '/store', label: 'Store › Your stores › Settings' },
      shows: ['Open your store’s Settings.', 'Under Customer checkout choose Live.', 'Make one small real purchase to check everything end to end.'],
      checks: ['checkout_live'],
    }),
    step({
      id: 'domain',
      title: 'Use your own domain',
      summary: 'Connect a domain you own, or buy a .com, so your store lives at your own address.',
      body: 'Your BitoCard address keeps working either way. To connect a domain you own, add these records at your DNS provider; SHQ checks them and gives your store HTTPS automatically. Moving your nameservers to BitoCard instead lets you edit DNS in SHQ, and BitoCard copies your email records first so nothing breaks. Where custom domains are not yet open in your market, this step says so.',
      screen: { path: '/store/domains/connect', label: 'Store › Domains › Connect' },
      shows: [
        'Open Store › Domains and press Connect a domain (or Buy a domain).',
        'Enter your domain, for example shop.yourname.com or yourname.com.',
        'Add the records SHQ shows at your DNS provider.',
        'Press Check: the domain turns Active once the records are seen, usually within an hour.',
        'Make it your store’s main address.',
      ],
      code: [{ language: 'dns', label: 'DNS records', code: '; your domain\'s apex\n@     A      76.76.21.21\n; and www\nwww   CNAME  cname.vercel-dns.com.' }],
      tips: ['Use the exact records SHQ shows for your domain: they may include an ownership TXT record.'],
      checks: ['domain_connected'],
    }),
    step({
      id: 'customers',
      title: 'Look after your customers',
      summary: 'Answer questions, chats and problems, with an AI assistant if you like.',
      body: 'Your customers belong to you. Store › Customers lists them; Support holds their tickets and chats, and Orders › Disputes any problem with an order. An AI assistant can answer first from your store’s own knowledge, and hand over to your team when needed.',
      screen: { path: '/store/customers', label: 'Store › Customers' },
      shows: ['Store › Customers: each customer, their orders, and whether they are identity-checked.', 'Support › Tickets and Chats: answer, or pass to BitoCard.', 'Support › Assistants: set up an AI assistant for your store.'],
    }),
    step({
      id: 'grow',
      title: 'Grow your store',
      summary: 'Share your address, watch what sells, and withdraw your profit.',
      body: 'Share {{store_url}} on WhatsApp, Instagram and your website. Reports show your profit and growth; the home dashboard what sells best and where customers come from. Your profit becomes withdrawable to your verified bank account after the payout hold.',
      screen: { path: '/reports', label: 'Reports' },
      shows: ['Home: sales, best sellers and store traffic.', 'Reports › P&L and Growth: your profit over time.', 'Wallet › Withdrawals: send your profit to your bank.'],
    }),
  ],
});

export const defaultGuides: Record<GuideKey, GuideContent> = { api: defaultApiGuide, store: defaultStoreGuide };
