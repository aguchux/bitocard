---
name: bitocard-api
description: Build and debug integrations with the BitoCard reseller API (api.bitocard.com) for selling gift cards, airtime, data, bills, pay-TV, software, VPN and mobile money top-ups from a reseller's own website, app or back office. Use when writing code that calls BitoCard (quotes, orders, wallet top-ups, catalogue, pricing, webhooks, events, gifts, disputes, support tickets), verifying BitoCard webhook signatures, handling BitoCard errors and retries, testing in the BitoCard sandbox or going live with bc_live_ keys.
license: Proprietary. For BitoCard resellers and their developers.
metadata:
  author: Golojan Ltd (BitoCard)
  version: "1.0.0"
  homepage: https://docs.bitocard.com
---

# BitoCard reseller API

BitoCard (a Golojan Ltd venture) lets approved resellers sell digital products from one catalogue. A reseller pre-funds a
wallet with BitoCard; each sale is priced by a **quote**, paid from that wallet as an **order**, and fulfilled by BitoCard.
The reseller owns their customers: customers never need BitoCard accounts. This skill is for writing the reseller's side.

The guides and endpoint list in `references/` are generated from BitoCard's own API document and docs, so trust them over
memory. When a detail is not there, read the live reference: https://docs.bitocard.com/reference and the OpenAPI document
at `https://api.bitocard.com/v1/openapi.json`.

## Setup

