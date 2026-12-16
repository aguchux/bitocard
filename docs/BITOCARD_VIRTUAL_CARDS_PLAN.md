# BitoCard virtual cards: integration and implementation plan

Planned 16 December 2026 at the owner's request: virtual card issuing as a BitoCard product for bitocard.com's own customers (web and app), for resellers, and for resellers' customers (hosted stores and the reseller API). It replaces two earlier decisions: removing virtual cards (14 November 2026) and leaving them to Afrippa (4 December 2026). Provider research is in [`virtual-card-issuing.md`](virtual-card-issuing.md).

Status: **phases 1 to 6, 7a and 7b built, and 6b's Bitnob adapter built against its sandbox** (see [Build progress](#build-progress)). Phase 0's gates (provider contract, written answers, legal view) come before any live code. Phases 1 to 7b are built against the sandbox issuer while phase 0 runs.

**The owner's answers (16 December 2026):**
- Bitnob is the first issuer.
- De-Golojan Technologies Ltd (Nigeria) contracts with it.
- Cards are loaded only from wallet money the person could withdraw.
- In the app, cards replace the Cash out blank card on Home; Cash out moves to the wallet's actions.

## Build progress

- **Phase 1, foundation (built 16 December 2026):**
  - The records: migration `20270330000000_virtual_cards` with `card_programs`, `cardholders`, `cards`, `card_movements`, `card_transactions`, `card_webhooks`, `card_reconciliations` and `card_reveals`. Checks in the database: only four digits fit `last4`, mirrored balances are never negative, amounts are positive.
  - The ledger: new account kinds `card_float` and `card_costs` (debit-normal), `card_balance`, `card_authorised` and `card_funding_pending` (owned by the card, `card:<id>`, never below zero), and `card_revenue`.
  - The issuer interface and its sandbox: `CardIssuer` and `IssuerError` in `apps/api/src/cards/issuers/issuer.ts`. `SandboxCardIssuer` is stateless, with outcomes chosen by magic values: last name `Reject` or `Pending`; amounts ending in 13 cents are refused, 99 cents unclear. Its balances are read from the ledger.
  - Choosing an issuer: `CardIssuers` gives test mode the sandbox issuer. Live waits for the Bitnob adapter (`issuer_adapter_not_built`).
  - Bitnob's client: `BitnobClient` signs requests with HMAC-SHA256 over `CLIENT_ID:TIMESTAMP:NONCE:BODY`, reads `whoami` and the balances, and converts its micro-dollar amounts.
  - Settings > Integrations > **Virtual cards (Bitnob)**: `BITNOB_CLIENT_ID`, `BITNOB_CLIENT_SECRET`, `BITNOB_WEBHOOK_SECRET`, `BITNOB_CARD_PROGRAM`, `BITNOB_SANDBOX`, `BITNOB_API_URL` and `CARD_FLOAT_MIN_USD`. Test connection names the environment the credentials belong to, warns when they don't match the Sandbox switch, and shows the US dollar balance.
  - Notifications: `POST /v1/webhooks/cards/bitnob` checks `x-bitnob-signature` (HMAC-SHA512 with the webhook secret), stores the body sealed once per body and per event ID, and processes it after the reply. Each kind of notification goes to the handler registered for it (`CardWebhooksService.on`). A kind nothing handles yet is kept as `unhandled` and looked at again daily without spending its retries.
  - The **`cards`** job runs every 5 minutes.
  - Switches: `virtual_cards`, `reseller_virtual_cards` and `reseller_cards_api` (renamed `reseller_business_cards` in phase 7b), all off.
  - Helen: a `card` source, with only the last four digits.
  - Tests: `apps/api/test/virtual-cards.test.mjs`.
