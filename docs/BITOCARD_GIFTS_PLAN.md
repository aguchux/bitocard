# Gifts: send airtime, data and gift cards by link (plan, 1 December 2026)

**Status:** phases 1 to 4 built 1 December 2026 (see **Build progress** at the end); local only, not deployed. Behind the `gifts` switch, off by default.

## What the owner asked

As a marketing tool, customers of bitocard.com and of resellers' stores send **airtime, data and gift cards as gifts**:

- The sender chooses what to send, confirms, and **their wallet is debited at once**.
- They get a **link** whose preview is a drawn **card image (PNG)** showing the amount, with a **Claim** button under it.
- **Public (open) gifts:** anyone with the link claims, with no account. For airtime and data they type a mobile number, the network is detected, they press Claim, and a status page follows the top-up until it is done.
- **Private gifts:** the receiver must sign in, or create an account, to claim.
- **Airtime** may be for a chosen network or **any network** (chosen when it is claimed). **Data** must name its network and plan when the gift is made, because plans belong to networks.
- **Gift cards** are sent the same way, public or private, and are **claimed to an email address**.
- The sender accepts terms when sending: a claimed gift is not refunded, including when the wrong person claims it.
- The sender is told when it is claimed and **which number claimed it**.

## How it works, in one paragraph

A gift is **a purchase the sender pays for now and the claimer completes later**. Making it moves the money from the sender's wallet into their locked wallet (`customer_wallet_locked`, the account the airtime exchange already uses). Claiming it turns it into an ordinary store checkout on the sender's account, paid from that locked money, with the claimer's number or email as the recipient. So pricing, supplier routing, "unclear is not failed", receipts, refunds and the store's margin are all the checkout code that already runs. Nothing is bought from a supplier until the gift is claimed. An unclaimed gift goes back to the sender's wallet when it expires or is cancelled, so BitoCard never keeps unclaimed money.

## The sender

**Who can send:**

- a signed-in customer of bitocard.com or of a published reseller store where `gifts` is on (global, country or reseller);
- with a confirmed email;
- in the store's own mode (a sandbox store's gifts are sandbox gifts, with `SANDBOX-` deliveries).

**What a gift holds:**

| Kind | Chosen when making it | Chosen when claiming it |
|---|---|---|
| Airtime, one network | country, network, amount | the number (must be on that network) |
| Airtime, any network | country, amount | the number; its network is detected and decides the product |
| Data | country, network, plan | the number (must be on that network) |
| Gift card | the product and value (quantity 1) | the email address the code goes to |

Every gift also has:

- **visibility:** `public` or `private`;
- an optional **message** of up to 140 characters (no links, phone numbers or codes, cleaned as notes are elsewhere);
- the sender's **display name** (first name and initial by default);
- **expiry:** 1 to 90 days, 30 by default, at most the market's limit;
- for private gifts only, optionally **who may claim it**: an email address. Only a customer with that confirmed email can claim it. Without one, any signed-in customer of the store can.

**What the sender pays, and what is locked:**

