---
title: Business cards
description: US dollar virtual cards in your business's name for its own spending, loaded from your withdrawable earnings.
---

# Business cards

**Business cards** are prepaid US dollar virtual cards in your business's own name, for its own spending online: ads, software, suppliers. You load them from your **withdrawable earnings** and move money back to your earnings whenever you like.

Business cards are for your business only. They are never issued to your customers.

You need the `cards:write` scope to make, load and change cards, and `cards:read` to read them. Business cards must be switched on for your account by BitoCard. Live cards also need a **business account whose business check (KYB) passed**. The sandbox needs neither check.

Card numbers, CVVs and expiry dates are never sent through the API or in webhooks. Your team views them in Seller HQ (Wallet > Cards).

## 1. Check the programme

```bash
curl https://api.bitocard.com/v1/cards/program \
  -H "Authorization: Bearer $BITOCARD_API_KEY"
```

`available` says whether your business can make cards now. If it is `false`, `reason` says why (`not_enabled`, `kyb_required`, `cards_not_offered`…). `program` lists BitoCard's fees and limits in US cents.

## 2. Set up your business

Once per mode, share your business's verified details with our card partner, with your consent:

```bash
curl https://api.bitocard.com/v1/cards/cardholder \
  -H "Authorization: Bearer $BITOCARD_API_KEY" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{ "consent": true }'
```

The cardholder is usually `approved` at once. If it is `pending`, wait for `cardholder.updated`.

## 3. Make a card

Quote the creation fee first, then make the card with `expected_amount` set to the quoted wallet amount:

```bash
curl https://api.bitocard.com/v1/cards \
  -H "Authorization: Bearer $BITOCARD_API_KEY" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{ "label": "Ads", "preview": true }'
```

The fee is taken from your earnings with the card, in your country's currency unless you send `"currency": "USD"`. A new card is `creating` until our card partner confirms it, then `active` (`card.created`). If the partner refuses it, it ends `failed` and the fee comes back.

## 4. Load it

```bash
curl https://api.bitocard.com/v1/cards/$CARD_ID/fund \
  -H "Authorization: Bearer $BITOCARD_API_KEY" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{ "amount": 5000, "preview": true }'
```

`amount` is in US cents. The quote shows BitoCard's funding fee and what your earnings pay (`wallet`), at BitoCard's rate. Send it again without `preview` and with `expected_amount`. Only **withdrawable earnings** load a card: topped-up funds cannot. The money is set aside before our card partner is asked, so a refused load puts it straight back. A load still `pending` settles later with `card.funded`.

`POST /v1/cards/{id}/unload` moves money off a card into your earnings the same way.

## Spending and activity

Every payment our card partner reports is a `card_transaction.created` event, and `GET /v1/cards/{id}/transactions` lists a card's loads, unloads and payments. Payments at blocked merchant categories (gambling, crypto, money transfer) are declined.

## Freezing and closing

- `POST /v1/cards/{id}/freeze` and `…/unfreeze` stop and restart payments. A card BitoCard froze (`frozen_by: "bitocard"`) can only be unfrozen by BitoCard.
- `POST /v1/cards/{id}/terminate` closes a card for good once no payment is waiting. Its balance goes back to your US dollar earnings (`card.unloaded`, kind `termination_refund`).

## Sandbox

In test mode, `POST /v1/cards/{id}/simulate` reports a payment (`purchase`, `authorisation`, `settlement`, `reversal`, `refund`, `decline`, `fee`) or the card closed by our partner, through the same path as real activity, with the same events. A merchant category in `blocked_mccs` is declined.

## Events

| Event | When |
|---|---|
| `cardholder.updated` | Your business's set-up was decided, suspended or restored |
| `card.created` | A card is ready |
| `card.updated` | A card was frozen, unfrozen, started closing or failed to be made |
| `card.terminated` | A card was closed |
| `card.funded` | A load settled (succeeded or failed) |
| `card.unloaded` | Money came off a card into your earnings |
| `card_transaction.created` | A payment step was reported |
