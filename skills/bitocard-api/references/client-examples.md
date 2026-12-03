# Client examples

Small, dependency-free clients that follow every rule in SKILL.md: the key from the environment, one `Idempotency-Key`
per action kept across retries, retries only for network errors, `429` and `5xx`, and errors branched on `code`.
Adapt them; keep the rules.

## Node.js (18 or later)

```js
// bitocard.js
import { randomUUID } from 'node:crypto';

const BASE = 'https://api.bitocard.com';

export class BitoCardError extends Error {
  constructor(status, error) {
    super(error?.message ?? `BitoCard answered ${status}`);
    this.status = status;
    this.code = error?.code; // branch on this, never on the message
    this.type = error?.type;
    this.param = error?.param;
    this.requestId = error?.request_id;
  }
}

/**
 * Calls the API. For a POST pass `idempotencyKey`: make it once per action (store it with your own sale record before
 * calling) and pass the same one on every retry of that action.
 */
export async function bitocard(method, path, { body, query, idempotencyKey, attempts = 4 } = {}) {
  const url = new URL(path, BASE);
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, String(value));
  const headers = { Authorization: `Bearer ${process.env.BITOCARD_API_KEY}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method === 'POST') headers['Idempotency-Key'] = idempotencyKey ?? randomUUID();

  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      if (attempt >= attempts) throw error; // network error or timeout: safe to retry with the same key
      await sleep(1000 * 2 ** (attempt - 1));
      continue;
    }
    if (response.ok) return response.status === 204 ? null : response.json();
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt >= attempts) throw new BitoCardError(response.status, (await response.json().catch(() => null))?.error);
    const wait = Number(response.headers.get('Retry-After'));
    await sleep(Number.isFinite(wait) && wait > 0 ? wait * 1000 : 1000 * 2 ** (attempt - 1));
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
```

A sale, with each step's key stored first so a crash can resume it:

```js
import { randomUUID } from 'node:crypto';
import { bitocard, BitoCardError } from './bitocard.js';

export async function sellAirtime(sale /* your own row: { id, productId, customerId, phone, amountMinor, quoteKey?, orderKey?, quoteId?, orderId? } */) {
  sale.quoteKey ??= randomUUID();
  await save(sale);
  const quote = await bitocard('POST', '/v1/quotes', {
    idempotencyKey: sale.quoteKey,
    body: { product_id: sale.productId, face_value: sale.amountMinor, recipient: { phone: sale.phone }, customer_reference: sale.customerId },
  });
  // Show quote.price (minor units of quote.currency) to the customer and take their payment before ordering.

  sale.orderKey ??= randomUUID();
  sale.quoteId = quote.id;
  await save(sale);
  try {
    const order = await bitocard('POST', '/v1/orders', { idempotencyKey: sale.orderKey, body: { quote_id: quote.id } });
    sale.orderId = order.id;
    await save(sale);
    return order; // completed: deliver order.deliveries; processing: wait for the webhook; failed: tell the customer
  } catch (error) {
    if (error instanceof BitoCardError && error.code === 'insufficient_funds') throw new Error('Top up the BitoCard wallet first');
    if (error instanceof BitoCardError && error.code === 'quote_expired') return null; // quote again, with a new key
    throw error;
  }
}
```

## Python (3.9 or later, `requests`)

```python
# bitocard.py
import os
import time
import uuid

import requests

BASE = "https://api.bitocard.com"


class BitoCardError(Exception):
    def __init__(self, status, error):
        error = error or {}
        super().__init__(error.get("message") or f"BitoCard answered {status}")
        self.status = status
        self.code = error.get("code")  # branch on this, never on the message
        self.param = error.get("param")
        self.request_id = error.get("request_id")


def bitocard(method, path, body=None, query=None, idempotency_key=None, attempts=4):
    """Call the API. For a POST, pass the same idempotency_key on every retry of one action."""
    headers = {"Authorization": f"Bearer {os.environ['BITOCARD_API_KEY']}"}
    if method == "POST":
        headers["Idempotency-Key"] = idempotency_key or str(uuid.uuid4())
    for attempt in range(1, attempts + 1):
        try:
            response = requests.request(method, BASE + path, json=body, params=query, headers=headers, timeout=30)
        except requests.RequestException:
            if attempt == attempts:
                raise
            time.sleep(2 ** (attempt - 1))
            continue
        if response.ok:
            return None if response.status_code == 204 else response.json()
        retryable = response.status_code == 429 or response.status_code >= 500
        if not retryable or attempt == attempts:
            try:
                error = response.json().get("error")
            except ValueError:
                error = None
            raise BitoCardError(response.status_code, error)
        retry_after = response.headers.get("Retry-After", "")
        time.sleep(int(retry_after) if retry_after.isdigit() else 2 ** (attempt - 1))
```

## Waiting for a processing order without a webhook

```js
// Prefer the order.completed / order.failed webhooks. Polling, if you must: often for a minute, then rarely.
export async function waitForOrder(id) {
  for (const delay of [2, 2, 3, 5, 8, 10, 15, 30, 60, 120, 300]) {
    const order = await bitocard('GET', `/v1/orders/${id}`);
    if (order.status !== 'processing') return order;
    await new Promise(resolve => setTimeout(resolve, delay * 1000));
  }
  return bitocard('GET', `/v1/orders/${id}`); // still processing: BitoCard's team reviews it; never order again
}
```