- **Phase 2, cardholders and cards (built 16 December 2026):**
  - **The customer endpoints**, `/v1/store/cards` (`StoreCardsController` and `CardsService` in `apps/api/src/cards/`; customer sessions; left out of the OpenAPI document):
    - `GET` (`?archived=true`): whether cards are offered and why not, the programme and its fees, the cardholder, the cards, how many more can be made, and the archived count.
    - `POST cardholder { consent, date_of_birth?, id_type, id_number, address_line1, city, state?, postal_code? }`: the details are passed to the issuer and never kept. Live uses the verified name. Asking again returns the same holder; a refused holder may try again.
    - `POST` (`{ label? }`, PIN).
    - `GET` and `PATCH :id` (`label`).
    - `POST :id/freeze` and `POST :id/unfreeze`. A card frozen by BitoCard or the issuer cannot be unfrozen or closed by its holder: `card_frozen_by_bitocard`.
    - `POST :id/terminate` (PIN). Only an empty card can be closed until phase 3: `card_has_balance`.
    - `POST :id/archive { archived }`, for closed cards only.
    - `POST :id/reveal` (PIN, never stored for replay). It answers the issuer's short-lived token, or made-up test details from the sandbox issuer. Every showing is recorded in `card_reveals`, limited to 10 a day per card (`reveal_limit_reached`), and the holder is told (`customer.security.card_revealed`).
  - **Who is offered cards:**
    - on bitocard.com, `virtual_cards` must be on for the market's house account;
    - on a reseller's store, `reseller_virtual_cards` must be on, the reseller verified for live, and the store's wallet must be BitoCard's;
    - either way: the market's programme, an issuer, a confirmed email, and live, the identity check.
  - **Waiting on the issuer:** a card shows as active only once the issuer confirms it. An unclear create stays `creating`, and an unclear close stays `terminating`. The `cards` job (and the issuer's `virtualcard.created`, `virtualcard.terminated`, `virtualcard.expiration` and `virtualcard.regularized` notifications) reads them back by issuer ID or our reference. After 30 minutes with no record at the issuer, a card is failed.
  - **Card programmes** (`CardProgramsService`): admin `GET /v1/admin/cards/programs` (finance, operations, support) and `PUT /v1/admin/cards/programs/:issuer/:country/:mode` (finance, step-up, audited `card_program.changed`). Test mode with the sandbox issuer falls back to the defaults when none is saved.
  - **Notices:** `customer.card.holder_updated`, `customer.card.ready`, `customer.card.failed`, `customer.card.frozen`, `customer.card.terminated`.
  - **Account deletion** is blocked while a live card is open (`account_has_cards`).
- **Phase 3, money (built 16 December 2026):** `CardMoneyService` in `apps/api/src/cards/card-money.ts`.
  - **The creation fee:** `POST /v1/store/cards { currency?, preview?, expected_amount? }` quotes the programme's fee in the paying wallet's currency at BitoCard's rate, then takes it from the wallet in the same transaction that writes the card (`card_fee`, `card_fee:create:<card>`, to `card_revenue`). It is BitoCard's fee, so any wallet money pays it. A card the issuer refuses, or never makes, gets it back (`card_fee_returned`). Short wallets get `wallet_balance_low`; a fee past what was shown, `rate_changed`.
  - **Loading:** `POST /v1/store/cards/:id/fund { amount, currency?, preview?, expected_amount? }` (US cents; PIN unless `preview`). Only an active card. Checks: the programme's minimum, the card's most (balance, held and moving together), the holder's daily and monthly totals, at most 5 loads a day, one load per card per 2 minutes (`card_load_too_soon`).
    - The funding fee is the programme's share of the amount (rounded up), at least its minimum.
    - The amount plus the fee comes from the chosen wallet at BitoCard's rate (`FxService.covering`). It must be **withdrawable money** (`CustomerWalletPayoutsService.withdrawable`, checked with the wallet locked): top-ups and sales past the payout hold. Loads count as withdrawals there (`cardOutTypes`); refused loads and unloads count as money returned (`cardBackTypes`), withdrawable again at once.
    - Locked first with the movement (`card_fund`, `card_fund:<id>:lock`: wallet to `card_funding_pending`, the fee to `card_revenue`, through `currency_exchange`), then the issuer is asked. Settled: `card_fund_settled` (`card_fund:<id>`) to `card_balance`, with the issuer's own fee to `card_costs`. Refused: the lock is reversed (`card_fund_returned`). Unclear: the movement waits `unclear`, read back by our reference by the `cards` job (1, 2, 5, 10, then every 30 minutes), failed after 30 minutes with no record, and finance told after an hour (`admin.card.movement_unclear`).
  - **Unloading:** `POST /v1/store/cards/:id/unload { amount, currency?, preview?, expected_amount? }` (PIN unless `preview`) moves money off an open card (not one BitoCard froze) to any wallet the customer holds at BitoCard's rate (`FxService.convert`), less the programme's unload fee. Set aside on the card first (`card_unload_lock`), then the issuer is asked; settled is `card_unload` into the wallet, refused puts it back on the card (`card_unload_returned`).
  - **Closing a card with money on it:** allowed once no payment is held and nothing is moving (`card_has_pending`). When the issuer has closed the card (the holder, BitoCard or the issuer itself), its balance goes back to the US dollar wallet (`refundClosed`, a `termination_refund` movement, `card_unload`), again whenever a late reversal or refund adds to it.
  - **Spending to the ledger** (`applyTransaction`, once per card and issuer ID, each entry referenced by the row):
    - an authorisation holds money (`card_balance` to `card_authorised`);
    - its settlement pays the merchant from `card_float`, with any difference from what was held put right;
    - a reversal releases the hold, a merchant refund comes back to the card, and an issuer's fee is passed on at cost;
    - a decline moves nothing, counts towards the card's declines and tells the holder why (`customer.card.declined`);
    - spending beyond what BitoCard's books hold is recorded without moving money and finance told.
    - Transactions are read back from the issuer on its `virtualcard.transaction` notifications, and swept hourly by the `cards` job (closed cards for 30 days).
  - **Test mode:** `POST /v1/store/cards/:id/simulate { kind, amount?, authorisation_id?, merchant? }` (authorisation, settlement, purchase, reversal, refund, decline, fee, issuer_terminated) runs spending through the same path.
  - **Activity:** `GET /v1/store/cards/:id/activity` gives loads, unloads and spending, newest first.
  - **The float:** admin `GET /v1/admin/cards/float?mode` (finance, operations, support) gives each issuer's float, what is on cards, BitoCard's own balance there, the floor and the latest reconciliations. `POST /v1/admin/cards/float { mode, issuer, amount, reason }` (finance, step-up, audited `card.float_funded`) records money sent to an issuer (`card_float_funded`, from `provider_balance` under `manual`). Below the floor (`CARD_FLOAT_MIN_USD`), a real issuer's new cards and loads are paused (`card_service_busy`) and finance told once a day (`admin.card.float_low`); the sandbox issuer has no float.
  - **The daily reconciliation** (job `card-reconciliation`, 03:30 UTC; `POST /v1/admin/cards/reconcile` runs it now): per issuer and mode, each open card's issuer balance against `card_balance`, the issuer's own balance against the float less what is on cards, and every movement settled in the last two days against its entry. Recorded in `card_reconciliations`; finance and operations told of any difference (`admin.card.reconciliation_mismatch`). Nothing is corrected automatically.
  - **Notices:** `customer.card.funded`, `customer.card.load_failed`, `customer.card.unloaded`, `customer.card.declined`.
  - **Not yet:** the monthly fee and a first load at creation (programmes default both to none). Resellers' cut of card fees came in phase 7a.
- **Phase 4 built** (16 December 2026): the customer screens, on the phase 2 and 3 routes (no API change).
  - **The app** (`mobile/bitocard`; needs a new build, which waits for the owner's go):
    - **Home's wallet slider** (`WalletCards`): the open cards after the wallets, each drawn as a card (`VirtualCardFace` in `src/components/virtual-card.tsx`: name, state, last four digits, balance, expiry, brand; never the full number). The row ends with **Get a card** (`AddVirtualCard`) wherever cards are offered or held. Cash out then moves onto each wallet card as a second button. Where cards are not offered (or an older API answers nothing), the slider keeps Cash out as before.
    - **Get a card** (`/cards/new`): what it costs, with the fees from the market's programme. Then the holder's details for the partner (ID type by country, number, date of birth, address, consent), unless already approved. Then the wallet (US dollars first), quoted first, and paid at that price (`expected_amount`) with the phone's lock or the PIN.
    - **The card page** (`/cards/[id]`, followed while it is made, closed or loaded):
      - Show card details (the eye on the face, after the phone's lock or the PIN): shown with screen capture blocked, a copy button per field, hidden after 60 seconds, copied fields cleared from the clipboard. A partner's secure view opens in the in-app browser.
      - The balance, what is held and what is on its way; Add money and Move to wallet (`/cards/move`: the wallet with how much of it can go on a card, the amount, the exact price, then confirm); Freeze and Unfreeze; Close card (asks first); Remove from my cards once closed.
      - The activity, and the sandbox's tools in test mode.
    - **Account > Cards** (`/cards`) has every card, with closed ones on request. Notices' `/account/cards(/<id>)` links open them.
    - Rules: `src/lib/cards.ts`. Tests: `test/cards.test.ts`, `test/screens/cards.test.tsx`.
  - **bitocard.com** (`apps/storefront`):
    - **Wallet > Cards** (`/account/cards`, in the Wallet sub menu): the cards, Get a card, and closed cards (`?closed=1`).
    - `/account/cards/new`: the fees, the holder's details form, then the fee quoted from a wallet and paid with the transaction PIN.
    - `/account/cards/<id>`:
      - Show card details after the PIN. The details pass through the site's server only in memory; a partner's secure view would be framed.
      - Add money and Move to a wallet, each priced first and sent at that price with the form's key; freeze, close and remove; the activity; the sandbox's tools.
    - Files: server actions in `lib/card-actions.ts`, rules in `lib/cards.ts`, `components/app/card-forms.tsx` and `card-face.tsx`. Tests: `test/cards.test.ts`.
- **Phase 5 built** (16 December 2026): admin **Orders > Virtual cards** (`/orders/cards`, `/orders/cards/<id>`).
  - **API** (`AdminCardsService`, `AdminCardsController` in `apps/api/src/cards/admin-cards.ts`, `/v1/admin/cards`; finance, operations and support read):
    - `GET overview?mode&days`: cards and cardholders by state; the period's cards made and closed, loads, funding fees, unloads, money returned on closing, failed loads, spending, refunds, declines and their rate; fees earned (`card_revenue`) less the issuer's costs (`card_costs`); channels and markets; what needs action (unclear loads, stuck cards, reconciliation mismatches, cards frozen by BitoCard); the floats; each day.
    - `GET list?mode&status|attention&q` (last four digits, reference, name or email) and `GET cardholders`.
    - `GET :id`: the card's story. Its loads and unloads (each with `can_check`), spending, ledger entries, reveals (counts only, never details) and what admins did.
    - `GET report.csv?mode&from&to`: every load, unload and transaction, cells made safe for spreadsheets.
  - **Actions** (audited `card.*`):
    - **Check with the issuer** (`POST :id/check`, finance and operations): reads a card being made or closed, posts its transactions, settles its unclear loads, and returns a closed card's balance. A card the issuer still reports open keeps BitoCard's own state, so a freeze is never undone.
    - **Check a load** (`POST movements/:id/check`, finance and operations).
    - **Freeze and unfreeze for BitoCard** (`POST :id/freeze|unfreeze { reason }`, operations): the holder cannot unfreeze it.
    - **Close** (`POST :id/terminate { reason }`, operations after step-up): refused while money is on its way; the balance goes back to the holder's US dollar wallet.
  - **The page** also has the float per issuer, with **Record money sent** (finance) and **Run reconciliation** (finance and operations), the latest reconciliation's mismatches, the cardholders, the card programmes with Add and Edit (finance: issuer, network, fees and limits, on or off), and the report.
  - Files: hooks in `@bitocard/api-client/admin` (`cards.ts`), `apps/admin/components/cards.tsx`. Tests: `apps/api/test/virtual-cards.test.mjs` (admin), `apps/admin/test/cards.test.tsx`.
- **Phase 6 built** (16 December 2026): risk and disputes (migration `20270331000000_virtual_card_risk`).
  - **Limits** (in each programme, finance's to set):
    - New holders (enrolled under 30 days and fewer than 3 loads succeeded) load at most `new_holder_daily_load_cents` a day and hold at most `new_holder_max_balance_cents` on a card (US$500 each by default; never above everyone's).
    - `holder_daily_loads` loads a day across a holder's cards (5).
    - Still one load per card every 2 minutes.
  - **Blocked merchant categories** (`blocked_mccs`: 4829 money transfer, 6051 quasi-cash and crypto, 6540 stored-value loads, 7800 to 7802 lotteries and race betting, 7995 gambling) are passed to the issuer when a card is made, with the programme's decline limit. The sandbox issuer declines them (`simulate`'s `mcc`). A payment the issuer lets through at one anyway freezes the card for BitoCard (`frozen_by: risk`, which the holder cannot undo) and tells operations (`admin.card.risk`; `CardRiskService.checkMerchant` in `src/cards/card-risk.ts`, on every transaction posted through `CardMoneyService.onApplied`).
  - **The decline guard:** each decline is told to the holder with why and what to do (`declineAdvice`: not enough on the card, a blocked kind of merchant, a limit, a frozen card). A second decline within 24 hours also suggests freezing the card (`customer.card.decline_warning`).
  - **Suspended and fraud accounts** (the `cards` job's `risk` part):
    - Active cards of a disabled or deleted customer, a suspended reseller or a store no longer published are frozen for BitoCard. Lifting the suspension leaves them frozen: an admin decides.
    - Cards of an account Helen closed for fraud are closed. Their balance returns to the US dollar wallet, then follows the account's other money into the fraud reserve. Money on an open card counts as money held (`FraudReserveService.holdsMoney`).
  - **Helen's signals:** `card_load_unload` (money loaded then moved off the same card within the hour, twice or more in 30 days) and `card_decline_closures` (2 or more cards closed by the issuer after declines in 90 days). Helen's card source shows each card's disputes.
  - **Disputes** (`CardDisputesService`, `AdminCardDisputesController` in `src/cards/card-disputes.ts`; `card_disputes`):
    - **Opening:** the holder reports a payment from its row (`POST /v1/store/cards/:id/transactions/:transaction/dispute { reason: unrecognised | not_received | duplicate | wrong_amount, message }`). Only money taken from the card (a payment, its settlement or an issuer's fee) in the last 120 days can be reported, once each. Activity rows carry `can_dispute` and `dispute`.
    - **The dispute:** it opens in the disputes module with topic `card` (straight to BitoCard at bitocard.com, the store first at a reseller's). It is filed with the issuer at once under `bc_vcd_…` (`fileDispute`), and tried again by the job until the issuer answers clearly. A clear refusal tells finance and operations (`admin.card.dispute`), who can file it again (`POST /v1/admin/cards/disputes/:id/file`).
    - **Unrecognised payments** also freeze the card; the holder can unfreeze it.
    - **The decision:** the job reads filed disputes back from the issuer every 6 hours, and finance can record the issuer's decision (`POST /v1/admin/cards/disputes/:id/decide { outcome: won|lost, holder_at_fault?, fee?, note }`, after step-up).
      - **Won:** the money goes back on the card as a card refund (into the wallet if the card is closed).
      - **Lost, the payment being the holder's own:** the issuer's fee is passed on, never more than the card holds.
      - Either way the dispute is resolved `card_refunded` or `card_declined` and the holder told. The disputes module's own actions refuse card disputes (`use_card_dispute`).
  - **Screens:**
    - **Admin:** the card's Disputes card (File again, Decide), Needs action counting disputes not filed, and the programme form's new holders' limits, loads a day and blocked categories.
    - **bitocard.com:** Report a problem on each payment (`DisputePayment`, `disputeCardPayment`).
    - **The app:** Report a problem (`/cards/dispute`); a disputed payment links to its dispute.
  - **Tests:** `apps/api/test/virtual-cards.test.mjs` (card risk and disputes), `apps/admin/test/cards.test.tsx`, `apps/storefront/test/cards.test.ts`, `mobile/bitocard/test/screens/cards.test.tsx`.
  - **Not built:** a replacement card with the balance moved (phase 9; the holder closes the card and gets a new one); disputes for business cards' payments.
- **Phase 7a built** (16 December 2026): cards on resellers' hosted stores (migration `20270401000000_reseller_card_fees`).
  - **Where:** offered since phase 2 where `reseller_virtual_cards` is on for the reseller (since 16 December 2026 only where it is switched on for both their market and them; see Who gets cards), the store is published, the reseller is verified live and the store's wallets are BitoCard's (not while the reseller's own gateway collects). The store's sandbox uses BitoCard's sandbox issuer.
  - **The reseller's markup** (`resellers.card_fee_markup_bps`, 0 by default): one percentage on each of BitoCard's card fees (creation, funding, unload, and the monthly fee once charged), rounded up, held to the market's markup cap and 100% (`cardFeeMarkup` in `src/cards/card-programs.ts`). Their stores' customers see and pay the fees with it (`markedUpProgram`; quotes add it to BitoCard's exact fee, `feeMarkup` in `card-money.ts`); bitocard.com's customers never do.
  - **The reseller's cut** is kept with what it is for (`cards.creation_markup_minor`, `card_movements.fee_markup_minor`) and paid only once the fee is final: the card made, the load or unload settled (a refused load or a card never made pays nothing, so nothing is ever taken back). One `card_fee_cut` entry (`card_fee_cut:<create|fund|unload>:<id>`) moves it out of `card_revenue` into the reseller's `reseller_earnings_held` in their currency at BitoCard's rate (rounded down; US dollars when there is no rate), with an earnings lot `card_fee:<kind>:<id>` released after the payout hold.
  - **Seen by the reseller:** SHQ Orders > **Virtual cards** (`/virtual-cards`, `/virtual-cards/<id>`; `GET /v1/hosted-cards?status&q`, `GET /v1/hosted-cards/:id`, sessions only, owners, admins, finance and support; `PUT /v1/hosted-cards/markup { markup_bps }`, owners and admins, audited `reseller.card_markup_set`, `markup_above_cap`; left out of the OpenAPI document): whether cards are offered and on which stores, their markup with BitoCard's fees and their customers', what they earned (held and released), the open cards, cardholders and money on cards, and each customer's card (status, last four digits, balance, what it earned, its loads, unloads and payments, and its disputes in BitoCard's terms). Never card numbers, expiry dates, the issuer or BitoCard's costs. Their P&L counts it (`card_fees`, "Markup on virtual card fees").
  - **Seen by BitoCard:** admin Orders > Virtual cards' earnings show resellers' markup paid out of the fees (`resellers_markup`, already taken off fees earned).
  - **Tests:** `apps/api/test/virtual-cards.test.mjs` (cards on resellers' stores), `apps/shq/test/virtual-cards.test.tsx`, `apps/admin/test/cards.test.tsx`.
  - **Still owed:** the reseller terms' card section before `reseller_virtual_cards` goes on for anyone; live waits for phase 6b and G2 (the issuer's written permission to issue to resellers' customers).
- **Phase 7b built** (16 December 2026): resellers' business cards (`BusinessCardsService` and `BusinessCardsController` in `src/cards/business-cards.ts`; no migration: cardholders with `owner_kind: reseller`).
  - **Who:** a reseller where `reseller_business_cards` is on for both their market and them; live also needs a business account whose KYB passed (`kyb_verified_at`), active and verified. The sandbox needs no checks.
  - **The cardholder** is the business: `POST /v1/cards/cardholder { consent: true }` passes its verified name (registered, else legal, else trading), registration number, owner's email, business phone and address to the issuer (`CardIssuer.enrolBusiness`; the sandbox refuses a name starting `reject`, keeps one starting `pending` waiting). One per reseller and mode.
  - **Money:** the creation fee and loads come from the reseller's **withdrawable earnings** only (`reseller_earnings`, never topped-up funds), in their country's currency or US dollars at BitoCard's rate; unloads go back to earnings, and a closed card's balance to US dollar earnings. BitoCard's fees, no markup. `CardOwner` in `card-money.ts` is a customer or a reseller (`walletRef`).
  - **API** (`/v1/cards`, tag Cards, scopes `cards:read` and `cards:write`; writes owners, admins and finance, reads also developers and support): `GET program` (offered or why not, fees and limits, never the issuer: `presentPublicProgram`, now also what store customers see), `GET|POST cardholder`, `POST /v1/cards { label?, currency?, preview?, expected_amount? }`, `GET /v1/cards(/:id)`, `POST :id/fund|unload { amount, currency?, preview?, expected_amount? }`, `POST :id/freeze|unfreeze|terminate`, `GET :id/transactions`, sandbox `POST :id/simulate`. Never the card number, CVV or expiry.
  - **Details only in SHQ:** `POST /v1/cards/:id/reveal` is session only (owners, admins, finance), recorded (`viewer_kind: reseller_member`) and the team told (`card.revealed`).
  - **Webhook events** (documented in the OpenAPI `webhooks`, recorded through `CardsService.onChanged`, `onHolderChanged`, `CardMoneyService.onMovement` and `onApplied`, business cards only): `cardholder.updated`, `card.created`, `card.updated`, `card.terminated`, `card.funded`, `card.unloaded`, `card_transaction.created`. Inbox notices `card.declined`, `card.load_failed`, `card.frozen`, `card.revealed`.
  - **SHQ:** Wallet > **Cards** (`/wallet/cards`: why closed, setting the business up, BitoCard's fees, making a card with the fee first, the cards; `/wallet/cards/<id>`: balance, load and move to earnings with the quote first, freeze, close, Show details (hidden after a minute), activity, sandbox payments). Hooks in `@bitocard/api-client/reseller` (`business-cards.ts`).
  - **Docs:** the guide `apps/docs/content/cards.md` (Business cards), the Cards reference section, the changelog and the agent skill.
  - **Tests:** `apps/api/test/virtual-cards.test.mjs` (resellers' business cards), `apps/shq/test/business-cards.test.tsx`.
  - **Not built:** disputes of business card payments (BitoCard support handles them), admin screens beyond the existing card pages.
- **Phase 6b, sandbox first** (16 December 2026, the owner's request): Bitnob as a card issuer (`BitnobCardIssuer` in `src/cards/issuers/bitnob.issuer.ts`, over `BitnobClient`), built from Bitnob's API reference.
  - **Where it runs:** while Bitnob is set up with its **Sandbox switch on**, BitoCard's test mode makes people's cards at Bitnob's sandbox (issuer code `bitnob_sandbox`; `CardIssuers.forNew`), with the test defaults as its programme and no float floor. Business cards stay on BitoCard's own sandbox. **Live stays closed** (`issuer_adapter_not_built`) until the sandbox has been tried end to end and the phase 0 contract is signed. Cards keep their issuer, so `bitnob_sandbox` cards are read only while the credentials are the sandbox's and `bitnob` ones only while they are live. Notifications are stored under the code of the credentials in use.
  - **Holders:** card KYC (`POST /api/cards/kyc`, programme `BITNOB_CARD_PROGRAM`): BVN or NIN only (other IDs make Bitnob send the person to its own upload page), the country as alpha-3, the phone split into dial code and number, and Bitnob's required profile: occupation, employment status, what the card is for, yearly income and expected monthly spending (`occupation`, `employment_status`, `account_purpose`, `annual_income`, `expected_monthly_volume` on `POST /v1/store/cards/cardholder`, passed straight through, never kept; the issuer refuses without them). Read back with `GET /api/cards/kyc/{id}`, and at once on `virtualcard.user.kyc.*` (the customer ID is carried as the notice's card ID).
  - **Cards:** `POST /api/cards` (virtual, USD, our reference; `pending` until `virtualcard.created.completed`; a reused reference is Bitnob's 409, unclear, found again with `GET /api/cards?reference=`). Status `pending_termination` is BitoCard's `terminating` (new on `IssuerCardStatus`); `blocked` reads as frozen. Blocked merchant categories and the decline limit are Bitnob's own settings (its dashboard); BitoCard still freezes a card paid at a blocked category.
  - **Money:** `POST /api/cards/{id}/balance { type: fund|withdraw, amount (micro-dollars), reference }`, read back from `GET /api/cards/{id}/transactions?reference=`; Bitnob's fee from `fee_amount`. Spending is read from the card's transactions (authorisation, settlement, contactless, cross-border settled, reversal, refund settled, card fees, declines; loads, unloads and closing are movements). Bitnob does not link a settlement to its authorisation, so each is paired with the oldest held authorisation at the same merchant, the same amount first (`linkParents` in the adapter, then `CardMoneyService.unlinkedParent` against the ledger).
  - **Details:** only Bitnob's short-lived `secure_view_url` (`GET /api/cards/{id}/secure`). A full number Bitnob returns is dropped and never shown, kept or logged, except Bitnob's sandbox test numbers in test mode. Live therefore needs `prepaid_platinum` or `prepaid_premium` with the **card details key** registered: `CardIssuerKeyService` (`src/cards/card-issuer-key.ts`) makes an RSA-3072 key pair, sends only the public half to Bitnob (`POST /api/cards/encryption-key`) and throws the private half away at once, never storing, logging or returning it, so Bitnob sends card numbers only encrypted to a key nobody holds. `GET /v1/admin/cards/issuer-key` (finance, operations, support: the environment, programme, registered when and the key's fingerprint, `ready_for_live`, what is missing) and `POST …/issuer-key { reason }` (super admins after step-up; again replaces it), audited `card.issuer_key_registered` with the fingerprint (the status is read from there, per environment). Admin Orders > Virtual cards' **Card details key** card (`CardIssuerKeyCard`); Bitnob's Test connection says when live lacks the programme or key. Tests: `apps/api/test/bitnob-cards.test.mjs`, `apps/admin/test/cards.test.tsx`.
  - **Not offered through Bitnob:** business cards (its corporate KYB with admin, owners and tax ID, on a collateral pool, does not fit loads from earnings; a decision for the owner) and disputes (no dispute API: filing is refused clearly and finance files them with Bitnob).
  - **Still owed for the apps:** the profile questions on bitocard.com's and the app's card holder forms, before Bitnob's sandbox can be tried from them (the API takes them now).
  - **Tests:** `apps/api/test/bitnob-cards.test.mjs` (a fake of Bitnob's API with state).
- **Next:** try the flow in Bitnob's sandbox (holder, card, load, spend with Bitnob's simulated notifications, unload, close), confirm what the docs leave open (an empty first load, the settlement pairing, the KYC fee, reveal on the chosen programme), then live after the phase 0 contract.

## Contents

1. [What we are building](#1-what-we-are-building)
2. [Principles](#2-principles)
3. [Provider choice and phase 0 gates](#3-provider-choice-and-phase-0-gates)
4. [Architecture](#4-architecture)
5. [Data model](#5-data-model)
6. [Ledger and money flows](#6-ledger-and-money-flows)
7. [Card lifecycle](#7-card-lifecycle)
8. [Cardholder identity (KYC)](#8-cardholder-identity-kyc)
9. [Showing card details (PCI)](#9-showing-card-details-pci)
10. [Webhooks and reconciliation](#10-webhooks-and-reconciliation)
11. [Pricing and fees](#11-pricing-and-fees)
12. [Limits, declines and risk](#12-limits-declines-and-risk)
13. [Disputes and chargebacks](#13-disputes-and-chargebacks)
14. [Channels: customers, resellers, reseller customers](#14-channels)
15. [Screens](#15-screens)
16. [Admin and operations](#16-admin-and-operations)
17. [Switches, settings and integrations](#17-switches-settings-and-integrations)
18. [Security](#18-security)
19. [Testing](#19-testing)
20. [Legal and compliance](#20-legal-and-compliance)
21. [Phases and build order](#21-phases-and-build-order)
22. [Open questions for the owner](#22-open-questions-for-the-owner)

---

## 1. What we are building

A **prepaid US dollar virtual card** (Visa or Mastercard, depending on the issuer) that a person can spend online anywhere the network is accepted. BitoCard is the **programme manager**: the issuer (a licensed partner, chosen in phase 0) holds the card scheme relationship, the BIN and the card data. BitoCard enrols cardholders, funds cards from BitoCard wallets, shows balances and transactions, sets controls, and handles support.

| Who | How they get a card | Funded from |
|---|---|---|
| bitocard.com customers | bitocard.com account app and BitoCard's mobile app | Their BitoCard wallets (any currency, converted to USD) |
| Customers of a reseller's hosted store | The store's account app, under the store's brand | Their wallet at that store |
| Customers on a reseller's own system | The reseller API (`/v1/cards`), by the reseller's customer reference | The reseller's wallet |
| Resellers themselves (business spend) | Later phase, only if the issuer offers a corporate programme | The reseller's wallet |

**What a card can do:** create (after the check), fund, spend online, show its number in a secure view, freeze and unfreeze, set limits, see transactions, unload money back to the wallet, terminate (the remaining balance returns to the wallet). No physical cards, no ATM. No crypto anywhere in the flow.

**Not a catalogue product.** A card is a stateful account with a balance, not a one-time delivery, so it does not go through quote, order and supplier fulfilment. It gets its own module, adapter interface and ledger accounts, beside payments and payouts. The card creation fee and funding fees are still priced through BitoCard's rules (see [section 11](#11-pricing-and-fees)).

## 2. Principles

These carry over from how BitoCard already handles money (AGENTS.md: Wallet, records, and operations; Unclear is not failed).

1. **The ledger is the truth.** Every movement is one balanced `JournalEntry` with a unique reference. Card balances are mirrored in BitoCard's ledger and reconciled against the issuer every day.
2. **Lock, call, settle.** Money leaves a wallet into a pending account *before* the issuer is called, and settles or returns only on the issuer's definite answer.
3. **Unclear is not failed.** If an issuer call times out or answers unclearly, the operation stays pending. It is read back by our reference and never sent twice. Only a definite failure returns money.
4. **Never trust a webhook body.** A webhook only names the card or transaction. We read the record back from the issuer, apply it once (claimed on status), and store the raw body sealed.
5. **No card data at rest.** We never store, log or relay a full card number, CVV or expiry. Card details are shown only through the issuer's secure reveal. We keep only the last 4 digits, the brand and the expiry month and year.
6. **Idempotent everywhere.** Our reference goes on every issuer call (`bc_vc_…`, `bc_vcf_…`, `bc_vcu_…`), every POST takes an `Idempotency-Key`, and every webhook is stored once per body hash.
7. **Issuer identity is internal.** Customers and resellers see "BitoCard card" or the store's brand, never the issuer's name, BIN sponsor or costs. The one exception is wording the issuer's licence requires on the card and in the cardholder terms.
8. **Off by default, per market.** The cards switch is global, country or reseller, off by default. Test mode uses a sandbox issuer that never touches real money.

## 3. Provider choice and phase 0 gates

Shortlist from the research: **Bitnob first, then Maplerad, then Kora.** Anchor's Cards 2.0 and Sudo are fallbacks. Union54 and Bridgecard are excluded.

The adapter interface ([section 4](#4-architecture)) is written so a second issuer can be added and cards routed by market, as payment gateways are today. A card stays with the issuer that made it for its whole life.

**Gates that block live code** (written answers, kept in the supplier funding profile):

| # | Gate | Why |
|---|---|---|
| G1 | Cardholder countries: NG, GH, KE, ZA and others, in writing | No issuer publishes this, and it decides which markets we can open |
| G2 | Resale permission: BitoCard may issue to resellers' customers under the resellers' brands, including through our API | Without it, phase 7 is customers-only |
| G3 | Card-data reveal method: token, iframe or SDK, so no PAN passes through our servers | Keeps BitoCard out of full PCI DSS scope ([section 9](#9-showing-card-details-pci)) |
| G4 | Fees, limits, decline and termination rules, monthly minimums | Pricing, warnings and the decline policy |
| G5 | Funding model: a company USD balance we prefund, minimum float, settlement and FX | Ledger design and treasury |
| G6 | Webhook list, signatures, retries, status lookups by our reference | Section 10 |
| G7 | Contracting entity: De-Golojan Technologies Ltd or Golojan Technologies LLC; KYB | Legal |
| G8 | Data residency (CBN payments data localisation from 1 January 2027) | Legal |
| G9 | No crypto in our account setup (Bitnob markets crypto-funded cards) | BitoCard does not touch crypto |
| G10 | Dispute (chargeback) process for cardholders and its fees | Section 13 |

Legal's questions are in [section 20](#20-legal-and-compliance).

## 4. Architecture

```
apps/api/src/cards/
  issuers/
    issuer.ts            CardIssuer interface + types (IssuerCard, IssuerTransaction, IssuerError{definite})
    sandbox.issuer.ts    SandboxCardIssuer: in-memory/DB simulation, test card numbers, simulate endpoints
    bitnob.issuer.ts     first real adapter (after G1–G6)
    card-issuers.ts      CardIssuers: picks the issuer per market and mode; derive() from IntegrationsService
  cardholders.service.ts enrolment with the issuer, KYC status, one cardholder per person per issuer and mode
  cards.service.ts       create, freeze, unfreeze, limits, terminate, reveal tokens
  card-funding.service.ts fund and unload: quote, lock, issuer call, settle or return (FX through FxService)
  card-transactions.service.ts authorisations, settlements, reversals, refunds, declines, fees → ledger
  card-webhooks.ts       POST /v1/webhooks/cards/<issuer>: verify, store sealed, reply, process after (waitUntil)
  card-reconciliation.ts daily: issuer balances vs ledger, per card and float
  card-pricing.ts        BitoCard's and resellers' card fees (rules per market; reseller markup capped)
  card-risk.ts           velocity, limits, decline guard, Helen signals
  controllers/
    store-cards.controller.ts     /v1/store/cards        (customer sessions: bitocard.com, app, hosted stores)
    reseller-cards.controller.ts  /v1/cards              (API keys cards:read/cards:write, SHQ sessions)
    admin-cards.controller.ts     /v1/admin/cards        (finance, operations, support)
    card-access.controller.ts     /v1/store/card-access  (hosted reveal pages for API cards)
```

**The `CardIssuer` interface** (BitoCard-owned; adapters map everything to it):

```ts
interface CardIssuer {
  code: string;
  enrol(input: CardholderInput, ref: string): Promise<IssuerCardholder>;      // KYC submission
  cardholder(issuerId: string): Promise<IssuerCardholder>;                    // status read-back
  createCard(input: { cardholderId; brand; currency: 'USD'; ref; amount? }): Promise<IssuerCard>;
  card(issuerCardId: string): Promise<IssuerCard>;                            // status, balance, last4, expiry
  findCardByRef(ref: string): Promise<IssuerCard | null>;                     // unclear-create recovery
  fund(cardId, amountMinor, ref): Promise<IssuerMovement>;
  unload(cardId, amountMinor, ref): Promise<IssuerMovement>;
  movement(ref: string): Promise<IssuerMovement | null>;                      // unclear fund/unload recovery
  freeze(cardId) / unfreeze(cardId) / terminate(cardId): Promise<IssuerCard>;
  setLimits?(cardId, limits): Promise<void>;
  revealToken(cardId, viewer): Promise<{ kind: 'token'|'iframe_url'|'sdk'; value; expiresAt }>;
  transactions(cardId, since): Promise<IssuerTransaction[]>;                  // sweep for missed webhooks
  balance(): Promise<{ available; currency }>;                                // our float at the issuer
  verifyWebhook(rawBody, headers): boolean;
  parseWebhook(rawBody): { kind; cardId?; transactionId?; cardholderId?; ref? }; // names only, re-read after
}
```

Errors are an `IssuerError` with `definite` set only when the issuer clearly refused, matching `ProviderError`.

**How it fits what we already have:**

- Integration settings: Settings > Integrations > **Virtual cards (<issuer>)**, with key, webhook secret, `<CODE>_SANDBOX` and the address override, all read through `IntegrationsService.derive`. A sandbox issuer gets no live credentials, as for suppliers.
- Identity: BitoCard Verify or Didit first (our own passed check), then the issuer's enrolment ([section 8](#8-cardholder-identity-kyc)).
- Wallets: `CustomerWalletsService` and `WalletService.hold` for resellers; `FxService.convert` and `covering` for currency.
- Transaction PIN: `TransactionPinGuard` on funding, creation and reveal.
- Notifications: `InboxService` types `customer.card.*`, `card.*` and `admin.card.*`, with push.
- Events: `card.*` webhook events for resellers, recorded in the same transaction as the change.
- Helen: an index source `cards` with last 4 digits only, never PANs, plus watch signals.

## 5. Data model

Migration `2027xxxx_virtual_cards`.

| Table | Purpose | Key columns |
|---|---|---|
| `card_programs` | One row per issuer, market and mode: what is offered and at what price | `issuer`, `country`, `mode`, `brand`, `enabled`, `max_cards_per_holder`, limits, fee settings (minor units, USD), `decline_limit` |
| `cardholders` | A person enrolled with an issuer | `owner_kind` (`customer` \| `reseller_customer` \| `reseller`), `customer_id?`, `reseller_id`, `customer_reference?` (API), `issuer`, `issuer_cardholder_id`, `mode`, `status` (`pending`, `approved`, `rejected`, `suspended`), `kyc_reason`, `identity_verification_id`, `ref` (`bc_vch_…`). Unique (issuer, mode, owner) |
| `cards` | One virtual card | `cardholder_id`, `store_id?`, `reseller_id` (seller), `issuer_card_id`, `ref` (`bc_vc_…`, unique), `status` (`creating`, `active`, `frozen`, `terminating`, `terminated`, `failed`), `brand`, `last4`, `exp_month`, `exp_year`, `label` (nickname), `nickname_on_card?`, `balance_minor` (mirror; the ledger account is the truth), `limits` JSON, `frozen_by` (`holder` \| `admin` \| `risk`), `decline_count`, `terminated_reason`, `archived_at` (hidden by the holder, zero balance only), timestamps |
| `card_movements` | Funding and unloading | `card_id`, `kind` (`fund` \| `unload` \| `termination_refund`), `ref` (`bc_vcf_…` / `bc_vcu_…`, unique), `amount_minor` (USD), `source_currency`, `source_amount_minor`, `rate`, `fee_minor`, `status` (`pending`, `succeeded`, `failed`, `unclear`), `issuer_movement_id`, `attempts`, `last_error` |
| `card_transactions` | Spending on the card | `card_id`, `issuer_txn_id` (unique), `kind` (`authorisation`, `settlement`, `reversal`, `refund`, `decline`, `fee`), `status` (`pending`, `settled`, `reversed`, `declined`), `amount_minor` (USD), `merchant_amount_minor`, `merchant_currency`, `merchant_name`, `merchant_country`, `mcc`, `decline_reason`, `authorised_at`, `settled_at`, `parent_id` (settlement → authorisation) |
| `card_webhooks` | Raw issuer notifications, sealed | `issuer`, `body_hash` (unique), `body_sealed`, `status`, `attempts`, `next_at`, `error` (like `supplier_webhooks`) |
| `card_reconciliations` | Daily result | `issuer`, `mode`, `date`, issuer float, ledger float, cards checked, mismatches JSON, `status` |
| `card_reveals` | Every reveal (audit, rate limit) | `card_id`, `viewer_kind`, `viewer_id`, `channel`, `ip_hash`, `at` |
| `card_access` | Hosted card pages for API cards | `card_id`, token hash, sealed token, codes and passes (like `order_access`) |

PAN, CVV and full expiry date never get a column.

## 6. Ledger and money flows

**New `AccountKind`s:**

| Kind | Nature | Meaning |
|---|---|---|
| `card_float` | Asset, per issuer and mode, USD | BitoCard's money at the issuer: prefunded company balance plus money on cards |
| `card_balance` | Liability, per card, USD, never below zero | What the cardholder can spend on this card (mirror of the issuer's balance) |
| `card_authorised` | Liability, per card | Money held by pending authorisations |
| `card_funding_pending` | Liability, per card | Funding in flight (locked from the wallet, issuer not yet confirmed) |
| `card_revenue` | Revenue | BitoCard's card fees (creation, funding, maintenance, FX spread) |
| `card_costs` | Expense | The issuer's fees to BitoCard (creation, funding, cross-border, declines, monthly) |

Reseller cuts use the existing `reseller_earnings_held` with an earnings lot. The FX leg goes through the existing `currency_exchange` accounts.

**Entries** (`Dr` debits the first account; every reference is unique, so each entry posts once):

| Event | Entry | Reference |
|---|---|---|
| Treasury tops up our issuer float (finance, step-up, like supplier funding) | Dr `card_float` / Cr `provider_balance` (manual) | `card_float:<id>` |
| Customer funds a card: lock (wallet in NGN) | Dr `customer_wallet` NGN / Cr `currency_exchange` NGN; Dr `currency_exchange` USD / Cr `card_funding_pending` USD + `card_revenue` (fee) | `card_fund:<id>:lock` |
| Issuer confirms funding | Dr `card_funding_pending` / Cr `card_balance` | `card_fund:<id>` |
| Issuer refuses funding (definite) | Reverse the lock back to the wallet, fee included | `card_fund:<id>:returned` |
| Issuer's own funding fee to us | Dr `card_costs` / Cr `card_float` | `card_cost:<issuer movement>` |
| Authorisation | Dr `card_balance` / Cr `card_authorised` | `card_auth:<txn>` |
| Settlement (may differ from the authorisation) | Dr `card_authorised` (authorised amount) / Cr `card_float` (settled amount); any difference back to or from `card_balance` | `card_settle:<txn>` |
| Reversal or expired authorisation | Dr `card_authorised` / Cr `card_balance` | `card_reverse:<txn>` |
| Merchant refund | Dr `card_float` / Cr `card_balance` | `card_refund:<txn>` |
| Decline or cross-border fee passed to the holder | Dr `card_balance` / Cr `card_revenue` (and the issuer's charge Dr `card_costs` / Cr `card_float`) | `card_fee:<txn>` |
| Unload, or termination refund to the wallet | Dr `card_balance` / Cr `currency_exchange` USD; Dr `currency_exchange` local / Cr `customer_wallet` (at the receive rate) | `card_unload:<id>` |
| Reseller customer on the API: funded from the reseller's wallet | `WalletService.hold` on the reseller's wallet (USD, then country with `coverFromUsd`), captured into `card_funding_pending` | `card_fund:<id>:lock` |
| Reseller's cut of a fee | Dr `card_revenue` / Cr `reseller_earnings_held` + earnings lot `card_fee:<id>` | `card_fee_cut:<id>` |

**What can be spent.** Card spending moves money out of BitoCard, so **cards are funded only from withdrawable money** (the owner's decision, 16 December 2026) (`CustomerWalletPayoutsService.withdrawable`, the rule Tremendous withdrawals already use), with the market's payout hold applying. The same applies to unloads: money unloaded back from a card returns as withdrawable.

**The FX rate** is BitoCard's `pay` rate with the currency's margin (`FxService.covering`), quoted first, locked for 2 minutes, and refused if it moved (`rate_changed`), as for wallet conversions.

## 7. Card lifecycle

```
   [no cardholder] --enrol--> cardholder:pending --issuer KYC--> approved | rejected
   approved --create(ref, fee locked)--> card:creating --webhook/read-back--> active | failed (fee returned)
   active <--freeze/unfreeze--> frozen
   active|frozen --terminate--> terminating --unload balance--> terminated (balance to wallet)
   issuer terminates (declines, fraud) --> terminated (balance to wallet, holder told)
   terminated & zero balance --archive--> hidden from lists (kept in records)
```

- **Create.** Check the switch, the market programme, the identity check, the max cards per holder (issuer limit, for example 3) and the PIN. Then quote the creation fee, plus an optional first load (issuer minimum, for example $2). Lock the money, write the card as `creating` with our `ref`, and call `createCard`. A definite refusal returns everything. An unclear answer stays `creating` and is read back by `findCardByRef` from the job; it is never created twice. The card shows as active only after the issuer confirms (webhook or read-back).
- **Freeze and unfreeze** by the holder: instant in the UI, confirmed by the issuer. A card frozen by an admin or risk cannot be unfrozen by the holder.
- **Limits** (where the issuer supports them): per transaction, daily and monthly, and blocked merchant categories. BitoCard's market caps always apply, and the holder can only go lower.
- **Terminate** by the holder, an admin, or automatically: issuer termination, a fraud block, card expiry, or account deletion. The balance is unloaded to the wallet and authorisations still pending are waited out (up to the issuer's hold window) before the last unload.
- **Expiry.** No auto-reissue in v1. 30 and 7 days before expiry the holder is told, with an option to get a new card and move the balance.
- **Account deletion** (`AccountDeletionService.check`): blocked while a card holds money or has pending authorisations. Otherwise every card is terminated first.

## 8. Cardholder identity (KYC)

Two layers, both needed for a live card:

1. **BitoCard's own check** (BitoCard Verify in Africa, Didit elsewhere): the customer's identity check passed live, email and phone confirmed. This already exists and gates payouts today.
2. **The issuer's enrolment:** the data the issuer requires is sent from what we already hold or ask for once. That means name as verified, date of birth (`customers.birth_date` if set), address, ID type and number, BVN or NIN in Nigeria, and, where the issuer needs them, the ID images and selfie taken from the Verify case through `KycStorage`. They are passed straight to the issuer and never stored again. We keep only the issuer's cardholder ID, the status and the reason.

- Consent is recorded per enrolment (sharing identity data with the card partner), with the privacy notice updated.
- The name on the card must match the verified name, or a permitted short form; the holder cannot type one.
- A rejection shows the issuer's reason in plain words and whether they can try again.
- **Resellers' API customers:** the reseller must send the KYC data (`POST /v1/cards/cardholders`) and confirm they verified the person. BitoCard still runs its own sanctions and duplicate checks: the ID fingerprint and the BVN HMAC, so one person holds cards in one place only. See [question 5](#22-open-questions-for-the-owner).
- **Sanctions and PEP:** screen at enrolment if the issuer does not; ask the issuer (G-list).

## 9. Showing card details (PCI)

**Target: BitoCard never sees a full card number.** The issuer's secure reveal (G3) is used in every channel:

- **App:** the eye icon on the card opens the phone's lock (`authoriseTransaction`, else the PIN sheet). The API then asks `revealToken`, and the app gets the details from the issuer directly (its SDK or a tokenised call) and shows them in a view with screen capture blocked (`codes.tsx`'s pattern). The view hides after 60 seconds, has a copy button per field, and clears the clipboard after 60 seconds.
- **bitocard.com and hosted stores:** the issuer's iframe, or a token the browser exchanges with the issuer, after the transaction PIN. Our server only mints the token.
- **API cards (resellers' own systems):** resellers never receive card data. Each card has a **hosted card page** on the reseller's store or a neutral BitoCard page (`/k/<token>`), built like order access pages: the customer proves it is theirs with an emailed or texted code, then reveals. `access.url` is on `GET /v1/cards/:id` only.
- Every reveal is recorded (`card_reveals`), limited (for example 10 a day per card), and the holder is told by push and email ("Your card details were shown").
- **If the chosen issuer can only return the PAN to our server:** it passes through memory to the client and is never logged or stored, and BitoCard then needs PCI DSS SAQ D or an attestation. This is a reason to prefer an issuer with token reveal. Decide at G3.

## 10. Webhooks and reconciliation

- `POST /v1/webhooks/cards/<issuer>`: verify the signature, store sealed (unique body hash), reply within the issuer's time, process after the reply. Each event is re-read from the issuer (card, transaction, cardholder or movement) and applied once, claimed on status or a unique `issuer_txn_id`.
- **Events handled:** cardholder approved or rejected; card created, failed, frozen, unfrozen, terminated; funding and unload succeeded or failed; authorisation; settlement; reversal; refund; decline (with reason); fee; balance-low; 3DS/OTP (forwarded to the holder by push and SMS, never stored).
- **Missed webhooks:** the `cards` job (every 5 minutes) reads back cards `creating`, movements `pending` or `unclear`, and each active card's transactions since its last sweep (paged and rate-limited).
- **Daily reconciliation** (`card-reconciliation`, 03:30 UTC) checks three things:
  - each card's balance at the issuer (what can be spent, held payments excluded) equals `card_balance`;
  - the issuer's float equals `card_float` minus the sum of card balances, or the equivalent the issuer reports (decided at G5);
  - every settled movement has its entry.
  Mismatches go to `card_reconciliations` and finance and operations are told (`admin.card.reconciliation_mismatch`). No automatic correction: finance fixes it with an audited adjustment.
- **Float alert:** below a set floor (`CARD_FLOAT_MIN_USD`), funding and new cards are paused (`card_service_busy`) and finance is told.

## 11. Pricing and fees

What the holder pays (set per market programme by finance, audited, step-up):

| Fee | Example starting point | Notes |
|---|---|---|
| Card creation | $3 | Issuer cost about $1 to $2 |
| Funding | 1.5% (min $1) | Issuer cost $1 or 1% |
| FX | BitoCard's disclosed currency margin | Existing `FxService` margin |
| Monthly maintenance | $0 to $0.50 | Only if the issuer charges one; shown before creating |
| Cross-border spend | Passed through at cost | The issuer applies it at authorisation |
| Decline fee | Passed through at cost | Warned in the app; the reason to keep a balance |
| Unload / termination | Free, or $0.50 | |

- **Never below cost:** a fee rule that would sell below the issuer's fee is refused, as pricing rules are.
- **Resellers** get BitoCard's card fees as wholesale and add their own markup per fee kind (`reseller_markups` row for category `virtual_cards`), capped by the Markup Protection Scheme. Their cut is paid into earnings after the payout hold. On the API, fees come from the reseller's wallet and the reseller charges their customer however they like.
- Every fee is shown before confirming, in the confirm sheet with the PIN, and on the card's transactions.
- The `virtual_cards` value comes back to `ProductCategory` only as a pricing, fees and switch key (no catalogue products), so the existing rules machinery can be reused.

## 12. Limits, declines and risk

- **Market caps:** max cards per holder, the most on one card, funding per day and month, and the minimum load. Lower caps apply for new holders (first 30 days or until 3 successful loads).
- **Velocity:** at most one funding per card per 2 minutes (issuer rule), and at most 5 fundings per holder per day.
- **The decline guard:** issuers terminate cards after N declines (Bitnob: 3 by default) and charge per decline. BitoCard sets the issuer's decline limit to the most allowed and tells the holder after each decline, saying why: insufficient balance, merchant blocked, or limit. Below a balance floor it warns before known recurring merchants charge, and after 2 declines in 24 hours it suggests freezing the card. A terminated card's balance comes back automatically.
- **Blocked merchant categories:** gambling, crypto exchanges and money transfer, by default and per issuer rules. The holder cannot unblock them.
- **Helen's watch:** new signals
  - fund then unload within an hour, repeatedly (laundering);
  - many cards terminated for declines;
  - many holders funding from one number or account;
  - cards on accounts already flagged.
  A fraud block freezes every card, terminates them, and the fraud reserve sweep moves the card balances (after unload) into `fraud_reserve`, as for wallets.
- **Suspended accounts and stores:** cards are frozen. Unsuspending does not unfreeze them automatically; an admin decides.

## 13. Disputes and chargebacks

- The holder reports a transaction from its row ("I don't recognise this", "Not received", "Charged twice"). A dispute opens: kind `card_transaction` in the existing disputes module. A store's customer's dispute goes to the store first, as today; bitocard.com's go to BitoCard.
- BitoCard files it with the issuer's dispute API or process (G10), passes on the issuer's fee only if the holder is at fault (as the terms say), and credits the card or wallet when the issuer rules for the holder.
- An unrecognised transaction freezes the card at once and offers a replacement card with the balance moved.

## 14. Channels

**bitocard.com and the app (phase 4).** Cards are funded from the customer's wallets. The switch follows their market. US dollar wallets fund at 1:1 and local wallets convert.

**Resellers' hosted stores (phase 7a).** Cards are offered where `reseller_virtual_cards` is on for the reseller (off by default), the store is published, the reseller is verified live, and the store's wallets are BitoCard's (not while the reseller's own gateway collects). Cards carry the store's name in the app UI; the card itself is BitoCard's programme. The reseller sees their customers' cards in SHQ (status, last 4 digits, balance and fees earned, never card data) and handles first-line support.

**Who gets cards (the owner's decision, 16 December 2026, replacing the API for resellers' end customers below):**

- BitoCard's own customers (bitocard.com and the app).
- Resellers themselves: a card in the reseller business's name, for its own spending (phase 7b, below).
- Resellers' hosted stores' customers (phase 7a) only where an admin has switched `reseller_virtual_cards` on for the market **and** for that reseller on the reseller's page. A market switched on turns it on for no reseller; there is no global setting (`gate: market_and_reseller`, `SettingsService.isOn`).
- **Never** cards a reseller issues to their own end customers through the API: the API table below is withdrawn.

**Resellers' business cards (phase 7b).** A reseller whose business passed KYB (a business account with `kyb_verified_at`) gets cards in the business's name, loaded from the reseller's withdrawable earnings (never topped-up funds) and unloaded back to them, with BitoCard's fees (no markup). Gated by `reseller_business_cards` (market and reseller, both needed). Managed in SHQ Wallet > **Cards** and through the API on the reseller's own keys (`/v1/cards`, scopes `cards:read` and `cards:write`, with webhook events). Card details are shown only in SHQ, to a signed-in team member; the API never returns them.

**Reseller API for end customers (withdrawn 16 December 2026).** Kept for the record; not to be built.

| Endpoint | Scope |
|---|---|
| `POST /v1/cards/cardholders` (KYC data + `customer_reference`), `GET …/:id` | `cards:write` / `cards:read` |
| `POST /v1/cards` (`cardholder_id`, `amount?`, `expected_fee`), `GET /v1/cards`, `GET /v1/cards/:id` (with `access.url`) | |
| `POST /v1/cards/:id/fund` (`amount`, `expected_fee`), `POST …/unload`, `…/freeze`, `…/unfreeze`, `…/terminate`, `PUT …/limits` | `cards:write` |
| `GET /v1/cards/:id/transactions` | `cards:read` |
| `POST /v1/cards/:id/access/replace` | `cards:write` |
| Sandbox `POST /v1/cards/:id/simulate { kind: authorisation\|settlement\|decline\|refund, amount, merchant }` | test keys only |

- **Webhook events:** `cardholder.updated`, `card.created`, `card.updated` (status and limits), `card.funded`, `card.unloaded`, `card.transaction.created` / `card.transaction.updated`, `card.terminated`. Payloads never carry card data. Each event gets full docs (`eventDocs`, schemas, a guide `apps/docs/content/cards.md`).
- Funded from the reseller's wallet; unloads and termination refunds return to the reseller's wallet (the reseller owes their customer).
- **Resellers' own business cards (phase 8, optional):** only with an issuer corporate programme, KYB-verified business resellers, funded from earnings or funding.

## 15. Screens

**BitoCard app** (`mobile/bitocard`):

- **Home wallet slider:** the cards the person holds come after the wallets, drawn as real cards: brand, last 4 digits, the verified name, expiry and balance (`VirtualCardFace`, extending `reward-card.tsx`'s SVG face). Then the blank card with a plus, **Get a card**, which replaces today's **Cash out** blank card (the owner's decision). Cash out moves into the wallet's actions.
- **Get a card:** what it is and the fees, then the identity check if missing, then cardholder enrolment (consent; the extra fields the issuer needs), then the wallet (USD first) and the first load, then confirm (fees, "the card can only be spent, unload anytime", the phone's lock or PIN), then a **Creating your card…** screen polled until active.
- **Card page:** the face with an eye icon (reveal), balance and pending, **Add money**, **Move to wallet**, **Freeze**, **Limits**, **Terminate**, and transactions (merchant, amount in its currency and USD, status, declines with the reason; tap for details and Report a problem).
- **Account > Cards:** all cards, terminated ones under **Show archived**, archive for zero-balance terminated cards.

**bitocard.com and hosted stores:** Wallet > **Cards** (`/account/cards`, `/account/cards/<id>`), the same flows, with the reveal in the issuer iframe after the PIN.

**SHQ:** Orders > **Cards** (customers' cards, fees earned, disputes), and Developers docs for `/v1/cards`.

**Admin:** see section 16.

All screens follow the existing design system: phone width first, sheets for confirms, the `UnderlineTabs` pattern, and the card face as the visual anchor.

## 16. Admin and operations

**Orders > Cards** (`/orders/cards`; finance, operations, support read):

- **Float:** the issuer's live balance, our `card_float`, its runway, Top up float (finance, step-up), and the alert floor.
- **Figures for the period:** cards created and active, funded and spent, fees earned against issuer costs (margin), declines and decline rate, terminations by reason, disputes, a chart per day, and splits by market and channel.
- **Lists:** cardholders (KYC status) and cards (status, holder, store, last 4 digits, balance), with search by email, phone, last 4 digits, our ref or the issuer ID.
- **The card page:** the timeline, movements, transactions, ledger entries, reveals (count, never data), the audit log. Actions:
  - **Check with issuer** (re-read);
  - **Freeze / Unfreeze** (operations);
  - **Terminate and return balance** (operations, step-up);
  - **Retry unload**;
  - **Resolve unclear movement**, only after reading the issuer.
- **Reconciliation:** each day's result and its mismatches.
- **Report:** CSV per period, safe against formula injection.

Helen indexes cardholders and cards (last 4 digits, status, balances, never PANs) and answers "why was this card declined".

## 17. Switches, settings and integrations

- **Switches:** `virtual_cards` (global or country; off) for bitocard.com customers; `reseller_virtual_cards` (country and reseller, both needed; off); `reseller_business_cards` (country and reseller, both needed; off).
- **Market programme** (Settings > Markets > **Virtual cards**, finance, step-up, audited): the issuer, brand, caps, fees and decline limit.
- **Integration:** Settings > Integrations > Virtual cards (<issuer>) with credentials, webhook secret, sandbox, Test connection (reads the float), the float floor, and description and links.
- **Jobs:** `cards` (every 5 minutes: read-backs, sweeps, expiring-card notices) and `card-reconciliation` (daily), in `cron.json` and the controller table.

## 18. Security

- No PAN, CVV or expiry date in the database, logs, Helen, webhooks, emails or idempotency records. A test greps fixtures and log output for card-number patterns (Luhn-valid 13 to 19 digits).
- Reveal: PIN or device lock, rate-limited, recorded, the holder told.
- Every money POST: `Idempotency-Key`, transaction PIN, `expected_fee` or `expected_amount`.
- Issuer webhooks: signature checked, timestamp tolerance where the issuer supports one, bodies sealed with `ENCRYPTION_KEY`.
- Admin money actions behind step-up; every admin action audited.
- Rate limits on enrolment and creation (sensitive routes).
- KYC images go to the issuer straight from `KycStorage`, never through a browser.
- On session or account compromise, signing out everywhere also freezes the cards if the person asks; a password reset keeps cards active but tells the holder.

## 19. Testing

- `apps/api/test/virtual-cards.test.mjs` (PGlite and Docker): enrolment, create (definite, unclear then recovered, double-click), fund and unload with FX, authorisation, settlement differing from the authorisation, reversal, refund, decline fees, issuer termination returning the balance, freeze rules, limits, reconciliation mismatch, webhook replay and forgery, and the ledger balancing after every step.
- A fake issuer service in `test/helpers.mjs` (`fakeService`) that speaks the chosen issuer's API, plus `SandboxCardIssuer` for test mode.
- `openapi-money` checks for every `/v1/cards` response; event schema checks; `admin-step-up.test.mjs` updated; Helen coverage for the new tables.
- Admin, SHQ, storefront and app screen tests (card face, reveal sheet with capture blocked, the get-a-card flow, freeze, decline notices).
- An end-to-end run against the issuer's sandbox (like the VTpass and Prestmit sandbox test pages): **Orders > Card issuer sandbox tests** runs every flow for real and copies the references for the issuer's sign-off.

## 20. Legal and compliance

Before any live card (Legals vets; listed for them, not as advice):

- Cardholder terms and the issuer's required disclosures; terms of use and reseller terms sections (fees, declines, termination, refunds, disputes, the reseller's responsibilities for their customers and for API KYC).
- The privacy notice: the card partner as a recipient of identity data, card transaction data and its retention, and data residency (CBN 1 January 2027).
- CBN: whether BitoCard as programme manager needs any approval; the FX disclosure for NGN to USD loads; AML monitoring and suspicious-activity reporting duties shared with the issuer.
- Ghana, Kenya and South Africa rules before opening those markets.
- App store wording: "prepaid virtual card for online payments", with no crypto, no "bank account" and no guaranteed acceptance.

## 21. Phases and build order

| Phase | Scope | Gate to start | Done when |
|---|---|---|---|
| **0. Decide and contract** | Provider shortlist calls, G1–G10 written answers, KYB, legal view, owner answers (section 22) | Now | An issuer contracted with sandbox keys; legal view received |
| **1. Foundation** | Module skeleton, `CardIssuer`, `SandboxCardIssuer`, schema and migration, ledger kinds, switches, integration settings, jobs, webhook intake | Now (sandbox only) | Tests pass on PGlite and Docker with the sandbox issuer |
| **2. Cardholders and cards** | Enrolment, create, freeze, terminate, reveal tokens (sandbox), card lifecycle | Phase 1 | Lifecycle tested end to end in the sandbox |
| **3. Money** | Fund and unload with FX, transactions to the ledger, fees, reconciliation, float | Phase 2 | Ledger balances after every scenario; reconciliation green |
| **4. Customer screens** | App (Home cards, get a card, card page, reveal) and bitocard.com | Phase 3 | Screen tests; usable in the sandbox |
| **5. Admin** | Orders > Cards, float top-up, reconciliation, actions, report, Helen source | Phase 3 | Admin tests |
| **6. Risk and disputes** | Limits, velocity, decline guard, Helen signals, fraud reserve, disputes | Phase 3 | Tests |
| **6b. Real issuer** | Bitnob (or the chosen) adapter against its sandbox; the sandbox test page; sign-off | Phase 0 contract | Issuer sign-off |
| **7a. Hosted stores** | Store customers' cards, SHQ Cards, reseller markup and earnings | 6b, G2 | Tests; reseller terms ready |
| **7b. Reseller API** | `/v1/cards`, events, docs guide, hosted card pages, agent skill refresh | 7a | OpenAPI docs and checks; webhook docs |
| **8. Go live** | Legal documents published, pilot market (Nigeria) on for bitocard.com customers, then resellers | Legal sign-off | First live cards; daily reconciliation clean for 2 weeks before opening more |
| **9. Later** | Resellers' business cards, more markets, a second issuer, card replacement, Apple and Google Pay provisioning if the issuer offers it | | |

A new app build is needed for phase 4 (no EAS build without the owner's go).

## 22. Open questions for the owner

1. ~~**Issuer**~~: answered, Bitnob first.
2. ~~**Contracting entity**~~: answered, De-Golojan Technologies Ltd.
3. **First market:** Nigeria only, then others as the issuer confirms countries?
4. ~~**Funding source**~~: answered, withdrawable money only.
5. **Reseller API KYC:** let resellers enrol their own customers by sending KYC data (they vouch, we screen), or require every API cardholder to pass BitoCard Verify through a hosted link?
6. ~~**Home slider**~~: answered, cards replace the Cash out blank card.
7. **Resellers' own business cards:** in scope (phase 9), or not at all?
8. **Fees:** the starting points in section 11, or your own?