- **Airtime and data:** these are discount products, so they never sell above face value. The sender locks the **face value** (in their wallet's currency, as checkout pays today). At claim, the checkout charges the real price, which is at most face value, and the difference goes straight back to the sender's wallet. For "any network" the face value is the amount, whatever network wins.
- **Gift cards:** these are sold by rate, and the rate can move. The sender locks the price quoted now plus a **cushion** set by admins (`gift_price_cushion_bps`, 5% by default), shown as "up to". At claim, the actual price is charged and the rest is returned. If the price has moved past the cushion, the claim waits, the sender is asked to add the difference or cancel, and the claimer is told "This gift is being updated by its sender".
- The sender's identity check follows the category rules as checkout does (gift cards need it where the market says so), checked **when the gift is made**, since the sender is the buyer.

**Making a gift** is `POST /v1/store/gifts` with `{ kind, product_key | network, amount | value, visibility, message?, expires_in_days?, recipient_email?, preview?, expected_amount? }`:

- First with `preview: true`, which returns what will be locked and the terms version.
- Then the real call, with `expected_amount` and the current `terms_version`. A changed price is `price_changed`; terms not accepted are `terms_not_accepted`.
- The new gift and its ledger entry are written in one transaction: `gift:<id>:lock`, from `customer_wallet` to `customer_wallet_locked`.
- A wallet that is too low is `wallet_balance_low`, saying how much to add.
- The answer carries the link **once**, and again on the sender's own gift page.

**Limits** (per market, admin-set; refusal code in brackets):

- open gifts per sender (20, `too_many_gifts`);
- value per gift (`gift_too_large`);
- total locked in open gifts per sender (`gift_limit_reached`);
- new gifts per sender per day (`gift_daily_limit`).

These keep a compromised account from emptying its wallet into links.

**Cancelling:** `POST /v1/store/gifts/:id/cancel` works only while the gift is `open`, never during a claim. It unlocks the money (`gift:<id>:unlock`) and kills the link at once.

**Expiry:** the hourly `gifts` job unlocks expired gifts the same way and tells the sender.

## The link and the card image

- **The token:** the link is `https://<store host>/g/<token>`. The token is `bcg_` plus 22 random URL-safe characters. Only its SHA-256 is looked up; it is also kept encrypted (`ENCRYPTION_KEY`) so the sender can see the link again. **The link is the gift's value for public gifts**, so it is handled like a code: never logged (redacted like `/a/` order links), never put in webhooks, never shown to admins.
- **Pages are never indexed:** `/g/` pages are `noindex, nofollow`, disallowed in robots.txt, and sent with `Referrer-Policy: no-referrer`. Indexing a claimable link would hand the gift to anyone searching.
- **The SEO work** goes into an indexed landing page, **`/gifts`** ("Send airtime, data and gift cards as a gift"). It has its own Open Graph card and JSON-LD, and is linked from the footer and the Mobile catalogue. A link shared on WhatsApp, X or Facebook previews as the gift's card.
- **The card image:** `/g/<token>/card.png` is drawn by the storefront with `ImageResponse`, as udozo.com's seller cards are. It is 1200 × 630, on Open Graph and Twitter (`summary_large_image`), and its address is the token's, so it is private like the page. It shows:
  - the amount in its currency (₦2,000 Airtime, 1.5 GB Data, $25 Amazon gift card);
  - the network's or brand's logo from the brand registry (any-network airtime shows "Any network");
  - "A gift from Chidi A." and the message;
  - the store's name and logo (bitocard.com's, or the reseller's: never BitoCard's on a reseller's store);
  - a drawn **Claim** button.

  Once the gift is claimed, expired or cancelled, the image says so ("Claimed", "This gift has ended"), and is cached for 10 minutes at most. A **Download card** button on the sender's page saves the same PNG for sharing as a picture, with the link sent beside it.
- **The page** (`/g/<token>`, server-rendered from `GET /v1/store/gifts/claim/:token`) shows the same card, the message and a big **Claim** button. Below that come the claim steps, or "Sign in to claim" for a private gift.

## Claiming

**A public airtime or data gift:**

1. Type the mobile number. It must be the gift's country's (`PhoneInput` locked to it).
2. Its network is shown as it is typed (`GET /v1/store/network-detect`, the existing majority vote).
3. Checks:
   - **One network:** the detected network must be the gift's (`network_mismatch`, "This gift is for MTN numbers"). A ported number the detection gets wrong is refused by the supplier, which reopens the gift.
   - **Any network:** the detected network chooses the product. If it cannot be told, the claimer picks the network from the list.
4. Press **Claim**: `POST /v1/store/gifts/claim/:token { phone, network? }`. Above the button: "Airtime sent to this number cannot be taken back."
5. The gift is claimed in one conditional update (`open` → `claiming`). The checkout is created and paid from the locked money (`gift:<id>:pay`: `customer_wallet_locked` to the seller's `customer_payments`, the difference back to the sender's wallet), and the order is placed. A second click, or a second person, gets `gift_already_claimed`.
6. The page becomes the **status page**. It polls the claim every 3 seconds: Sending, then Delivered (with the network's reference) or Not delivered.

**A public gift card:** the claimer types an email address and presses Claim.

- The code is **emailed there only** (the existing delivery email, under the store's name). It is not shown on the page, because the sender also holds the link and could read it.
- The email carries the order page link, proved by the emailed code (`access.method: email`), as for resellers' customers today.

**A private gift:**

- **Claim** first signs the person in at the store (`/signin?next=/g/<token>`, sign-up offered), with a confirmed email (and the named email when the sender set one: `gift_not_for_you`).
- Then come the same steps:
  - **Airtime and data:** the number is prefilled from their confirmed numbers, or they can type another.
  - **Gift cards:** the code goes to their account's email, and the order appears in their Orders as "Gift from Chidi A.".
- The claimer's account is linked to the gift (`claimer_customer_id`).

**What happens to the money:**

| What happened | Money | Gift |
|---|---|---|
| Delivered | The store's margin and BitoCard's wholesale settle as in any checkout | `claimed` |
| Clearly failed (refused number, plan withdrawn) | The checkout's refund goes **back to the locked wallet** (`gift:<id>:relock`), not the sender's spendable balance | `open` again; the claimer is told why and may try another number. After 3 failed claims it is `failed` and the money is unlocked to the sender |
| Unclear | The order waits as every order does ("unclear is not failed") | `claiming` until it settles |
| Product no longer sold (plan gone) | Nothing taken | Claim refused (`gift_unavailable`); the sender is told and may cancel |

**Abuse limits on claiming:**

- every claim route is a sensitive route, on the strict per-address limit;
- per gift, 10 claim attempts an hour;
- per phone number, 5 gift claims a day across all gifts (`claim_limit`);
- per address, 20 a day;
- every attempt is recorded in `gift_claims` with its outcome, and the number and address only as HMACs.

These stop bots harvesting public links that were posted publicly.

## Telling people

**The sender** is told when:

- the gift is claimed and delivered: "Your ₦2,000 MTN airtime gift was claimed by 0803 123 4567";
- a claim failed;
- it expired;
- it needs a top-up (gift cards).

Each goes to the inbox, push and email (`customer.gift.claimed|failed|expired|needs_funds`). The claimer's full number is shown to the sender, as the owner asked; for gift cards the email is masked (`ch…@gmail.com`). The privacy notice must say so.

**The claimer**, if they have an account, is told of delivery like any order. A public claimer has the status page and, for gift cards, the email.

## Where it shows

**Storefront (bitocard.com and resellers' stores):**

- **Account > Gifts** (`/account/gifts`): Sent, with each gift's status, link, Copy, Share to WhatsApp, Download card and Cancel; and Received, the private gifts claimed into this account.
- **Send a gift** (`/account/gifts/new`): kind, then network and amount or plan, or a gift card; public or private; message; expiry; the price and what is locked; the terms tick; Send.
- A **Send as a gift** button on airtime, data and gift card pages (`?gift=1` opens the form filled in).
- `/g/<token>` and its card image; `/gifts` (indexed).
- A gift tile among Home's "I want to" cards.

**The mobile app** (`mobile/bitocard`): Send a gift, Gifts, and links to `/g/*` opened in the app (added to `appLink`, `app.json` intent filters and app-links at once). This is the last phase.

**Admin:**

- **Orders > Gifts** (`GET /v1/admin/gifts?status&kind&q`; support reads, operations act). Each gift with its checkout and claim attempts; never the token or link.
- **Cancel with refund** (`POST /v1/admin/gifts/:id/cancel { reason }`, audited `gift.cancelled`).
- Settings per market for the limits, the default and longest expiry, and the gift card cushion (`PUT /v1/admin/gifts/settings/:country`, finance, step-up, audited).

**SHQ:** the reseller sees gifts made on their stores (Orders > **Gifts**, sessions only). Each claimed gift is an ordinary order with its margin.

**Reseller API** (API-first): `/v1/gifts` (scopes `gifts:read`, `gifts:write`) lets a reseller's own system make, list and cancel gifts for their customers by `customer_reference`. The links point at the reseller's published store, or at bitocard.com's neutral claim page when they have none. Webhook events: `gift.created`, `gift.claimed`, `gift.expired`, `gift.cancelled`, carrying the gift without its link. All of it is documented in `apps/docs`. This is phase 4.

## Data

**`gifts`:**

- `id`, `number` (`G-000123`), `store_id`, `reseller_id` (the seller), `sender_customer_id`, `mode`;
- `kind` (`airtime`, `data`, `gift_card`), `visibility`, `country`, `network` (null: any), `product_key` (null for any-network airtime);
- `face_value_minor`, `face_currency`, `locked_minor`, `currency`;
- `message`, `sender_name`, `recipient_email` (private only);
- `token_hash` (unique), `token_encrypted`, `terms_version`;
- `status` (`open`, `claiming`, `claimed`, `failed`, `expired`, `cancelled`), `expires_at`;
- `claim_failures`, `claimer_customer_id`, `claimer_phone` (encrypted), `claimer_email` (encrypted), `claimed_at`, `checkout_id`;
- `created_at`, `updated_at`.

**Other tables:**

- `gift_claims`: one row per attempt, holding the phone and address HMACs, the outcome and the error code.
- `gift_settings`: one row per market.

**`checkouts.gift_id`:** a checkout made by a claim is paid by method `gift`, with no gateway. Its refunds go to the gift, not the wallet (`CheckoutService.refund` branches on it), and the sender's order list names it "Gift to …".

**Ledger:** the references `gift:<id>:lock`, `:pay`, `:relock` and `:unlock`, each posted once. `customer_wallet_locked` never goes below zero. The gift's own reconciliation checks that each open gift's `locked_minor` equals its lock less its pay and unlock entries.

## Phases

1. **API core.**
   - Migration and switch, settings, making, cancelling and expiring gifts (ledger), and private airtime claims through the checkout.
   - Tests on PGlite and Docker, including two claims racing and a failed order reopening the gift.
2. **Public claims and sharing.**
   - Public airtime claims with network detection, and the status page.
   - The card PNG and the `/g/` page, the abuse limits, and the indexed `/gifts` page.
   - Account > Gifts, Send a gift, and notifications.
3. **Data and gift cards.**
   - Data plans with network matching, gift cards claimed to email, and the gift card cushion with "needs funds".
4. **Resellers.**
   - Resellers' stores (the store's brand on the card), SHQ's Gifts, the reseller API and webhook events, and the docs.
5. **The app, and giveaways.**
   - The mobile app's screens.
   - Optionally, **giveaway gifts** for marketing: one link, many claims ("the first 100 people get ₦200"), funded by the sender or, for BitoCard's own campaigns, by admins from the `promotions` account. Each claim is a separate checkout, with one claim per number and per account.
   - Optionally, a claimer who signs up through a gift counts as the sender's referral.

## Legal owed before `gifts` goes on

- **Terms of use, a new Gifts section:**
  - the link is like cash, and a public gift can be claimed by anyone who has it;
  - no refund once claimed, including a wrong number or the wrong person;
  - unclaimed gifts return to the sender's wallet at expiry;
  - the sender is responsible for who they share it with;
  - limits and abuse rules.
- **Reseller terms:** gifts made on their stores, and their margin.
- **Privacy notice:**
  - the claimer's number, or masked email, is shown to the sender;
  - claim attempts are kept as hashes, and for how long;
  - the gift's message is shown to whoever has the link.
- **Lawyers' review:** whether an open, transferable gift link is a stored-value or gift-voucher instrument in any market (the money is always the sender's until claimed or returned, which should keep it a purchase for a third party), and gift card rules on onward transfer.

## Open decisions (each with a recommended default)

- **The claimer's number shown to the sender in full?** Recommended: yes, as asked, for airtime and data; masked email for gift cards.
- **Gifts paid by card at the time of sending, without a wallet?** Recommended: wallet only at first (top up first), since the lock is a wallet movement.
- **Default expiry?** Recommended: 30 days, with 90 the longest.
- **Gift card claims across countries** (a US Amazon card claimed by someone in Nigeria)? Recommended: allowed. The card is the product, and the claimer just receives a code.

## Build progress

**Phase 1 (built, 1 December 2026): private airtime gifts, in the API only.**

- **Data:** migration `20270306000000_gifts` adds `gifts`, `gift_claims`, `gift_settings` and `checkouts.gift_id`.
- **Switch and job:** the switch `gifts` (global, country or reseller). The hourly `gifts` job (`23 * * * *`, BitoCard's) ends unclaimed gifts.
- **Code:** `apps/api/src/gifts/` (`GiftsService`, `CustomerGiftsController`, `AdminGiftsController`, `GiftsModule`).
- **Sending:** `GET /v1/store/gifts/options`, then `POST /v1/store/gifts` with `{ kind: airtime, visibility: private, product_id | country, amount, message?, expires_in_days?, recipient_email?, preview?, expected_amount?, terms_version }`.
  - It needs the transaction PIN (`TransactionPinGuard`) and the sender's identity check where the market's airtime rule asks for one.
  - It locks the price now (`QuotesService.estimate`; for any network, the dearest of the country's airtime products on sale), plus 5% when the price is in another currency than the face value.
  - Refusals: `terms_not_accepted`, `price_changed`, `wallet_balance_low`, `too_many_gifts`, `gift_daily_limit`, `gift_limit_reached`, `gift_too_large` and `gift_unavailable`.
  - `GET /v1/store/gifts(/:id)` gives the sender their gifts, with the link. `POST /v1/store/gifts/:id/cancel` cancels one.
- **Claiming:** `GET /v1/store/gifts/claim/:token` is public and `no-store`. `POST /v1/store/gifts/claim/:token { phone, network? }` needs a signed-in customer of the same store with a confirmed email.
  - The number's network is detected (`network_mismatch` for a one-network gift; `network_required` when an any-network gift's number cannot be told).
  - At most 5 claims per number a day (`claim_limit`).
  - `CheckoutService.claimGift` makes the checkout (`gateway: gift`), paid `gift:<id>:pay:<checkout>` from the lock.
  - Refusals: `gift_already_claimed`, `gift_ended`, `gift_not_for_you`, `gift_price_changed` (the sender is told) and `gift_unavailable`.
- **Settling:**
  - Delivered: what the lock still holds goes back (`gift:<id>:unlock`), and the sender is told who claimed it (`customer.gift.claimed`).
  - Failed: the refund goes back into the lock and the gift reopens; after 3 failures it ends `failed` with everything back (`customer.gift.failed`).
  - Cancelled or expired: everything back (`customer.gift.expired`).
  - A delivered gift order that finance refunds goes to the sender's spendable wallet.
- **Admins:** `GET /v1/admin/gifts(?status&q)` and `/:id` with its claims (never the link or the claimer's number). `POST /v1/admin/gifts/:id/cancel { reason }` (operations, audited `gift.cancelled`). `GET|PUT /v1/admin/gifts/settings/:country` (finance with step-up for changes; audited `gift.settings_changed`).
- **Tests:** `apps/api/test/gifts.test.mjs` (PGlite and Docker).
- **Not yet (after phase 1):** public gifts, the `/g/` pages and card image, the screens, data and gift cards, resellers' API, and the app.

**Phase 2 (built, 1 December 2026): public gifts, the gift's page and card, and the storefront's screens.**

- **API:**
  - Gifts are `public` or `private` (`recipient_email` only on private ones).
  - `POST /v1/store/gifts/claim/:token` needs no sign-in for a public gift, only the store's own address (`BitoCard-Store`, else bitocard.com); `claimer_id` stays null.
  - Claims are limited: 10 attempts an hour per gift, `claims_per_address_day` per address (20, settable; the address kept only as an HMAC), and the strict per-address limit on sign-in routes (`isSensitive`).
  - The view's `failure_reason` is shown to anyone (a generic sentence). Whoever claims it gets the number back in the answer, but the view never shows it to others.
  - Migration `20270306100000_public_gifts`.
- **Storefront:**
  - `/g/<token>` (`app/g/[token]/page.tsx`): the card, who sent it and the message, then the claim form (`ClaimForm`: the number locked to the gift's country, Claim, then Being sent, refreshed every 3 seconds, then Sent to …), or Sign in to claim for a private gift. Never indexed (robots `Disallow: /g/`, `noindex`, `no-referrer`), with Open Graph and Twitter cards pointing at its image.
  - `/g/<token>/card.png` (`route.tsx`, `lib/gift-card.ts`): 1200 × 630, the amount in its currency's code, the network's icon, the sender, the message and Claim (or Claimed, Being sent, Ended); kept 10 minutes.
  - `/gifts`: the indexed page, in the sitemap.
  - Account > **Gifts** (`/account/gifts`: the list; `/account/gifts/new`: Send a gift, the price first, then the terms ticked; `/account/gifts/<id>`: Copy link, Send on WhatsApp, Download card, Cancel, and who claimed it).
- **Tests:** `apps/api/test/gifts.test.mjs`, `apps/storefront/test/gifts.test.ts`.
- **Not yet (after phase 2):** data and gift cards (phase 3), resellers' API and their brand on the card (phase 4), and the app and giveaways (phase 5).

**Phase 3 (built, 1 December 2026): data and gift cards.**

- **Data:** migration `20270306200000_gift_data_and_cards` adds `gifts.claimer_email` (encrypted), `gifts.needs_minor` and `gift_settings.price_cushion_bps` (500).
- **Sending:** `kind` is `airtime`, `data` or `gift_card`.
  - Data and gift cards name their `product_id` (a data plan of the network, a gift card on sale at the store); a data plan with one value needs no `amount`.
  - The sender's identity check follows the kind's category (gift cards need it where the market says so).
  - A gift card locks its price now plus the market's cushion (`price_cushion_bps`, settable by finance on `PUT /v1/admin/gifts/settings/:country`). A gift follows its seller's market's settings, not the product's country (a US gift card sent from Nigeria follows Nigeria's).
- **Claiming:**
  - Data is claimed to a number on the plan's network, as one-network airtime is (`network_mismatch`).
  - A gift card is claimed to an email address: `POST …/claim/:token { email }`; a signed-in claimer of a private gift may leave it out for their account's. Limited per address a day as numbers are (`claims_per_phone_day`).
  - The codes go only to that email (the delivery email, under the store's name). The order is marked `recipient.gift: claimer`, so its order page is proved by a code emailed to the claimer (`access.method: email`), never by the sender's sign-in. The sender's checkout never shows the codes, and shows the email masked.
  - The sender is told who claimed it: the number in full, the email masked (`a***@gmail.com`).
- **When the price moves past the lock** (any kind, gift cards above all): the claim is refused with `gift_needs_funds` and nothing taken; the gift keeps how much more it needs (`needs`, worked out again with the cushion) and the sender is told (`customer.gift.needs_funds`, once a day). Claimers see "This gift is being updated by its sender" (`needs_funds` on the view). `POST /v1/store/gifts/:id/add-funds { preview?, expected_amount? }` (transaction PIN) works the amount out again, then locks exactly that (`gift:<id>:add:<n>`, claimed on what was locked, so it is added once); or the sender cancels.
- **Storefront:** Send a gift has Airtime, Data and Gift card (`/account/gifts/new?kind=`; a gift card from its page's **Send as a gift**, `?card=<key>`, also on data plans and airtime); the claim form asks a gift card's email; the sender's gift page has **Add** when it needs more; the card image names the plan or gift card with the brand's icon.
- **Tests:** `apps/api/test/gifts.test.mjs` (data, gift cards public and private, the cushion, needs and add funds), `apps/storefront/test/gifts.test.ts`.
- **Not yet:** resellers' API and their brand on the card (phase 4), and the app and giveaways (phase 5).

**Phase 4 (built, 1 December 2026): resellers.**

- **Data:** migration `20270307000000_reseller_gifts`:
  - `gifts.source` (`store` or `api`), `customer_reference`, `hold_id`, `order_id`, `simulate`, and `sender_id` nullable (a check ties them together);
  - `orders.gift_id`.
- **The reseller API** (`ResellerGiftsController`, `/v1/gifts`, tag Gifts, scopes `gifts:read` and `gifts:write`, BitoCard's only):
  - `POST /v1/gifts { kind, product_id | country, amount?, customer_reference, sender_name, message?, expires_in_days?, preview?, expected_amount?, simulate? }` makes a **public** gift for one of the reseller's own customers (private is refused: their customers hold no store account).
  - It holds from the reseller's wallet what its order will cost them (`QuotesService.estimate(…, { wholesale: true })`: wholesale and tax, plus the market's cushion for gift cards), reference `gift:<id>:hold`.
  - The market's limits apply per `customer_reference`. Live needs an active account (`reseller_not_verified`).
  - `GET /v1/gifts` (`?status&source&customer_reference`) and `GET /v1/gifts/:id` list every gift sold through the reseller: their own with the link (`url`), their store customers' without the link or who claimed it. `POST /v1/gifts/:id/cancel` cancels their own (`gift_sent_by_customer` for a customer's).
- **Where it is claimed:** on the gift's store (the API key's, else the reseller's oldest published store) once it is published; until then on bitocard.com's neutral claim page under the store's name. Anyone with the link claims it; a signed-in customer is ignored.
- **Claiming one** places an ordinary order on the reseller's account (`GiftsService.claimApi`):
  - it is quoted for the claimer's number or email, with the customer reference;
  - the gift's hold goes back, then `OrdersService.create(…, { giftId })` holds what the order costs now;
  - an order not placed holds the gift's money again and reopens it (or ends it, when the wallet no longer covers it).
- **Settling:** the order's outcome reaches the gift (`OrdersService.onGiftOrder`, `GiftsService.orderSettled`). Delivered: claimed. Failed: held again (`gift:<id>:hold:<order>`, once per order) and reopened, or ended after three failures.
- **Repairs:** the hourly `gifts` job settles claims whose order settled unseen, and releases the holds of ended gifts.
- **Webhook events** (`gift.created`, `gift.claimed`, `gift.failed`, `gift.expired`, `gift.cancelled`) carry `GiftSummary`, never the link:
  - they cover the reseller's own gifts and their store customers' alike, recorded in the transaction that changes the gift;
  - none for BitoCard's house accounts.
- **SHQ:** Orders > **Gifts** (`/gifts`): every gift with its status, who made it and who claimed it, and the reseller's own open gifts' **Copy link** and **Cancel**; API keys can be given the two gift scopes.
- **The card:** the gift's page and card image carry the store's brand: its logo (an https PNG or JPEG, fetched within 3 seconds) beside its name, and its main colour leading the card (`store.logo_url` and `store.color` on the claim view).
- **Docs:** the Gifts guide (`apps/docs/content/gifts.md`), the reference's Gifts section, the five events and the changelog.
- **Tests:** `apps/api/test/gifts.test.mjs` (resellers' own gifts: hold and claim as an order, failed claims, cancel and expiry, store customers' gifts without a link, scopes and gates; PGlite and Docker), `apps/shq/test/gifts.test.tsx`, `apps/storefront/test/gifts.test.ts`.
- **Not yet:** the app and giveaways (phase 5). The reseller terms still owe a Gifts clause (see Legal owed).

**Phase 5, the app (built, 1 December 2026): gifts in BitoCard's mobile app** (`mobile/bitocard`).

- **Screens:**
  - **Gifts** (`/gifts`, Account > Gifts): the gifts sent, each opening its page, and **Send a gift** where gifts are open.
  - **Send a gift** (`/gifts/new`): Airtime (a network or any network, an amount), Data (a network's plan) or a Gift card (`?card=<key>`, from a gift card's page's **Send as a gift**); who can claim it, a message and how long it lasts; the price set aside first, the terms ticked (a checkbox), then sent, confirmed with Face ID, the fingerprint or the PIN, with a kept Idempotency-Key.
  - **The gift's page** (`/gifts/[id]`): Share the gift (the phone's share sheet), Send on WhatsApp, Copy link, Cancel gift (asked first), and Add the difference when its price went up.
  - **A gift's link** (`/g/[token]`, signed in or not): the card with the store's colour, who sent it and their message, then the number (with the contacts button; the network chosen when it cannot be told) or the email, Claim, and the status checked every 3 seconds while it is sent; a private gift asks to sign in first and sign-in comes back to it (`next`, `safeNext` in `src/lib/links.ts`).
- **Links:** `/g/<token>`, `/account/gifts`, `/account/gifts/new` and `/account/gifts/<id>` open the app's screens (`appLink`), claimed by bitocard.com's app-link files (`appLinkPaths`) and the app's intent filters (`app.json`), all three in step.
- **Rules** in `src/lib/gifts.ts` (titles, share text, what claiming asks, when to keep checking, messages).
- **Tests:** `mobile/bitocard/test/gifts.test.ts`, `mobile/bitocard/test/screens/gifts.test.tsx`, `apps/storefront/test/app-links.test.ts`. No EAS build was made.

**Phase 5, giveaways and the referral link-up (built, 2 December 2026).**

- **Giveaways, funded by the sender** (migration `20270308000000_gift_giveaways`): `POST /v1/store/gifts { …, claims }` (2 up to the market's `max_giveaway_claims`, 100 by default, `PUT /v1/admin/gifts/settings/:country`) makes one link that that many people claim, public or private, never for one email. The sender locks the most one claim may cost once for every claim (`gifts.unit_lock_minor` × `claim_limit`; the market's largest gift is per claim, its most locked is the whole). The preview says `claims` and `per_claim`.
- **Claiming one:** the claimer's row is written first (`gift_claims.outcome` `held`; partial unique indexes keep each number, email and account to one per giveaway: `giveaway_already_claimed`), then a place is taken in one conditional update (`claims_used < claim_limit`, else `gift_all_claimed`), then the claim is an ordinary checkout paid from the sender's lock, at most `unit_lock_minor` (`CheckoutService.claimGift` takes the checkout's ID up front, so a claim settling at once is found by it). The sender cannot claim their own (`own_gift`). The answer carries `your_claim` (`delivered`, `on_its_way` or `failed`): the giveaway stays `open` while others claim.
- **Settling:** a delivered claim becomes `delivered`, counts towards `claims_delivered` and takes its price off `locked_minor`; once every place is delivered the gift is `claimed`, the rest of the lock goes back (`gift:<id>:unlock`) and the sender is told once. A failed claim's price is already back in the lock: the claim becomes `failed` and its place (and the number) is free again. A giveaway never needs funds added: a price past what each claim locked refuses the claim (`gift_unavailable`).
- **One number, one claim, whatever the gift** (14 December 2026, the owner's request; migration `20270326000000_giveaway_numbers`): `gift_claims.number_hash` (an HMAC of the claimer's mobile number in E.164, so `0803…`, `+234 803…` and `234803…` are one number) has its own partial unique index per giveaway, and a number already holding a claim is refused before anything is sent (`giveaway_already_claimed`, `param: phone`). Airtime and data go to the number itself. A **gift card giveaway** (claimed to an email address, any number of which anyone can make) also takes the claimer's mobile number from the giveaway's market (`number_country`), confirmed by a code texted to it: `POST /v1/store/gifts/claim/:token/code { phone }` (`gift_claim_codes`: only hashes, 10 minutes, 5 tries counted atomically, one a minute per gift and number, five a day per number, the market's claims a day per address; refused for a number that has claimed and for gifts needing none, `code_not_needed`), then the claim with `{ email, phone, code }` (`code_invalid`, `code_expired`); the code is used up once the number holds its claim. The claim view says `confirm_number`. Gift card giveaways cannot be made where the market texts no codes (`giveaway_unavailable`). bitocard.com's claim page and the app's ask the number, **Text me a code**, then the code. Tests: `apps/api/test/gifts.test.mjs` (gift cards), `apps/storefront/test/gifts.test.ts`, `mobile/bitocard/test/screens/gifts.test.tsx`.
- **Ending:** cancelled or expired only while no claim is on its way (`gift_claims_in_progress`; the hourly job tries again), unlocking what the lock still holds, once. The expiry notice says how many of its claims were delivered.
- **Shown as** `giveaway { claims, left, delivered, per_claim }` (null for a gift to one person) on the sender's gift, the claim view, the reseller's summary and its webhook events (`GiftSummary`), and admins'. Storefront: Send a gift's **How many people can claim it**, the claim page's "12 of 100 left. One each.", this claim's outcome and "Every place is taken for now"; the sender's page counts the claims delivered. The app: the same on Send a gift, a gift's link and a gift's page.
- **Not built:** BitoCard's own campaigns funded from `promotions` (a budget, a spending cap and who approves them are still to decide), and giveaways through the reseller API (`/v1/gifts` stays one claim).
- **The referral link-up:** sign-up takes `gift_token` (bitocard.com; `POST /v1/store/account/signup`); without a referral code, the sender of the bitocard.com gift it names counts as who invited them (`PromotionsService.giftSender`: a store customer's gift on bitocard.com, its sender active), so the referral bonus follows its usual rules once they confirm their email. A referral code wins. The storefront sends it when sign-up's `next` is a gift's page (`giftTokenOf`), and the claim page links **Create a free account** there; the app's gift link opens sign-up with `?gift=`.
- **Tests:** `apps/api/test/gifts.test.mjs` (giveaways), `apps/storefront/test/gifts.test.ts`, `mobile/bitocard/test/gifts.test.ts`, `mobile/bitocard/test/screens/gifts.test.tsx`, `mobile/bitocard/test/screens/referrals.test.tsx`.
