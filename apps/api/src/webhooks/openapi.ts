import { eventApiVersion, type EventType, eventTypes, eventTypesFor } from './events.js';
import { signatureHeader, signatureTestVector, signatureToleranceSeconds, signatureValue } from './signing.js';
import type { Product } from '../products/product.js';

/**
 * The `webhooks` section of the OpenAPI document: one entry per event type, with its payload schema, a full example
 * and when it fires. The docs app generates the event reference from it; a test checks it against real payloads.
 */
type Schema = Record<string, unknown>;

const str = (description: string, extra: Schema = {}): Schema => ({ type: 'string', description, ...extra });
const nullableStr = (description: string, extra: Schema = {}): Schema => ({ type: ['string', 'null'], description, ...extra });
const int = (description: string): Schema => ({ type: 'integer', description });
const time = (description: string): Schema => str(description, { format: 'date-time' });
const nullableTime = (description: string): Schema => nullableStr(description, { format: 'date-time' });
const mode: Schema = str('`test` (sandbox) or `live`.', { enum: ['test', 'live'] });
const money = (what: string) => int(`${what}, in minor units of \`currency\` (for example kobo).`);

const objectSchema = (name: string, properties: Record<string, Schema>): Schema => ({ type: 'object', title: name, required: Object.keys(properties), properties });