- **One address for everything:** `https://api.bitocard.com`. Every route is under `/v1`.
- **The key decides the mode.** `bc_test_…` is the sandbox (simulated money and fulfilment), `bc_live_…` is real money.
  Test and live data never mix. Keys are created in SHQ (https://shq.bitocard.com) → Developers → API keys, shown once.
- **Send it as a Bearer token:** `Authorization: Bearer $BITOCARD_API_KEY`. Read it from an environment variable or a
  secrets manager. Never put a key in a browser, a mobile app, client-side code or a repository. Calls to BitoCard belong
  on the reseller's server.
- **Scopes** limit a key (`catalogue:read`, `quotes:write`, `orders:read`, `orders:write`, `wallet:read`, `wallet:write`,
  `webhooks:manage`, `events:read`, `stores:manage`, `customers:verify`, `disputes:*`, `support:*`, `gifts:*`). A missing
  scope is `403 not_permitted`. Ask for only what the system needs.
- **Build in the sandbox first.** Going live is swapping the key, once BitoCard has verified and activated the account.

## Rules that must hold in every integration

1. **Money is integer minor units** of the currency named beside it (`5000000` NGN is ₦50,000.00; `2500` USD is $25.00).
   Never use floats for money. Format for display only at the edge.
2. **Every `POST` sends an `Idempotency-Key`** (a UUID). Generate it **once per action**, store it with your own sale record
   *before* sending, and reuse the same key on every retry of that action. A new key means a new action. Missing key:
   `400 idempotency_key_required`. Same key, different body: `422 idempotency_key_reused`.
3. **A sale is quote → order → outcome.** `POST /v1/quotes` locks the price, wholesale cost, exchange rate, tax and the
   recipient check for **10 minutes**; show the customer the quote's `price` before they pay; then `POST /v1/orders
   { quote_id }`. Each quote can place one order (`409 quote_used` means fetch that order instead).
4. **`processing` is not `failed`.** A supplier may take time to confirm. Never place a second order for a sale whose order
   is `processing`: wait for `order.completed` / `order.failed`, or poll `GET /v1/orders/{id}` (every few seconds for a
   minute, then less often). Only `failed` means nothing was delivered (the wallet hold is released).
5. **Delivered secrets** (gift card codes, PINs, licence keys, electricity tokens, VPN passwords) appear **only** on
   `POST /v1/orders` and `GET /v1/orders/{id}`: never in lists, webhooks or receipts. Store them encrypted, never log them,
   and show them only to the customer who bought them.
6. **Branch on `error.code`, never on `message`.** Every error is
   `{ "error": { type, code, message, param?, request_id } }`. Log `request_id` (also the `Request-Id` header).
7. **Retry only what can succeed:** network errors, timeouts, `429` (after `Retry-After` seconds) and `5xx` (backing off
   1 s, 2 s, 4 s…), always with the **same** `Idempotency-Key`. Never retry `400`, `401`, `403`, `404`, `409` or `422`
   unchanged.
8. **Webhooks are verified on the raw body** before anything else, and are a signal, not the record: the API (and
   `GET /v1/events`) is the source of truth.
9. **Never expose BitoCard's suppliers.** The API never names them; do not guess or invent them in customer-facing copy.

## The sale, step by step

1. **Check the key:** `GET /v1/account` (no scope) returns the reseller, its country and status, and the key's mode and
   scopes.
2. **Fund the wallet:** `GET /v1/wallet` shows `available`. Orders fail with `402 insufficient_funds` when it cannot cover
   the wholesale cost. Top-ups (`POST /v1/wallet/top-ups { amount }`) return a payment page; in the sandbox finish one with
   `POST /v1/wallet/top-ups/{id}/simulate { outcome: "succeeded" }`.
3. **Find the product:** `GET /v1/catalogue/products?category=&country=&q=` (`catalogue:read`). Categories:
   `gift_cards`, `airtime`, `data`, `bills`, `pay_tv`, `software`, `vpn`, `rdp`, `mobile_money`. Each product has
   `denomination` (`fixed` values or a `range` min–max, in minor units of `face_currency`), `recipient_type`, and
   `pricing` (your `wholesale` and `price` per face value, in your wallet currency). Page with `next_cursor` as
   `starting_after` (the catalogue's one exception to the usual paging). Cache it for a few minutes; do not fetch it per
   visitor.
4. **Quote:** `POST /v1/quotes` with `product_id`, `face_value` (one of the fixed values or within the range),
   `quantity` (more than 1 for gift cards only), `customer_reference` (your own ID for the customer or sale) and the
   `recipient` its `recipient_type` needs:

   | `recipient_type` | Products | Send |
   | --- | --- | --- |
   | `phone` | airtime, data, mobile money | `recipient.phone`, E.164, a number of the product's country |
   | `smartcard` | pay-TV | `recipient.account_number` (smartcard/IUC), `recipient.transaction_type`: `renew` or `change` |
   | `meter` | electricity | `recipient.account_number` (the meter number) |
   | `account` | other bills, e.g. internet subscriptions | `recipient.account_number` |
   | `none` | gift cards, software, VPN | optionally `recipient.email`: codes or keys are also emailed there under your store's name |

   For smartcard, meter and account numbers the quote returns `recipient.account_name` (and, for pay-TV, the current
   package): **show it to the customer to confirm** before ordering. Expired quote: `409 quote_expired`, quote again.
5. **Order:** `POST /v1/orders { quote_id }` (`orders:write`) holds `charged` (wholesale plus any tax) from the wallet and
   returns the order with `status` `completed`, `processing` or `failed`. In the sandbox, rehearse outcomes with
   `"simulate": "pending"` or `"failed"`, and finish a pending one with `POST /v1/orders/{id}/simulate`.
6. **Deliver:** for `completed`, give the customer `deliveries[]` (`kind`: `gift_card`, `licence_key`, `token`,
   `confirmation` or `vpn_account`, with `code`, `pin`, `serial`, `details`). Each order also has `access.url`, a page
   under your store's brand where the customer can see what they bought after proving it is theirs.
7. **Afterwards:** `order.refunded` means BitoCard refunded a completed order to your wallet: reverse it in your books.
   Receipts: `GET /v1/orders/{id}/receipt`. Find a customer's orders: `GET /v1/orders?customer_reference=…`.

A minimal client in Node.js and Python, with retries and idempotency done right, is in
[references/client-examples.md](references/client-examples.md).

## Webhooks

- Create an endpoint with `POST /v1/webhook-endpoints { url, events }` (`webhooks:manage`); `url` must be public
  `https://`. The response's `secret` (`whsec_…`) is shown **once**. Sandbox and live endpoints are separate.
- Verify every delivery: header `BitoCard-Signature: t=<unix>,v1=<hex>`; `v1` is HMAC-SHA256 of `<t>.<raw body>` keyed
  with the whole secret (including `whsec_`). Compare in constant time, accept if **any** `v1` matches (two during a
  secret rotation), reject if `t` is more than 300 seconds from now, answer `400` when it fails. Never re-serialise the
  JSON before verifying.
- Reply `2xx` within 10 seconds, then process from a queue. Redirects count as failures.
- Delivery is at least once and unordered: skip event `id`s already handled, keep the newest object by `updated_at`.
- Catch up after downtime with `GET /v1/events?since=<last event id or ISO time>` (`events:read`, oldest first, kept 30
  days).
- Code for Node.js (Express), Python (Flask), PHP and Laravel, and a signature test vector to check against:
  [references/webhooks.md](references/webhooks.md). Every event type: [references/events.md](references/events.md).

## Errors you will meet

| Status | `code` | Do |
| --- | --- | --- |
| 400 | `parameter_invalid` (`param` names the field) | Fix the request |
| 400 | `idempotency_key_required` | Send an `Idempotency-Key` on the `POST` |
| 400 | `livemode_not_allowed` | `…/simulate` calls need a test key |
| 401 | | The key is missing, wrong, revoked or rolled past its overlap |
| 402 | `insufficient_funds` | Top up; quote again if the quote expired |
| 403 | `not_permitted` / `reseller_not_verified` | Add the scope / finish verification in SHQ (or use the sandbox) |
| 409 | `quote_expired` / `quote_used` | New quote / fetch the existing order |
| 409 | `idempotency_in_progress` | Retry shortly with the same key |
| 422 | `idempotency_key_reused` | A new action needs a new key |
| 429 | | Wait `Retry-After` seconds (600 requests a minute per key) |
| 5xx | | Retry with the same key, backing off |

Full list and retry table: [references/errors.md](references/errors.md).

## Lists, limits and other areas

- **Pagination:** lists are `{ object: "list", data, has_more }`, newest first (events oldest first); pass the last `id`
  as `starting_after`, `limit` up to 100. [references/pagination.md](references/pagination.md)
- **Rate limits:** 600 requests a minute per key; headers `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`.
  Prefer webhooks to polling. [references/rate-limits.md](references/rate-limits.md)
- **Pricing your customers' prices:** `GET /v1/pricing`, `PUT /v1/pricing/markups` (markups are capped by BitoCard's
  Markup Protection Scheme), `GET /v1/catalogue/products/{id}/price-preview` to preview a markup.
- **Gifts** (a link your customer sends, claimed by its recipient): [references/gifts.md](references/gifts.md).
- **Support tickets and disputes** for your customers: [references/support.md](references/support.md); disputes under
  `/v1/disputes` in [references/endpoints.md](references/endpoints.md).
- **Customer identity checks** where a category or country needs them: `/v1/customers/{reference}/verification`.
- **VPN orders:** username in `serial`, password in `code`, 30 days, never auto-renewed; follow with
  `/v1/vpn-subscriptions`.
- **Every endpoint and its scope:** [references/endpoints.md](references/endpoints.md).

## Going live checklist

1. The account is verified and activated by BitoCard in SHQ (until then live calls get `reseller_not_verified`).
2. The live wallet is funded.
3. A live key with only the scopes needed, in the server's secrets.
4. Live webhook endpoints created, and their secrets stored (sandbox endpoints never get live events).
5. Handled: `processing` orders, `failed` orders, `order.refunded`, duplicate and out-of-order webhooks, `429` and `5xx`.

More: [references/sandbox-and-live.md](references/sandbox-and-live.md),
[references/authentication.md](references/authentication.md), [references/quickstart.md](references/quickstart.md),
[references/orders.md](references/orders.md), [references/idempotency.md](references/idempotency.md).
