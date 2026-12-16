---
title: Changelog
description: Changes to the BitoCard API and its webhooks. Additions are not breaking; removing or renaming a field needs a new version.
---

# Changelog

The API is versioned in its path (`/v1`). Within a version:

- **Not breaking:** new endpoints, new optional request fields, new response fields, new event types, new values in fields documented as open lists. Build your code to ignore fields it does not know.
- **Breaking:** removing or renaming a field, changing a field's type or meaning, or making an optional request field required. These only ever come with a new version, announced here first.

Webhook payloads carry their own `api_version`; see [Webhooks → Versioning](/guides/webhooks#versioning).

## December 2026

- **Business cards.** US dollar virtual cards in your business's own name, loaded from your withdrawable earnings, for a business account whose business check passed. New: `GET /v1/cards/program`, `GET` and `POST /v1/cards/cardholder`, `POST` and `GET /v1/cards`, `GET /v1/cards/{id}`, `POST /v1/cards/{id}/fund`, `…/unload`, `…/freeze`, `…/unfreeze`, `…/terminate`, `GET /v1/cards/{id}/transactions` and the sandbox's `…/simulate`, the scopes `cards:read` and `cards:write`, and the events `cardholder.updated`, `card.created`, `card.updated`, `card.terminated`, `card.funded`, `card.unloaded` and `card_transaction.created`. See [Business cards](/guides/cards).
- **Agent skill.** AI coding agents such as Claude Code, Cursor, Codex and GitHub Copilot can learn this API from BitoCard’s agent skill: `npx skills add bitocardshq/skill`. It is generated from these docs and the API document, so it changes when they do. See [Build with an AI agent](/guides/ai-agents).
- **Gifts.** Your customers give airtime, data and gift cards by a link anyone can claim, with no account. What the gift's order may cost you is held from your wallet until it is claimed or ends. New: `POST /v1/gifts`, `GET /v1/gifts`, `GET /v1/gifts/{id}` and `POST /v1/gifts/{id}/cancel`, the scopes `gifts:read` and `gifts:write`, and the events `gift.created`, `gift.claimed`, `gift.failed`, `gift.expired` and `gift.cancelled`. Your hosted store customers' gifts are listed and evented too. See [Gifts](/guides/gifts).

## November 2026

- **No more plans.** BitoCard has no reseller plans: every reseller may use every feature and integration, within what is switched on for their account and market. Removed: `GET /v1/plans`, `GET/POST /v1/subscription`, `GET /v1/subscriptions` and `GET/POST /v1/stores/{store}/subscription` (unknown routes now), `plan` on `GET /v1/account`, `subscription` on the fee statement, and the `plan_restricted` and `plan_feature_required` errors. Stores have `white_label` (your brand only) to set yourself, and `ai_overage` is `pay` by default: past each store's free monthly AI replies, further replies are charged to your wallet. A chargeback is held from your wallet; you settle it with your customer.
- **The sandbox has the whole catalogue.** Test mode lists, quotes and simulates every product BitoCard has, whatever is on sale in your country for live selling. Going live needs your identity check and BitoCard's activation of your account.
- **eSIMs and virtual numbers removed.** BitoCard no longer sells eSIMs or virtual phone numbers. The `esim` and `virtual_numbers` categories and their products are gone from the catalogue, the Numbers and eSIMs endpoints (`/v1/numbers…`, `/v1/esims…`) answer as unknown routes, and the `number.renewed`, `number.expired`, `number.deleted`, `number.sms_received` and `esim.updated` events are no longer sent. Orders no longer deliver `virtual_number` or `esim`. Past orders of them have been removed.

## October 2026

- **Resale moves to Udozo.** BitoCard Shop and reselling its listings are leaving BitoCard for their own product, Udozo, with its own API. The Resale endpoints (`/v1/resale…`, never opened to live sales) are no longer part of BitoCard's API and answer as unknown routes.
- **Crypto desk removed.** The `crypto_desk` store template and its `crypto_quote` and `p2p_market` home page sections, which could no longer be chosen once crypto left BitoCard, are gone from `GET /v1/store-templates`, store `template` values and the store home endpoints. Before launch, so with no new version: `crypto` stays on every template and is always `false`.
- **Resale (not open yet).** Sell BitoCard Shop suppliers' listings on your stores on the Resale shop template. New: `GET /v1/resale`, `GET /v1/resale/catalogue`, `GET /v1/resale/catalogue/{id}`, `GET /v1/resale/price-preview`, `GET/POST /v1/resale/listings`, `GET/PATCH/DELETE /v1/resale/listings/{id}`, `PUT/DELETE /v1/resale/listings/{id}/note`, `GET/POST /v1/resale/rules`, `PATCH/DELETE /v1/resale/rules/{id}`, `GET/POST /v1/resale/suppliers`, `GET /v1/resale/suppliers/{id}`, `GET/POST /v1/resale/suppliers/{id}/messages`, `POST /v1/resale/suppliers/{id}/close` and `…/reopen`, and `POST /v1/resale/deals/{id}/accept`, `…/decline` and `…/end`, with the scopes `resale:read` and `resale:write`.
- **Support assistant drafts.** Ticket messages carry `draft` (a reply your support assistant suggested, never shown to the customer). New: `POST /v1/support/tickets/{id}/drafts/{draft}/send` and `…/discard`.
- **Support tickets.** New: `GET/POST /v1/support/tickets`, `GET/PATCH /v1/support/tickets/{id}`, `POST …/messages`, `POST …/escalate` (pass a customer’s ticket to BitoCard) and `POST …/resolve`, with the scopes `support:read` and `support:write`, and the events `support_ticket.created`, `support_ticket.updated` and `support_ticket.message_received`. Customers on your hosted store open tickets from their account.
- **Account numbers.** Products can have `recipient_type: "account"` (for example internet subscriptions): send the customer's account number as `recipient.account_number`; it is checked like a meter number and the quote returns `account_name`.
- **VPN access (not on sale yet).** Orders for VPN access deliver a `vpn_account` (username in `serial`, password in `code`, on `GET /v1/orders/{id}` only). New: `GET /v1/vpn-subscriptions`, `GET /v1/vpn-subscriptions/{id}` and `POST /v1/vpn-subscriptions/{id}/password-reset`, and the `vpn_subscription.updated` event when access becomes active, expires or is stopped. Access lasts 30 days and never renews automatically. VPN products have their own category, `vpn`, one per order.
- **Full API reference.** Every endpoint now documents its response schema with a complete example, the scopes it needs, and the errors it can return.
- **Try it.** Signed-in resellers can call the API from these docs against their sandbox or live account, using a short-lived token instead of an API key. See [Try it](/guides/try-it).
- **`GET /v1/account`** can report `authenticated_as.type: "docs_token"` for calls made from the docs.
- **Pricing.** Each product sells as a discount product (never above face value; you choose how much of your discount your customer gets) or a markup product (your markup, or a fixed price per product). `PUT /v1/pricing/markups` accepts a general setting (no `category`), `customer_discount_bps` and, for one product, `fixed_price`; fields you leave out are kept and `null` clears one. New: `GET /v1/catalogue/products/{id}/price-preview` shows one sale's price and your profit, with settings you are trying. Before launch we removed `earning` from `GET /v1/pricing` (discount products now always earn the discount), and markup fields in its `markups` can be `null`.

## Earlier

- Webhooks with signed deliveries, retries for 3 days, a delivery log and the events API (`GET /v1/events`).
- Orders with "unclear is not failed" handling: a `processing` order is checked with the same supplier until it completes or fails.
- Sandbox for every reseller, with `simulate` on orders, top-ups, deposits, payouts and customer checks.
