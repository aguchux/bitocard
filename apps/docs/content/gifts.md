---
title: Gifts
description: Let your customers give airtime, data and gift cards by a link anyone can claim, paid from your wallet.
---

# Gifts

A **gift** is airtime, data or a gift card one of your customers gives someone by a **link**. Whoever has the link opens it, types their mobile number (airtime and data) or email address (gift cards) and presses Claim. No account is needed. The claim then becomes an ordinary **order** on your account.

You charge your customer however you like on your own systems. BitoCard holds what the gift's order may cost you from your wallet until it is claimed or ends.

You need the `gifts:write` scope to make and cancel gifts, and `gifts:read` to read them. Gifts must be switched on for your account.

## Making a gift

First ask what will be held, with `preview: true`:

```bash
curl https://api.bitocard.com/v1/gifts \
  -H "Authorization: Bearer $BITOCARD_API_KEY" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{ "kind": "airtime", "product_id": "8c1f4e2a-5b3d-4a7e-9f6c-2d1e0b9a8c7f", "amount": 200000, "customer_reference": "cust_8842", "sender_name": "Chidi Okafor", "message": "Happy birthday!", "preview": true }'
```

The answer (`gift_preview`) says how much (`amount`, in your wallet's currency) would be held. Then send the same request without `preview` and with `"expected_amount"` set to that amount. If the price moved, you get `price_changed`: preview again.

What you can give:

- **`kind: "airtime"`** with a one-network airtime `product_id` and an `amount` (the claimer's number must be on that network), or with no `product_id` and a `country` for **any network**: the claimer's number decides the network.
- **`kind: "data"`** with a data plan's `product_id`. A plan with one value needs no `amount`. The claimer's number must be on the plan's network.
- **`kind: "gift_card"`** with the gift card's `product_id` and its value (`amount`, in the card's own currency). The code is emailed only to the address the claimer types.

The answer is the gift, with its **`url`**. Give the link to your customer to pass on. **Treat the link like a code:** whoever has it can claim the gift. It is never in webhooks or lists of your store customers' gifts.

The link is on your published store. Until the store is published, it is on bitocard.com under your store's name.

### What is held

The gift holds what its order may cost you: the wholesale price and tax, as an order holds. A gift card also holds the market's cushion on top (5% by default), since gift card rates move.

When the gift is claimed, the hold goes back and the order holds what it costs then, as any order does. When the gift ends unclaimed (it expires, or you cancel it), the hold goes back to your wallet.

### Limits

The market's gift limits apply to each of your customers (`customer_reference`): how many gifts can wait to be claimed at once, how many a day, the largest gift and the most held at once. A refusal says which: `too_many_gifts`, `gift_daily_limit`, `gift_too_large` or `gift_limit_reached`.

## What happens next

| Event | When |
|---|---|
| `gift.created` | The gift was made. |
| `gift.claimed` | Its order was delivered. `claimed_by` says who claimed it (the number in full, or a gift card's email masked) and `order_id` is the order. |
| `gift.failed` | Its claims failed three times, or after a failed claim your wallet no longer covered it. The hold is back in your wallet. |
| `gift.expired` | Nobody claimed it by `expires_at`. The hold is back in your wallet. |
| `gift.cancelled` | You cancelled it (`POST /v1/gifts/{id}/cancel`) while it was open. |

A claim whose order **fails** reopens the gift, with `claim_failures` and `failure_reason` updated, so the claimer can try another number.

While an order is on its way the gift is `claiming`. Unclear outcomes wait, as for any [order](/guides/orders).

## Your store customers' gifts

Customers of your hosted store can send gifts from their store wallet. They appear in `GET /v1/gifts` with `source: "store"`, and fire the same events. Their link and who claimed them are the customer's: they are never shown to you. Each claim is a checkout on your store, with your margin, as any sale.

## In the sandbox

Test gifts are held from your sandbox wallet. Their claims' orders complete with `SANDBOX-` deliveries, or with the outcome you set on the gift: `"simulate": "failed"` or `"pending"`.