export const eventObjectSchemas: Record<string, Schema> = {
  Order: {
    ...objectSchema('Order', {
    object: str('Always `order`.', { const: 'order' }),
    id: str('Order ID.', { format: 'uuid' }),
    mode,
    status: str('`processing` until the supplier confirms; then `completed` or `failed`. A completed order can later be `refunded`.', { enum: ['processing', 'completed', 'failed', 'refunded'] }),
    quote_id: str('The quote the order used.', { format: 'uuid' }),
    product: {
      type: 'object',
      required: ['id', 'name', 'category'],
      additionalProperties: false,
      properties: { id: str('Product ID.', { format: 'uuid' }), name: str('Product name.'), category: str('Product category, for example `gift_cards`, `airtime`, `pay_tv`.') },
    },
    face_value: int('Face value of one item, in minor units of `face_currency`.'),
    face_currency: str('ISO 4217 currency of the face value.'),
    quantity: int('Number of items.'),
    currency: str('ISO 4217 currency of the amounts below (your wallet currency).'),
    wholesale: money('Your wholesale cost'),
    tax: money('Tax BitoCard collects as seller of record'),
    charged: money('Taken from your wallet: wholesale plus tax'),
    price: money('Price your customer pays'),
    reseller_profit: money('Your profit'),
    recipient: { type: ['object', 'null'], description: 'Who received it: `phone` for airtime and data, `account_number` (smartcard or meter) for pay-TV and bills.', additionalProperties: { type: 'string' } },
    customer_reference: nullableStr('Your own reference for the customer, as given on the quote.'),
    source: str('`bitocard`, or `own`: fulfilled through your own supplier account (you are the seller; `charged` is only BitoCard’s fee).', { enum: ['bitocard', 'own'] }),
    integration: {
      type: ['object', 'null'],
      description: 'For `own` orders: your supplier account that fulfilled it.',
      required: ['id', 'name'],
      additionalProperties: false,
      properties: { id: str('Integration ID, for example `reloadly`.'), name: str('Integration name.') },
    },
    failure_reason: nullableStr('Why the order failed, for failed orders.'),
    receipt_number: nullableStr('Receipt number, for completed orders.'),
    created_at: time('When the order was placed.'),
    updated_at: time('When the order last changed. Use it to ignore an older event that arrives after a newer one.'),
    completed_at: nullableTime('When the order completed or failed.'),
    }),
    additionalProperties: false,
  },
  TopUp: objectSchema('Top-up', {
    object: str('Always `top_up`.', { const: 'top_up' }),
    id: str('Top-up ID.', { format: 'uuid' }),
    mode,
    status: str('`pending` until the payment is confirmed, then `succeeded` or `failed` (events carry only the final status).', { enum: ['pending', 'succeeded', 'failed'] }),
    source: str('`checkout` (payment page) or `bank_transfer` (into your reserved bank account).', { enum: ['checkout', 'bank_transfer'] }),
    amount: money('Amount added to your wallet'),
    currency: str('ISO 4217 currency.'),
    method: str('How it was paid: `stripe` (card), `flutterwave` (card, bank or mobile money), `monnify` (bank transfer or card), `pawapay` (mobile money), `paystack` (card, bank transfer or USSD), `paypal` (PayPal balance or a card through PayPal), or `sandbox` in test mode. Bank transfers into a reserved account name the account’s provider.', {
      enum: ['stripe', 'flutterwave', 'monnify', 'pawapay', 'paystack', 'paypal', 'sandbox'],
    }),
    checkout_url: nullableStr('The payment page to send the payer to, while a checkout top-up is pending; null otherwise, and always null in events.'),
    failure_reason: nullableStr('Why the payment failed, for failed top-ups.'),
    created_at: time('When the top-up started.'),
    completed_at: nullableTime('When it succeeded or failed.'),
  }),
  Payout: objectSchema('Payout', {
    object: str('Always `payout`.', { const: 'payout' }),
    id: str('Payout ID.', { format: 'uuid' }),
    mode,
    status: str('Final status.', { enum: ['pending', 'processing', 'paid', 'failed'] }),
    amount: money('Amount withdrawn'),
    fee: money('Taken out of the amount withdrawn: the mobile money fee; 0 for bank transfers'),
    sent: money('What was sent to the account: the amount less the fee'),
    currency: str('ISO 4217 currency.'),
    bank_account_id: str('The bank account or mobile money wallet paid.', { format: 'uuid' }),
    failure_reason: nullableStr('Why the transfer failed, for failed payouts.'),
    created_at: time('When the withdrawal was requested.'),
    completed_at: nullableTime('When it was paid or failed.'),
  }),
  VpnSubscription: {
    ...objectSchema('VPN subscription', {
      object: str('Always `vpn_subscription`.', { const: 'vpn_subscription' }),
      id: str('VPN subscription ID.', { format: 'uuid' }),
      order_id: str('The order that bought it. Its username and password are only on `GET /v1/orders/{id}`.', { format: 'uuid' }),
      mode,
      status: str(
        '`provisioning`: being set up; `active`: working until `expires_at`; `expired`: its term ended and access stopped; `revoked`: stopped after its order was refunded; `suspended`: stopped by BitoCard; `failed`: never set up (its order failed); `needs_review`: BitoCard is checking it.',
        { enum: ['provisioning', 'active', 'expired', 'revoked', 'suspended', 'failed', 'needs_review'] },
      ),
      term_days: int('Days of access bought.'),
      devices: int('Devices that can use it at once.'),
      renews_automatically: { type: 'boolean', description: 'Always `false`: access ends at `expires_at`. Buy a new order for more time.', const: false },
      starts_at: nullableTime('When access started.'),
      expires_at: nullableTime('When access ends (midnight UTC, at least 30 full days after it started).'),
      ended_at: nullableTime('When access was stopped (expired, revoked or suspended); null while active.'),
      password_changed_at: nullableTime('When its password was last reset.'),
      created_at: time('When it was created.'),
      updated_at: time('When it last changed. Use it to ignore an older event that arrives after a newer one.'),
    }),
    additionalProperties: false,
  },
  CustomerVerification: objectSchema('Customer verification', {
    object: str('Always `customer_verification`.', { const: 'customer_verification' }),
    id: str('Verification ID.', { format: 'uuid' }),
    mode,
    customer_reference: str('Your own reference for the customer.'),
    status: str('`in_progress` (waiting for the customer at `url`), `in_review`, `approved`, `declined` or `expired` (not finished within 7 days). Only `approved` or `declined` in events.', { enum: ['in_progress', 'approved', 'declined', 'in_review', 'expired'] }),
    method: str('`bvn` (Nigeria: BVN with the customer’s consent) or `document` (ID document and face check).', { enum: ['bvn', 'document'] }),
    country: str('ISO 3166-1 alpha-2 country of the customer.'),
    url: nullableStr('Where to send the customer to finish the check, while it is `in_progress` in live mode; otherwise null (always null in test mode and in events).'),
    verified_name: nullableStr('The name on the verified record, for approved checks.'),
    reason: nullableStr('Why it did not pass: `name_mismatch` (the BVN record has a different name), `bvn_consent_declined` or `not_verified` for declined checks; `expired` for expired ones. Null otherwise.', { enum: ['name_mismatch', 'bvn_consent_declined', 'not_verified', 'expired', null] }),
    created_at: time('When the check started.'),
    decided_at: nullableTime('When it was decided.'),
  }),
  DisputeSummary: {
    ...objectSchema('Dispute', {
      object: str('Always `dispute`.', { const: 'dispute' }),
      id: str('Dispute ID.', { format: 'uuid' }),
      reference: str('The reference people quote, for example `D-000123`.'),
      mode,
      kind: str('`customer` (a customer’s, for you to investigate), `reseller` (yours with BitoCard) or `chargeback` (a card payment disputed with the bank).', { enum: ['customer', 'reseller', 'chargeback'] }),
      topic: str('What it is about: `order`, `payment`, `funding` (a wallet top-up), `trade`, `other`, or `card` (a payment on a virtual card, opened by its holder).', { enum: ['order', 'payment', 'funding', 'trade', 'other', 'card'] }),
      status: str('`open` (with you), `escalated` (with BitoCard), `contested` (BitoCard is contesting a chargeback) or `resolved`.', { enum: ['open', 'escalated', 'contested', 'resolved'] }),
      subject: str('A short summary.'),
      customer_reference: nullableStr('Your own reference for the customer, if any.'),
      customer_id: nullableStr('The store customer, for disputes raised on your hosted store.', { format: 'uuid' }),
      order_id: nullableStr('The order it is about, if any.', { format: 'uuid' }),
      payment_id: nullableStr('The payment it is about (a top-up or a store payment), if any.', { format: 'uuid' }),
      checkout_id: nullableStr('The store checkout it is about, if any.', { format: 'uuid' }),
      chargeback_id: nullableStr('The chargeback, for `kind: chargeback`.', { format: 'uuid' }),
      currency: str('Currency of amounts on the dispute (ISO 4217).'),
      recommendation: nullableStr('What you recommended when escalating.', { enum: ['refund_customer', 'credit_reseller', 'reject', 'contest_chargeback', 'accept_chargeback', null] }),
      recommended_amount: { type: ['integer', 'null'], description: 'For `credit_reseller`: the amount you recommended, in minor units of `currency`.' },
      report: nullableStr('Your report when escalating.'),
      escalated_at: nullableTime('When it was escalated to BitoCard.'),
      outcome: nullableStr('What was done, once resolved.', { enum: ['resolved_by_reseller', 'refunded_customer', 'credited_reseller', 'rejected', 'chargeback_won', 'chargeback_lost', 'chargeback_accepted', 'card_refunded', 'card_declined', null] }),
      outcome_amount: { type: ['integer', 'null'], description: 'For `credited_reseller`: the amount credited, in minor units of `currency`.' },
      outcome_note: nullableStr('The note with the decision.'),
      resolved_at: nullableTime('When it was resolved.'),
      created_at: time('When it was opened.'),
      updated_at: time('When it last changed (a message, an escalation or a decision).'),
    }),
    description: 'A dispute, without its messages (read them with `GET /v1/disputes/{id}`).',
    additionalProperties: false,
  },
  SupportTicketSummary: {
    ...objectSchema('SupportTicket', {
      object: str('Always `support_ticket`.', { const: 'support_ticket' }),
      id: str('Ticket ID.', { format: 'uuid' }),
      reference: str('The reference people quote, for example `T-000123`.'),
      mode,
      requester: str('Who asked: `customer` (a customer of yours) or `reseller` (you, to BitoCard).', { enum: ['customer', 'reseller'] }),
      queue: str('Who answers: `reseller` (you) or `bitocard` (your own tickets, and customers’ tickets you passed to BitoCard).', { enum: ['reseller', 'bitocard'] }),
      status: str('`open` (waiting for whoever answers), `pending` (waiting for the requester) or `resolved`.', { enum: ['open', 'pending', 'resolved'] }),
      category: str('What it is about.', { enum: ['order', 'payment', 'account', 'product', 'technical', 'other'] }),
      priority: str('Set by whoever answers.', { enum: ['low', 'normal', 'high', 'urgent'] }),
      subject: str('A short summary.'),
      source: str('Where it was opened: `form` (your store or SHQ), `api`, `chat`, `bot` or `staff` (you or BitoCard opened it for the requester, for example from a call or WhatsApp).', { enum: ['form', 'api', 'chat', 'bot', 'staff'] }),
      store_id: nullableStr('The store it was opened at, for customers’ tickets on your hosted store.', { format: 'uuid' }),
      customer_id: nullableStr('The store customer, for tickets opened on your hosted store.', { format: 'uuid' }),
      customer_reference: nullableStr('Your own reference for the customer, for tickets you logged.'),
      order_id: nullableStr('The order it is about, if any.', { format: 'uuid' }),
      checkout_id: nullableStr('The store checkout it is about, if any.', { format: 'uuid' }),
      assignee_id: nullableStr('The team member it is assigned to, if any (yours on the `reseller` queue).', { format: 'uuid' }),
      tagged_ids: { type: 'array', items: { type: 'string', format: 'uuid' }, description: 'Your team members tagged on it (each told, and it shows under their Assigned to me).' },
      escalated_at: nullableTime('When it was passed to BitoCard.'),
      resolved_at: nullableTime('When it was resolved.'),
      last_message_at: time('When the latest message was written.'),
      created_at: time('When it was opened.'),
      updated_at: time('When it last changed.'),
    }),
    description: 'A support ticket, without its messages (read them with `GET /v1/support/tickets/{id}`).',
    additionalProperties: false,
  },
  GiftSummary: {
    ...objectSchema('Gift', {
      object: str('Always `gift`.', { const: 'gift' }),
      id: str('Gift ID.', { format: 'uuid' }),
      number: str('The gift number people quote, for example `G-000123`.'),
      mode,
      source: str('`api`: you made it for one of your customers (`POST /v1/gifts`), paid from your wallet. `store`: a customer of your hosted store sent it from their store wallet.', { enum: ['api', 'store'] }),
      kind: str('What it is: `airtime`, `data` or `gift_card`.', { enum: ['airtime', 'data', 'gift_card'] }),
      visibility: str('`public`: anyone with the link claims it. `private`: claimed signed in at your store (store customers’ gifts only).', { enum: ['public', 'private'] }),
      status: str(
        '`open` (waiting to be claimed), `claiming` (its order is on its way), `claimed` (delivered), or ended: `failed` (its claims failed), `expired` (not claimed in time) or `cancelled`. An ended gift’s money is back where it came from.',
        { enum: ['open', 'claiming', 'claimed', 'failed', 'expired', 'cancelled'] },
      ),
      store_id: str('Your store it belongs to: where it is claimed once the store is published.', { format: 'uuid' }),
      customer_reference: nullableStr('Your own reference for the customer who sent it (`api` gifts).'),
      sender_name: str('Who it is from, as the claimer sees it: a first name and initial, for example `Chidi O.`.'),
      country: str('The country of the airtime or data (or the gift card’s own), ISO 3166 alpha-2.'),
      network: nullableStr('The network (or gift card brand) it is for; null for airtime on any network, chosen by the claimer’s number.'),
      product_id: nullableStr('The product (a one-network top-up, a data plan or a gift card); null for airtime on any network.', { format: 'uuid' }),
      product_name: nullableStr('The product’s name.'),
      face_value: int('The value given, in minor units of `face_currency`.'),
      face_currency: str('The currency of the value (a gift card’s own).'),
      locked: money('What is held for it while it waits: for your own gifts, from your wallet (what its order may cost you)'),
      currency: str('The currency of `locked`.'),
      giveaway: {
        type: ['object', 'null'],
        description: 'A store customer’s giveaway (one link that many people claim, each number, email and account once): its claims. Null for a gift to one person.',
        required: ['claims', 'left', 'delivered', 'per_claim'],
        additionalProperties: false,
        properties: {
          claims: int('How many people may claim it.'),
          left: int('Places still free (a failed claim gives its place back).'),
          delivered: int('Claims delivered so far.'),
          per_claim: { type: ['integer', 'null'], description: 'The most one claim may cost, in minor units of `currency`.' },
        },
      },
      message: nullableStr('The sender’s message, shown to whoever has the link.'),
      expires_at: time('When it ends if nobody claims it.'),
      claimed_at: nullableTime('When it was delivered.'),
      claimed_by: {
        type: ['object', 'null'],
        description: 'Your own gifts, once claimed: the number it was sent to in full, or the email address masked (a gift card). Null for store customers’ gifts (the sender sees it on your store).',
        required: ['phone', 'email'],
        additionalProperties: false,
        properties: { phone: nullableStr('The mobile number, in international format.'), email: nullableStr('The email address, masked: `a***@example.com`.') },
      },
      order_id: nullableStr('Your own gifts: the order its claim placed (`GET /v1/orders/{id}`), once claimed.', { format: 'uuid' }),
      claim_failures: int('Claims whose order failed. The gift reopens after each, and ends `failed` after the third.'),
      failure_reason: nullableStr('Why the last claim failed, in words the claimer saw.'),
      created_at: time('When it was made.'),
      updated_at: time('When it last changed. Use it to ignore an older event that arrives after a newer one.'),
    }),
    description: 'A gift, without its link (the link is the gift’s value: read it with `GET /v1/gifts/{id}`).',
    additionalProperties: false,
  },
  Cardholder: {
    ...objectSchema('Cardholder', {
      object: str('Always `cardholder`.', { const: 'cardholder' }),
      id: str('Cardholder ID.', { format: 'uuid' }),
      mode,
      status: str('`pending` (being checked by our card partner), `approved` (cards can be made), `rejected` (see `status_reason`) or `suspended` (cards paused by BitoCard).', { enum: ['pending', 'approved', 'rejected', 'suspended'] }),
      status_reason: nullableStr('Why it was rejected or suspended, in words you can act on.'),
      business_name: str('The business name cards are issued in: your verified registered name.'),
      created_at: time('When it was first set up.'),
      updated_at: time('When it last changed.'),
    }),
    description: 'Your business, set up with our card partner to hold cards.',
    additionalProperties: false,
  },
  Card: {
    ...objectSchema('Card', {
      object: str('Always `card`.', { const: 'card' }),
      id: str('Card ID.', { format: 'uuid' }),
      mode,
      status: str('`creating` (asked of our card partner), `active`, `frozen`, `terminating` (being closed), `terminated` or `failed` (never made; its fee went back).', { enum: ['creating', 'active', 'frozen', 'terminating', 'terminated', 'failed'] }),
      status_reason: nullableStr('Why it failed, was frozen by BitoCard or was closed.'),
      frozen_by: nullableStr('Who froze it: `you` (unfreeze it yourself) or `bitocard` (contact BitoCard support). Null unless frozen.', { enum: ['you', 'bitocard', null] }),
      brand: nullableStr('The card network, for example `visa` or `mastercard`.'),
      last4: nullableStr('The card number’s last four digits. The full number, CVV and expiry date are never sent: view them in Seller HQ.'),
      label: nullableStr('Your own name for the card.'),
      currency: str('Always `USD`.', { const: 'USD' }),
      balance: int('Spendable balance, in US cents.'),
      pending: int('Held for payments not yet settled, in US cents.'),
      loading: int('Loads on their way to the card, in US cents.'),
      created_at: time('When it was asked for.'),
      updated_at: time('When it last changed. Use it to ignore an older event that arrives after a newer one.'),
      terminated_at: nullableTime('When it was closed.'),
    }),
    description: 'One of your business’s virtual cards, without its number, CVV or expiry date.',
    additionalProperties: false,
  },
  CardMovement: {
    ...objectSchema('CardMovement', {
      object: str('Always `card_movement`.', { const: 'card_movement' }),
      id: str('Movement ID.', { format: 'uuid' }),
      card_id: str('The card.', { format: 'uuid' }),
      kind: str('`fund` (a load from your earnings), `unload` (money moved back to your earnings) or `termination_refund` (the balance returned when the card closed).', { enum: ['fund', 'unload', 'termination_refund'] }),
      status: str('`pending`, `succeeded` or `failed` (a failed load’s money is back in your earnings).', { enum: ['pending', 'succeeded', 'failed'] }),
      amount: int('The amount onto (or off) the card, in US cents.'),
      currency: str('Always `USD`.', { const: 'USD' }),
      fee: int('BitoCard’s fee, in US cents.'),
      wallet: {
        type: 'object',
        description: 'What your earnings paid (a load) or received (an unload), in their own currency.',
        required: ['amount', 'currency'],
        additionalProperties: false,
        properties: { amount: int('In minor units of `currency`.'), currency: str('ISO 4217.') },
      },
      rate: nullableStr('The exchange rate used, when your earnings are not in US dollars.'),
      failure_reason: nullableStr('Why it failed.'),
      created_at: time('When it was asked for.'),
      completed_at: nullableTime('When it settled.'),
    }),
    description: 'Money onto or off a card.',
    additionalProperties: false,
  },
  CardTransaction: {
    ...objectSchema('CardTransaction', {
      object: str('Always `card_transaction`.', { const: 'card_transaction' }),
      id: str('Transaction ID.', { format: 'uuid' }),
      card_id: str('The card.', { format: 'uuid' }),
      kind: str('`authorisation` (a payment held), `settlement`, `reversal`, `refund`, `decline` or `fee` (our card partner’s).', { enum: ['authorisation', 'settlement', 'reversal', 'refund', 'decline', 'fee'] }),
      status: str('`pending`, `settled`, `reversed` or `declined`.', { enum: ['pending', 'settled', 'reversed', 'declined'] }),
      amount: int('In US cents.'),
      currency: str('Always `USD`.', { const: 'USD' }),
      merchant: {
        type: 'object',
        description: 'Where it was spent.',
        required: ['name', 'country', 'amount', 'currency'],
        additionalProperties: false,
        properties: {
          name: nullableStr('The merchant’s name.'),
          country: nullableStr('ISO 3166 alpha-2.'),
          amount: { type: ['integer', 'null'], description: 'What the merchant charged, in minor units of its currency.' },
          currency: nullableStr('The merchant’s currency.'),
        },
      },
      decline_reason: nullableStr('Why it was declined.'),
      created_at: time('When our card partner reported it.'),
      settled_at: nullableTime('When it settled.'),
    }),
    description: 'A payment on a card, as our card partner reported it.',
    additionalProperties: false,
  },
  ResaleOrder: {
    ...objectSchema('ResaleOrder', {
      object: str('Always `resale_order`.', { const: 'resale_order' }),
      id: str('Order ID.', { format: 'uuid' }),
      number: str('The order number people quote, for example `SP-100042`.'),
      mode,
      store_id: str('The Resale shop it was bought on.', { format: 'uuid' }),
      status: str(
        '`locked` (the buyer paid; their money is locked until the supplier accepts), `paid` (accepted: BitoCard holds the money until the hand-over), `sent` (shipped), `disputed`, `released` (completed: everyone paid), `refunded`, `partly_refunded`, or ended before acceptance: `declined`, `cancelled` or `lapsed`.',
        { enum: ['locked', 'paid', 'sent', 'disputed', 'released', 'refunded', 'partly_refunded', 'declined', 'cancelled', 'lapsed'] },
      ),
      listing: {
        type: 'object',
        description: 'The supplier’s listing it is for.',
        required: ['id', 'ref', 'title'],
        additionalProperties: false,
        properties: { id: str('Listing ID.', { format: 'uuid' }), ref: int('The listing’s number.'), title: str('Its title.') },
      },
      quantity: int('Units bought (the amounts are for all of them).'),
      currency: str('ISO 4217 currency of every amount.'),
      price: money('Your price for the units'),
      delivery_fee: money('The supplier’s delivery charge the buyer pays on top (0 for a hand-over in person)'),
      buyer_fee: money('BitoCard’s Safe pay fee the buyer pays on top'),
      total: money('What the buyer paid in all'),
      supplier_net: money('What the supplier gets before their fee: their price less your discount'),
      margin: money('Your margin before BitoCard’s fee: your price less the supplier’s net'),
      reseller_fee: { type: ['integer', 'null'], description: 'BitoCard’s fee on your margin, in minor units, once the money is released (null before).' },
      earnings: { type: ['integer', 'null'], description: 'What was added to your earnings when released, in minor units (null before).' },
      refund: { type: ['integer', 'null'], description: 'What went back to the buyer, in minor units, if anything.' },
      deal_id: nullableStr('The supplier deal whose terms it was bought on, if any.', { format: 'uuid' }),
      fulfilment: str('`meet_up` (handed over in person with the buyer’s release code) or `delivery` (shipped with tracking).', { enum: ['meet_up', 'delivery'] }),
      courier: nullableStr('The courier, once shipped.'),
      tracking_number: nullableStr('The tracking number, once shipped.'),
      tracking_url: nullableStr('The tracking page, if there is one.'),
      delivered_at: nullableTime('When the supplier reported it delivered.'),
      accept_by: time('When the supplier must accept by; after it the buyer’s money is unlocked.'),
      accepted_at: nullableTime('When the supplier accepted it.'),
      created_at: time('When the buyer bought it.'),
      updated_at: time('When it last changed.'),
    }),
    description: 'An order on one of your Resale shops, without the buyer’s details (read them with `GET /v1/resale/orders/{id}`).',
    additionalProperties: false,
  },
};

/** A resale order as events and lists carry it. */
export const exampleResaleOrder = (extra: Schema = {}) => ({
  object: 'resale_order',
  id: '7b6a5c4d-3e2f-4a1b-9c0d-8e7f6a5b4c3d',
  number: 'SP-100042',
  mode: 'live',
  store_id: '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e',
  status: 'locked',
  listing: { id: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a', ref: 100231, title: 'iPhone 13, 128GB, blue' },
  quantity: 1,
  currency: 'NGN',
  price: 46000000,
  delivery_fee: 300000,
  buyer_fee: 230000,
  total: 46530000,
  supplier_net: 36000000,
  margin: 10000000,
  reseller_fee: null,
  earnings: null,
  refund: null,
  deal_id: null,
  fulfilment: 'delivery',
  courier: null,
  tracking_number: null,
  tracking_url: null,
  delivered_at: null,
  accept_by: '2026-10-27T09:12:00.000Z',
  accepted_at: null,
  created_at: '2026-10-26T09:12:00.000Z',
  updated_at: '2026-10-26T09:12:00.000Z',
  ...extra,
});

/** A support ticket as events and lists carry it. */
export const exampleTicket = (extra: Schema = {}) => ({
  object: 'support_ticket',
  id: '6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d',
  reference: 'T-000042',
  mode: 'live',
  requester: 'customer',
  queue: 'reseller',
  status: 'open',
  category: 'order',
  priority: 'normal',
  subject: 'Where is my electricity token?',
  source: 'form',
  store_id: '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e',
  customer_id: '1a2b3c4d-5e6f-4071-8293-a4b5c6d7e8f9',
  customer_reference: null,
  order_id: null,
  checkout_id: null,
  assignee_id: null,
  tagged_ids: [],
  escalated_at: null,
  resolved_at: null,
  last_message_at: '2026-10-19T09:12:00.000Z',
  created_at: '2026-10-19T09:12:00.000Z',
  updated_at: '2026-10-19T09:12:00.000Z',
  ...extra,
});

/** A dispute as events and lists carry it. */
export const exampleDispute = (extra: Schema = {}) => ({
  object: 'dispute',
  id: '3e2d1c0b-9a8f-4e7d-a6c5-b4a3f2e1d0c9',
  reference: 'D-000123',
  mode: 'live',
  kind: 'customer',
  topic: 'order',
  status: 'open',
  subject: 'Gift card code says already used',
  customer_reference: null,
  customer_id: '6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d',
  order_id: '2c7a9e14-5b3d-4f6a-8e1c-0d9b7a5f3e21',
  payment_id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  checkout_id: '8f7e6d5c-4b3a-4291-8f7e-6d5c4b3a2918',
  chargeback_id: null,
  currency: 'NGN',
  recommendation: null,
  recommended_amount: null,
  report: null,
  escalated_at: null,
  outcome: null,
  outcome_amount: null,
  outcome_note: null,
  resolved_at: null,
  created_at: '2026-10-08T09:14:02.000Z',
  updated_at: '2026-10-08T09:14:02.000Z',
  ...extra,
});

const escalatedDispute = {
  status: 'escalated',
  recommendation: 'refund_customer',
  report: 'The customer tried the code within the hour; the supplier confirms it was used elsewhere.',
  escalated_at: '2026-10-08T11:02:40.000Z',
  updated_at: '2026-10-08T11:02:40.000Z',
};

const exampleOrder = (status: string, extra: Schema = {}) => ({
  object: 'order',
  id: '5f0c6a8e-3b1d-4c9a-9e2f-7a1b2c3d4e5f',
  mode: 'live',
  status,
  quote_id: '0b9d8c7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e',
  product: { id: 'c2a4e6f8-1b3d-4f5a-8c7e-9d0b1a2c3e4f', name: 'MTN Nigeria airtime', category: 'airtime' },
  face_value: 100_000,
  face_currency: 'NGN',
  quantity: 1,
  currency: 'NGN',
  wholesale: 97_000,
  tax: 0,
  charged: 97_000,
  price: 100_000,
  reseller_profit: 3_000,
  recipient: { phone: '+2348031234567' },
  customer_reference: 'cust-1042',
  source: 'bitocard',
  integration: null,
  failure_reason: null,
  receipt_number: 'BC-000123',
  created_at: '2026-10-06T09:15:02.114Z',
  updated_at: '2026-10-06T09:15:04.870Z',
  completed_at: '2026-10-06T09:15:04.870Z',
  ...extra,
});

const exampleTopUp = (status: string, extra: Schema = {}) => ({
  object: 'top_up',
  id: '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d',
  mode: 'live',
  status,
  source: 'checkout',
  amount: 5_000_000,
  currency: 'NGN',
  method: 'flutterwave',
  checkout_url: null,
  failure_reason: null,
  created_at: '2026-10-06T08:00:00.000Z',
  completed_at: '2026-10-06T08:01:12.000Z',
  ...extra,
});

const examplePayout = (status: string, extra: Schema = {}) => ({
  object: 'payout',
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  mode: 'live',
  status,
  amount: 2_500_000,
  fee: 0,
  sent: 2_500_000,
  currency: 'NGN',
  bank_account_id: '7e6d5c4b-3a2f-4e1d-9c0b-8a7f6e5d4c3b',
  failure_reason: null,
  created_at: '2026-10-21T10:00:00.000Z',
  completed_at: '2026-10-21T10:02:30.000Z',
  ...extra,
});

const exampleVerification = (status: string, extra: Schema = {}) => ({
  object: 'customer_verification',
  id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
  mode: 'live',
  customer_reference: 'cust-1042',
  status,
  method: 'bvn',
  country: 'NG',
  url: null,
  verified_name: status === 'approved' ? 'Chinedu Okafor' : null,
  reason: null,
  created_at: '2026-10-06T09:00:00.000Z',
  decided_at: '2026-10-06T09:04:10.000Z',
  ...extra,
});

export const exampleGift = (extra: Record<string, unknown> = {}) => ({
  object: 'gift',
  id: '0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
  number: 'G-000123',
  mode: 'live',
  source: 'api',
  kind: 'airtime',
  visibility: 'public',
  status: 'open',
  store_id: '5a1d7c3e-2b4f-4e6a-9c8d-7f0e1b2a3c4d',
  customer_reference: 'cust_8842',
  sender_name: 'Chidi O.',
  country: 'NG',
  network: 'mtn',
  product_id: '8c1f4e2a-5b3d-4a7e-9f6c-2d1e0b9a8c7f',
  product_name: 'MTN Nigeria airtime',
  face_value: 200000,
  face_currency: 'NGN',
  locked: 196000,
  currency: 'NGN',
  giveaway: null,
  message: 'Happy birthday!',
  expires_at: '2026-12-31T09:00:00.000Z',
  claimed_at: null,
  claimed_by: null,
  order_id: null,
  claim_failures: 0,
  failure_reason: null,
  created_at: '2026-12-01T09:00:00.000Z',
  updated_at: '2026-12-01T09:00:00.000Z',
  ...extra,
});

export const exampleCardholder = (extra: Record<string, unknown> = {}) => ({
  object: 'cardholder',
  id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  mode: 'live',
  status: 'approved',
  status_reason: null,
  business_name: 'Ada Digital Ltd',
  created_at: '2026-12-16T09:00:00.000Z',
  updated_at: '2026-12-16T09:00:02.000Z',
  ...extra,
});

export const exampleCard = (extra: Record<string, unknown> = {}) => ({
  object: 'card',
  id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  mode: 'live',
  status: 'active',
  status_reason: null,
  frozen_by: null,
  brand: 'visa',
  last4: '4242',
  label: 'Ads',
  currency: 'USD',
  balance: 5000,
  pending: 0,
  loading: 0,
  created_at: '2026-12-16T09:05:00.000Z',
  updated_at: '2026-12-16T09:05:03.000Z',
  terminated_at: null,
  ...extra,
});

export const exampleCardMovement = (extra: Record<string, unknown> = {}) => ({
  object: 'card_movement',
  id: '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f',
  card_id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  kind: 'fund',
  status: 'succeeded',
  amount: 5000,
  currency: 'USD',
  fee: 75,
  wallet: { amount: 8238000, currency: 'NGN' },
  rate: '1620',
  failure_reason: null,
  created_at: '2026-12-16T09:10:00.000Z',
  completed_at: '2026-12-16T09:10:02.000Z',
  ...extra,
});

export const exampleCardTransaction = (extra: Record<string, unknown> = {}) => ({
  object: 'card_transaction',
  id: '4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f8a',
  card_id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  kind: 'authorisation',
  status: 'pending',
  amount: 1200,
  currency: 'USD',
  merchant: { name: 'Example Ads', country: 'US', amount: 1200, currency: 'USD' },
  decline_reason: null,
  created_at: '2026-12-16T10:00:00.000Z',
  settled_at: null,
  ...extra,
});

export const exampleVpnSubscription = (status = 'active', extra: Record<string, unknown> = {}) => ({
  object: 'vpn_subscription',
  id: '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d',
  order_id: '3d8b0f25-6c4e-4a7b-9f2d-1e0c8b6a4f32',
  mode: 'live',
  status,
  term_days: 30,
  devices: 10,
  renews_automatically: false,
  starts_at: '2026-10-18T09:15:04.000Z',
  expires_at: '2026-11-18T00:00:00.000Z',
  ended_at: status === 'expired' ? '2026-11-18T00:05:12.000Z' : null,
  password_changed_at: null,
  created_at: '2026-10-18T09:15:01.870Z',
  updated_at: status === 'expired' ? '2026-11-18T00:05:12.000Z' : '2026-10-18T09:15:04.000Z',
  ...extra,
});

type EventDoc = { schema: string; summary: string; description: string; example: object };

/** When each event fires, when it does not, and what comes before and after it. */
export const eventDocs: Record<EventType, EventDoc> = {
  'order.completed': {
    schema: 'Order',
    summary: 'An order was delivered',
    description: [
      'Fires once when the supplier confirms delivery: straight away for most orders, or after a later status check if the order was `processing` when you placed it. The wholesale cost and tax have been taken from your wallet.',
      'Does not fire for orders that fail, and never carries gift card codes, PINs or electricity tokens: call `GET /v1/orders/{id}` to fetch them.',
      'Comes after you place the order (`POST /v1/orders`). Can be followed by `order.refunded`.',
    ].join('\n\n'),
    example: exampleOrder('completed'),
  },
  'order.failed': {
    schema: 'Order',
    summary: 'An order could not be fulfilled',
    description: [
      'Fires once when an order fails for good: every eligible supplier refused it, or the supplier confirmed it failed. The amount held from your wallet has been returned.',
      'Does not fire while an order is still `processing` (an unclear supplier answer is checked again, not treated as failure).',
      'Comes after you place the order. Nothing follows it.',
    ].join('\n\n'),
    example: exampleOrder('failed', { failure_reason: 'The order could not be fulfilled. The amount held has been returned to your wallet.', receipt_number: null }),
  },
  'order.refunded': {
    schema: 'Order',
    summary: 'A completed order was refunded',
    description: [
      'Fires when BitoCard refunds a completed order after reviewing it. The wholesale cost and tax are back in your wallet as topped-up funds.',
      'Does not fire for failed orders (their hold is simply released).',
      'Comes after `order.completed`. Nothing follows it.',
    ].join('\n\n'),
    example: exampleOrder('refunded', { updated_at: '2026-10-07T14:30:00.000Z' }),
  },
  'top_up.succeeded': {
    schema: 'TopUp',
    summary: 'Money was added to your wallet',
    description: [
      'Fires once when a payment into your wallet is confirmed: a checkout top-up (`source: checkout`) or a transfer into your reserved bank account (`source: bank_transfer`). The amount is available to spend.',
      'Does not fire for payments still pending with the payment provider.',
      'For checkout, comes after you create the top-up. Nothing follows it.',
    ].join('\n\n'),
    example: exampleTopUp('succeeded'),
  },
  'top_up.failed': {
    schema: 'TopUp',
    summary: 'A checkout top-up failed',
    description: [
      'Fires once when a checkout top-up fails or is abandoned, or the amount paid does not match. Nothing was added to your wallet.',
      'Does not fire for reserved bank account transfers (they only arrive once they have succeeded).',
      'Comes after you create the top-up. Nothing follows it.',
    ].join('\n\n'),
    example: exampleTopUp('failed', { failure_reason: 'The payment failed.' }),
  },
  'payout.paid': {
    schema: 'Payout',
    summary: 'A withdrawal reached your bank',
    description: [
      'Fires once when the bank transfer for a withdrawal of your earnings is confirmed.',
      'Does not fire while the transfer is still in progress.',
      'Comes after you request the payout. Nothing follows it.',
    ].join('\n\n'),
    example: examplePayout('paid'),
  },
  'payout.failed': {
    schema: 'Payout',
    summary: 'A withdrawal failed',
    description: [
      'Fires once when the bank refuses or fails the transfer. The amount is back in your withdrawable earnings.',
      'Does not fire while the outcome is unclear: BitoCard keeps checking with the bank.',
      'Comes after you request the payout. Nothing follows it.',
    ].join('\n\n'),
    example: examplePayout('failed', { failure_reason: 'The bank transfer was refused.' }),
  },
  'customer_verification.approved': {
    schema: 'CustomerVerification',
    summary: "A customer's identity was verified",
    description: [
      'Fires once when a customer check you started (`POST /v1/customers/{reference}/verification`) passes: the BVN record released with the customer’s consent matches their name, or their ID document and face check passed.',
      'Does not fire while the customer has not finished the check, or for checks still in review.',
      'Comes after you start the check. Nothing follows it.',
    ].join('\n\n'),
    example: exampleVerification('approved'),
  },
  'customer_verification.declined': {
    schema: 'CustomerVerification',
    summary: "A customer's identity check did not pass",
    description: [
      'Fires once when a customer check fails: the name on the BVN record differs, the customer refused consent, or the document or face check failed. `reason` says which.',
      'Does not fire for checks that simply expire unfinished (the check shows `expired` when you get it).',
      'Comes after you start the check. You can start a new check for the same customer afterwards.',
    ].join('\n\n'),
    example: exampleVerification('declined', { reason: 'name_mismatch' }),
  },
  'vpn_subscription.updated': {
    schema: 'VpnSubscription',
    summary: 'VPN access changed',
    description: [
      'Fires when VPN access bought by one of your orders changes `status`: it became `active` (with its order’s `order.completed`), its term ended (`expired`), it was stopped after its order was refunded (`revoked`) or by BitoCard (`suspended`), or BitoCard is checking it (`needs_review`).',
      'Does not fire for a password reset, and never carries the username or password: fetch them with `GET /v1/orders/{id}`.',
      'Comes after `order.completed`. Followed by more `vpn_subscription.updated` events; access never renews, so `expired` is the last.',
    ].join('\n\n'),
    example: exampleVpnSubscription('expired'),
  },
  'dispute.opened': {
    schema: 'DisputeSummary',
    summary: 'A dispute was opened',
    description: [
      'Fires once when a dispute is opened: by a customer on your hosted store (`kind: customer`, `status: open`), by you through SHQ or `POST /v1/disputes`, or by a chargeback on one of your payments (`kind: chargeback`). Your own disputes with BitoCard (`kind: reseller`) start `escalated`.',
      'Investigate `open` disputes: answer the customer, then resolve them or escalate them to BitoCard with your recommendation. The messages are not in the event: read them with `GET /v1/disputes/{id}`.',
      'Does not fire again for the same dispute: later changes are their own events.',
      'Nothing comes before it. Followed by `dispute.message_received`, `dispute.escalated` or `dispute.resolved`.',
    ].join('\n\n'),
    example: exampleDispute(),
  },
  'dispute.message_received': {
    schema: 'DisputeSummary',
    summary: 'A dispute has a new message',
    description: [
      'Fires for each message the customer or BitoCard adds to one of your disputes. Read it with `GET /v1/disputes/{id}`; the text is never in the event.',
      'Does not fire for your own messages, nor for BitoCard’s note with a decision or a return (`dispute.resolved`, `dispute.contested`, `dispute.returned` carry those).',
      'Comes after `dispute.opened`. Can come any number of times before `dispute.resolved`.',
    ].join('\n\n'),
    example: exampleDispute({ updated_at: '2026-10-08T10:20:11.000Z' }),
  },
  'dispute.escalated': {
    schema: 'DisputeSummary',
    summary: 'A dispute was escalated to BitoCard',
    description: [
      'Fires once each time you (or a team member) escalate a dispute to BitoCard with a report and a recommendation (`recommendation`, `report`). BitoCard now decides it.',
      'Does not fire for disputes that start with BitoCard (`kind: reseller`): `dispute.opened` shows them `escalated`.',
      'Comes after `dispute.opened` or `dispute.returned`. Followed by `dispute.resolved`, `dispute.contested` or `dispute.returned`.',
    ].join('\n\n'),
    example: exampleDispute(escalatedDispute),
  },
  'dispute.returned': {
    schema: 'DisputeSummary',
    summary: 'BitoCard sent a dispute back to you',
    description: [
      'Fires when BitoCard sends an escalated dispute back to you to investigate further. It is `open` again; BitoCard’s note on what is missing is its latest message.',
      'Does not fire for your own disputes with BitoCard, which it always decides itself.',
      'Comes after `dispute.escalated`. Followed by `dispute.escalated` again, or `dispute.resolved` if you settle it yourself.',
    ].join('\n\n'),
    example: exampleDispute({ updated_at: '2026-10-08T12:15:00.000Z', recommendation: 'refund_customer', report: escalatedDispute.report }),
  },
  'dispute.contested': {
    schema: 'DisputeSummary',
    summary: 'BitoCard is contesting a chargeback',
    description: [
      'Fires once when BitoCard decides to contest a chargeback (`kind: chargeback`, `status: contested`). The disputed amount stays held from your wallet until the card network decides.',
      'Does not fire for accepted chargebacks (`dispute.resolved` with `outcome: chargeback_lost`).',
      'Comes after `dispute.escalated`. Followed by `dispute.resolved` with `outcome: chargeback_won` or `chargeback_lost`.',
    ].join('\n\n'),
    example: exampleDispute({
      kind: 'chargeback',
      topic: 'funding',
      status: 'contested',
      subject: 'Chargeback of ₦5,000.00',
      customer_id: null,
      order_id: null,
      checkout_id: null,
      chargeback_id: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a',
      recommendation: 'contest_chargeback',
      report: 'This was my own card; the payment was mine.',
      escalated_at: '2026-10-08T11:02:40.000Z',
      outcome_note: 'Evidence submitted to the card network.',
      updated_at: '2026-10-08T13:00:00.000Z',
    }),
  },
  'dispute.resolved': {
    schema: 'DisputeSummary',
    summary: 'A dispute was resolved',
    description: [
      'Fires once when a dispute is closed, with `outcome`: `resolved_by_reseller` (you resolved it), `refunded_customer` (BitoCard refunded the customer: `order.refunded` also fires), `credited_reseller` (BitoCard credited your wallet, `outcome_amount`), `rejected`, or for chargebacks `chargeback_won` or `chargeback_lost` (the card network’s decision), or for a virtual card payment `card_refunded` (the card partner returned it to the card) or `card_declined`.',
      'Does not fire again: a resolved dispute takes no more messages.',
      'Comes after `dispute.opened`, `dispute.escalated` or `dispute.contested`. Nothing follows it.',
    ].join('\n\n'),
    example: exampleDispute({
      ...escalatedDispute,
      status: 'resolved',
      outcome: 'refunded_customer',
      outcome_note: 'Refunded in full: the code was used before delivery.',
      resolved_at: '2026-10-08T14:30:00.000Z',
      updated_at: '2026-10-08T14:30:00.000Z',
    }),
  },
  'support_ticket.created': {
    schema: 'SupportTicketSummary',
    summary: 'A support ticket was opened',
    description: [
      'Fires once when a support ticket is opened: by a customer on your hosted store (`requester: customer`, `queue: reseller`), by you for one of your own customers (`POST /v1/support/tickets`), or by you to BitoCard (`requester: reseller`, `queue: bitocard`).',
      'Answer customers’ tickets with `POST /v1/support/tickets/{id}/messages`, resolve them, or pass them to BitoCard. The messages are not in the event: read them with `GET /v1/support/tickets/{id}`.',
      'Does not fire again for the same ticket: replies and changes are their own events.',
      'Nothing comes before it. Followed by `support_ticket.message_received` and `support_ticket.updated`.',
    ].join('\n\n'),
    example: exampleTicket(),
  },
  'support_ticket.updated': {
    schema: 'SupportTicketSummary',
    summary: 'A support ticket changed',
    description: [
      'Fires when a ticket’s `status` or `queue` changes: answered and now waiting for the requester (`pending`), back to `open` when the requester replies, passed to BitoCard (`queue: bitocard`, `escalated_at`), sent back to you by BitoCard (`queue: reseller`), or `resolved`.',
      'Does not fire for a message that changes neither (a staff note, or a reply on a ticket BitoCard is handling): see `support_ticket.message_received`.',
      'Comes after `support_ticket.created`. Can come any number of times; a resolved ticket reopens when its requester replies.',
    ].join('\n\n'),
    example: exampleTicket({ status: 'pending', last_message_at: '2026-10-19T09:40:00.000Z', updated_at: '2026-10-19T09:40:00.000Z' }),
  },
  'support_ticket.message_received': {
    schema: 'SupportTicketSummary',
    summary: 'A support ticket has a new message',
    description: [
      'Fires for each message the customer or BitoCard adds to one of your tickets. Read it with `GET /v1/support/tickets/{id}`; the text is never in the event.',
      'Does not fire for your own messages.',
      'Comes after `support_ticket.created`. Often comes with `support_ticket.updated` when the message reopens the ticket.',
    ].join('\n\n'),
    example: exampleTicket({ last_message_at: '2026-10-19T10:05:00.000Z', updated_at: '2026-10-19T10:05:00.000Z' }),
  },
  'resale_order.created': {
    schema: 'ResaleOrder',
    summary: 'A customer bought on your Resale shop',
    description: [
      'Fires once when a customer buys a resale listing on one of your stores: the total is locked in their store wallet (`status: locked`) and the supplier has until `accept_by` to accept. Nothing is in your earnings yet.',
      'Does not fire for orders on BitoCard Shop itself, or for anything that only reaches the checkout.',
      'Comes first. `resale_order.updated` follows for each change, often straight away when the supplier accepts orders automatically.',
    ].join('\n\n'),
    example: exampleResaleOrder(),
  },
  'resale_order.updated': {
    schema: 'ResaleOrder',
    summary: 'A resale order changed',
    description: [
      'Fires each time an order on your Resale shops changes: accepted (`paid`), declined, cancelled or not accepted in time (`lapsed`, the buyer’s money unlocked), shipped (`sent`, with the courier and tracking), reported delivered, disputed, completed (`released`, with `reseller_fee` and `earnings`), refunded or partly refunded.',
      'Does not fire for messages in the order’s threads: read them with `GET /v1/resale/orders/{id}/messages`. The buyer’s details are never in the event.',
      'Comes after `resale_order.created`, any number of times; compare `updated_at` (events can arrive out of order) and read the order to be sure.',
    ].join('\n\n'),
    example: exampleResaleOrder({ status: 'released', courier: 'GIG Logistics', tracking_number: 'GIG123456789', tracking_url: 'https://giglogistics.com/track/GIG123456789', delivered_at: '2026-10-28T15:30:00.000Z', reseller_fee: 500000, earnings: 9500000, accepted_at: '2026-10-26T10:02:00.000Z', updated_at: '2026-10-29T08:00:00.000Z' }),
  },
  'gift.created': {
    schema: 'GiftSummary',
    summary: 'A gift was made',
    description: [
      'Fires once when a gift is made: by you for one of your customers (`POST /v1/gifts`, `source: api`, its cost held from your wallet), or by a customer of your hosted store from their store wallet (`source: store`).',
      'The link is never in the event: read it with `GET /v1/gifts/{id}` (your own gifts only) and give it to your customer.',
      'Does not fire for a `preview`, which makes nothing, nor for gifts on BitoCard’s own store.',
      'Nothing comes before it. Followed by `gift.claimed`, or by one of `gift.expired`, `gift.cancelled` and `gift.failed`.',
    ].join('\n\n'),
    example: exampleGift(),
  },
  'gift.claimed': {
    schema: 'GiftSummary',
    summary: 'A gift was claimed and delivered',
    description: [
      'Fires once when the claim’s order is delivered. For your own gifts, `claimed_by` says who claimed it (the number in full, an email masked) and `order_id` is the order: its cost was taken from your wallet as for any order, and the gift’s hold went back.',
      'Does not fire while the order is still on its way (`claiming`), nor for a claim whose order failed: the gift reopens then, and ends `failed` after its third failed claim.',
      'Comes after `gift.created`. Nothing follows it.',
    ].join('\n\n'),
    example: exampleGift({ status: 'claimed', claimed_at: '2026-12-02T14:05:00.000Z', claimed_by: { phone: '+2348031234567', email: null }, order_id: '3d8b0f25-6c4e-4a7b-9f2d-1e0c8b6a4f32', updated_at: '2026-12-02T14:05:00.000Z' }),
  },
  'gift.failed': {
    schema: 'GiftSummary',
    summary: 'A gift could not be delivered',
    description: [
      'Fires once when a gift ends because its claims failed three times, or (your own gifts) because your wallet no longer covered it after a failed claim. Everything held for it is back in your wallet (or the sender’s store wallet).',
      'Does not fire for each failed claim: the gift reopens after the first and second, with `claim_failures` and `failure_reason` updated.',
      'Comes after `gift.created`. Nothing follows it.',
    ].join('\n\n'),
    example: exampleGift({ status: 'failed', claim_failures: 3, failure_reason: 'The gift could not be delivered.', updated_at: '2026-12-03T10:00:00.000Z' }),
  },
  'gift.expired': {
    schema: 'GiftSummary',
    summary: 'A gift was not claimed in time',
    description: [
      'Fires once when an open gift reaches `expires_at` without being claimed (checked hourly). Everything held for it is back in your wallet (or the sender’s store wallet), and its link stops working.',
      'Does not fire for a gift being claimed at that moment (`claiming`): its order decides, and it ends `claimed` or reopens.',
      'Comes after `gift.created`. Nothing follows it.',
    ].join('\n\n'),
    example: exampleGift({ status: 'expired', updated_at: '2026-12-31T09:23:00.000Z' }),
  },
  'gift.cancelled': {
    schema: 'GiftSummary',
    summary: 'A gift was cancelled',
    description: [
      'Fires once when an open gift is cancelled: by you (`POST /v1/gifts/{id}/cancel`), by the store customer who sent it, or by BitoCard. Everything held for it is back where it came from, and its link stops working.',
      'Does not fire for a gift being claimed (`claiming`), which cannot be cancelled.',
      'Comes after `gift.created`. Nothing follows it.',
    ].join('\n\n'),
    example: exampleGift({ status: 'cancelled', updated_at: '2026-12-01T12:00:00.000Z' }),
  },
  'cardholder.updated': {
    schema: 'Cardholder',
    summary: 'Your business’s card set-up changed',
    description: [
      'Fires when our card partner decides your business’s set-up (`approved` or `rejected`), or BitoCard suspends or restores cards on your account.',
      'Does not fire for setting it up again while it is unchanged, nor for anything about your store customers’ cards.',
      'Comes after `POST /v1/cards/cardholder`. Once `approved`, cards can be made (`card.created`).',
    ].join('\n\n'),
    example: exampleCardholder(),
  },
  'card.created': {
    schema: 'Card',
    summary: 'A card is ready',
    description: [
      'Fires once when our card partner confirms a card you asked for (`POST /v1/cards`): it is `active` and can be loaded.',
      'Does not fire for a `preview`, nor for a card the partner refused: that is `card.updated` with status `failed`, its fee back in your earnings.',
      'Nothing comes before it. Followed by `card.funded`, `card_transaction.created`, `card.updated` and finally `card.terminated`.',
    ].join('\n\n'),
    example: exampleCard({ balance: 0 }),
  },
  'card.updated': {
    schema: 'Card',
    summary: 'A card changed',
    description: [
      'Fires when a card is frozen or unfrozen (by you or BitoCard; `frozen_by` says which), starts closing, or fails to be made.',
      'Does not fire for balance changes, which come with `card.funded`, `card.unloaded` and `card_transaction.created`, nor for a card closing for good (`card.terminated`).',
      'Comes after `card.created` (or, for `failed`, after nothing). Can be followed by more `card.updated` events and `card.terminated`.',
    ].join('\n\n'),
    example: exampleCard({ status: 'frozen', frozen_by: 'you', updated_at: '2026-12-16T11:00:00.000Z' }),
  },
  'card.terminated': {
    schema: 'Card',
    summary: 'A card was closed',
    description: [
      'Fires once when a card is closed for good: by you (`POST /v1/cards/{id}/terminate`), by BitoCard or by our card partner. Any balance goes back to your US dollar earnings (`card.unloaded`, kind `termination_refund`).',
      'Does not fire while it is still `terminating` (waiting for payments to settle).',
      'Comes after `card.created`. Nothing follows but the balance’s `card.unloaded`.',
    ].join('\n\n'),
    example: exampleCard({ status: 'terminated', balance: 0, terminated_at: '2026-12-20T09:00:00.000Z', updated_at: '2026-12-20T09:00:00.000Z' }),
  },
  'card.funded': {
    schema: 'CardMovement',
    summary: 'A load settled',
    description: [
      'Fires once a load (`POST /v1/cards/{id}/fund`) settles: `succeeded` (on the card) or `failed` (the money is back in your earnings).',
      'Does not fire for a `preview`, nor while a load is still on its way. It fires whether the load settled at once (in the request’s own answer) or later, so you can rely on it alone.',
      'Comes after `card.created`.',
    ].join('\n\n'),
    example: exampleCardMovement(),
  },
  'card.unloaded': {
    schema: 'CardMovement',
    summary: 'Money came off a card',
    description: [
      'Fires once money moved off a card settles into your earnings: an unload you asked for (`kind: unload`) or the balance returned when a card closed (`kind: termination_refund`).',
      'Does not fire for a `preview`, nor while an unload is still on its way.',
      'Comes after `card.funded`, and for a closed card around `card.terminated`.',
    ].join('\n\n'),
    example: exampleCardMovement({ kind: 'unload', amount: 2000, fee: 0, wallet: { amount: 3240000, currency: 'NGN' } }),
  },
  'card_transaction.created': {
    schema: 'CardTransaction',
    summary: 'A payment was made on a card',
    description: [
      'Fires for each payment step our card partner reports: a payment held (`authorisation`), settled, reversed or refunded, a decline (with `decline_reason`), or the partner’s fee.',
      'Does not fire for loads and unloads (`card.funded`, `card.unloaded`). A settlement or reversal is a new transaction of its own.',
      'Comes after `card.created`. Order is not guaranteed: compare `created_at`.',
    ].join('\n\n'),
    example: exampleCardTransaction(),
  },
};

const exampleEventIds: Record<EventType, string> = {
  'order.completed': '1d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5a',
  'order.failed': '2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b',
  'order.refunded': '3f4a5b6c-7d8e-4f9a-8b1c-2d3e4f5a6b7c',
  'top_up.succeeded': '4a5b6c7d-8e9f-4a0b-9c2d-3e4f5a6b7c8d',
  'top_up.failed': '5b6c7d8e-9f0a-4b1c-8d3e-4f5a6b7c8d9e',
  'payout.paid': '6c7d8e9f-0a1b-4c2d-9e4f-5a6b7c8d9e0f',
  'payout.failed': '7d8e9f0a-1b2c-4d3e-8f5a-6b7c8d9e0f1a',
  'customer_verification.approved': '8e9f0a1b-2c3d-4e5f-9a6b-7c8d9e0f1a2b',
  'customer_verification.declined': '9f0a1b2c-3d4e-4f5a-8b7c-8d9e0f1a2b3c',
  'vpn_subscription.updated': '5c03b4c5-d6e7-4f8a-9b9c-1d2e3f4a5b6c',
  'dispute.opened': 'e5f6a7b8-c9d0-4e1f-8a2b-4c5d6e7f8a9b',
  'dispute.message_received': 'f6a7b8c9-d0e1-4f2a-9b3c-5d6e7f8a9b0c',
  'dispute.escalated': '07b8c9d0-e1f2-4a3b-8c4d-6e7f8a9b0c1d',
  'dispute.returned': '18c9d0e1-f2a3-4b4c-9d5e-7f8a9b0c1d2e',
  'dispute.contested': '29d0e1f2-a3b4-4c5d-8e6f-8a9b0c1d2e3f',
  'dispute.resolved': '3ae1f2a3-b4c5-4d6e-9f7a-9b0c1d2e3f4a',
  'support_ticket.created': '4bf2a3b4-c5d6-4e7f-8a8b-0c1d2e3f4a6c',
  'support_ticket.updated': '5c03b4c5-d6e7-4f8a-9b9c-1d2e3f4a5b7d',
  'support_ticket.message_received': '6d14c5d6-e7f8-4a9b-8cad-2e3f4a5b6c8e',
  'resale_order.created': '7e25d6e7-f8a9-4b0c-9dbe-3f4a5b6c7d9f',
  'resale_order.updated': '8f36e7f8-a9b0-4c1d-8ecf-4a5b6c7d8e0a',
  'gift.created': '9a47f8a9-b0c1-4d2e-9fd0-5b6c7d8e9f1b',
  'gift.claimed': 'ab58a9b0-c1d2-4e3f-8ae1-6c7d8e9f0a2c',
  'gift.failed': 'bc69b0c1-d2e3-4f4a-9bf2-7d8e9f0a1b3d',
  'gift.expired': 'cd7ac1d2-e3f4-4a5b-8c03-8e9f0a1b2c4e',
  'gift.cancelled': 'de8bd2e3-f4a5-4b6c-9d14-9f0a1b2c3d5f',
  'cardholder.updated': 'ef9ce3f4-a5b6-4c7d-8e25-0a1b2c3d4e6a',
  'card.created': 'f0adf4a5-b6c7-4d8e-9f36-1b2c3d4e5f7b',
  'card.updated': '01bea5b6-c7d8-4e9f-8a47-2c3d4e5f6a8c',
  'card.terminated': '12cfb6c7-d8e9-4fa0-9b58-3d4e5f6a7b9d',
  'card.funded': '23d0c7d8-e9fa-4ab1-8c69-4e5f6a7b8cae',
  'card.unloaded': '34e1d8e9-faab-4bc2-9d7a-5f6a7b8c9dbf',
  'card_transaction.created': '45f2e9fa-abbc-4cd3-8e8b-6a7b8c9d0ec0',
};

const exampleTime = (object: object) => {
  const times = object as { updated_at?: string; completed_at?: string; decided_at?: string; created_at?: string };
  return times.updated_at ?? times.completed_at ?? times.decided_at ?? times.created_at;
};

function envelope(type: EventType): Schema {
  return {
    type: 'object',
    title: `${type} event`,
    required: ['id', 'object', 'type', 'api_version', 'mode', 'created_at', 'data'],
    properties: {
      id: str('Unique event ID. Deliveries can repeat: ignore IDs you have already handled.', { format: 'uuid' }),
      object: str('Always `event`.', { const: 'event' }),
      type: str('The event type.', { const: type }),
      api_version: str('Payload version. Adding fields keeps the version; removing or renaming one needs a new version.', { const: eventApiVersion }),
      mode,
      created_at: time('When the event happened.'),
      data: { type: 'object', required: ['object'], properties: { object: { $ref: `#/components/schemas/${eventDocs[type].schema}` } } },
    },
  };
}

const headers = [
  { name: signatureHeader, description: `\`t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" keyed with your endpoint secret>\`. During a secret rotation there are two \`v1\` values; accept either. Reject timestamps more than ${signatureToleranceSeconds} seconds from now.`, example: signatureValue([signatureTestVector.secret], signatureTestVector.timestamp, signatureTestVector.body) },
  { name: 'BitoCard-Event-Id', description: 'The event ID (also in the body).', example: exampleEventIds['order.completed'] },
  { name: 'BitoCard-Event-Type', description: 'The event type (also in the body).', example: 'order.completed' },
  { name: 'BitoCard-Delivery-Attempt', description: 'Which attempt this is for this endpoint, starting at 1.', example: '1' },
].map(header => ({ in: 'header', required: true, name: header.name, description: header.description, schema: { type: 'string' }, example: header.example }));

/** Adds the webhook events to the OpenAPI document (which becomes OpenAPI 3.1, where `webhooks` exists). */
export function addWebhooks<T extends { openapi: string; components?: { schemas?: Record<string, unknown> } }>(document: T) {
  const schemas: Record<string, unknown> = { ...(document.components?.schemas ?? {}), ...eventObjectSchemas };
  const webhooks: Record<string, unknown> = {};
  for (const type of eventTypes) {
    const name = `${type.replace(/(^|[._])(\w)/g, (_m, _sep: string, char: string) => char.toUpperCase())}Event`;
    schemas[name] = envelope(type);
    const doc = eventDocs[type];
    webhooks[type] = {
      post: {
        operationId: `webhook_${type.replace('.', '_')}`,
        summary: doc.summary,
        description: doc.description,
        tags: ['Webhook events'],
        parameters: headers,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: `#/components/schemas/${name}` },
              example: { id: exampleEventIds[type], object: 'event', type, api_version: eventApiVersion, mode: 'live', created_at: exampleTime(doc.example), data: { object: doc.example } },
            },
          },
        },
        responses: {
          '2XX': { description: 'Received. Reply within 10 seconds, before doing any slow work; anything else (including redirects) is retried.' },
        },
      },
    };
  }
  return { ...document, openapi: '3.1.0', components: { ...document.components, schemas }, webhooks };
}

/**
 * Leaves the other product's event types out of a finished document (docs/UDOZO_SPINOFF_PLAN.md): their webhooks and
 * envelopes, and their names wherever the document lists event types (enums, the event envelope's `oneOf`).
 */
export function withoutOtherEvents<T extends { components?: { schemas?: Record<string, unknown> }; webhooks?: Record<string, unknown> }>(document: T, product: Product): T {
  const own = new Set<string>(eventTypesFor(product));
  const others = eventTypes.filter(type => !own.has(type));
  if (others.length === 0) return document;
  const other = new Set<string>(others);
  const envelopes = new Set(others.map(type => `#/components/schemas/${type.replace(/(^|[._])(\w)/g, (_m, _sep: string, char: string) => char.toUpperCase())}Event`));
  const prune = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.filter(item => !(typeof item === 'string' && other.has(item)) && !(isObject(item) && typeof item.$ref === 'string' && envelopes.has(item.$ref))).map(prune);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, prune(item)]));
  };
  const pruned = prune(document) as T;
  for (const type of others) delete pruned.webhooks?.[type];
  for (const ref of envelopes) delete pruned.components?.schemas?.[ref.slice('#/components/schemas/'.length)];
  return pruned;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
