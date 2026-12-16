import { exampleCard, exampleCardholder, exampleCardMovement, exampleCardTransaction } from '../../webhooks/openapi.js';
import { array, bool, constant, int, list, listExample, nullable, nullableInt, nullableStr, objectSchema, oneOf, ref, shape, str, time, uuid } from '../schema.js';
import type { DocsArea } from './index.js';

/** Your business's virtual cards (`/v1/cards`). Card, Cardholder, CardMovement and CardTransaction are the webhook events' objects. */

const cents = (what: string) => int(`${what}, in US cents.`);

const ProgramTerms = objectSchema('CardProgramTerms', {
  object: constant('card_program'),
  country: str('Your market, ISO 3166 alpha-2.'),
  mode: oneOf('`test` (sandbox) or `live`.', ['test', 'live']),
  enabled: bool('Whether cards are offered in your market.'),
  brand: str('The card network, for example `visa`.'),
  currency: constant('USD'),
  max_cards_per_holder: int('How many open cards your business may have at once.'),
  min_load: cents('The smallest load'),
  max_balance: cents('The most a card may hold'),
  daily_load: cents('The most that may be loaded onto a card in a day'),
  monthly_load: cents('The most that may be loaded onto a card in a month'),
  fees: shape({
    creation: cents('BitoCard’s fee to make a card'),
    funding_bps: int('BitoCard’s fee on each load, in basis points of the amount.'),
    funding_min: cents('The least funding fee'),
    monthly: cents('A monthly fee per card'),
    unload: cents('BitoCard’s fee to move money off a card'),
  }, 'BitoCard’s fees.'),
  decline_limit: int('Declines in a row after which a card is frozen for your protection.'),
  new_holders: shape({ daily_load: cents('Daily load limit while new'), max_balance: cents('Balance limit while new') }, 'Lower limits while a cardholder is new.'),
  holder_daily_loads: int('Loads a day across your cards.'),
  blocked_mccs: array(str('A merchant category code.'), 'Merchant categories where cards cannot be used.'),
}, 'The terms cards are offered on in your market.');

const unavailable = ['not_enabled', 'country_required', 'kyb_required', 'account_not_active', 'cards_not_offered', 'issuer_not_configured', 'issuer_in_sandbox', 'issuer_adapter_not_built'];

const BusinessCardProgram = objectSchema('BusinessCardProgram', {
  object: constant('business_card_program'),
  mode: oneOf('`test` (sandbox) or `live`.', ['test', 'live']),
  available: bool('Whether your business can make cards now.'),
  reason: { type: ['string', 'null'], enum: [...unavailable, null], description: 'Why not, when it cannot: `not_enabled` (ask BitoCard to switch business cards on for you), `kyb_required` (live cards need a business account whose business check passed), `account_not_active`, `cards_not_offered` in your market, or cards being unavailable for a while.' },
  reason_text: nullableStr('The reason in words to show your team.'),
  program: nullable(ref('CardProgramTerms')),
  cardholder: nullable(ref('Cardholder')),
  cards_left: int('How many more cards your business can make now.'),
});

const wallet = shape({ amount: int('In minor units of `currency`.'), currency: str('Your earnings’ currency (your country’s, or `USD`).') }, 'What your earnings pay or receive.');

const CardQuote = objectSchema('CardQuote', { object: constant('card_quote'), fee: cents('BitoCard’s creation fee'), currency: constant('USD'), wallet, rate: nullableStr('The exchange rate used, when your earnings are not in US dollars.') });
const CardLoadQuote = objectSchema('CardLoadQuote', { object: constant('card_load_quote'), card_id: uuid('The card.'), amount: cents('Onto the card'), fee: cents('BitoCard’s funding fee'), total: cents('Amount plus fee'), currency: constant('USD'), wallet, rate: nullableStr('The exchange rate used.') });
const CardUnloadQuote = objectSchema('CardUnloadQuote', { object: constant('card_unload_quote'), card_id: uuid('The card.'), amount: cents('Off the card'), fee: cents('BitoCard’s unload fee'), currency: constant('USD'), wallet, rate: nullableStr('The exchange rate used.') });
const CardLoad = objectSchema('CardLoad', { object: constant('card_load'), movement: ref('CardMovement'), card: ref('Card') });
const CardUnload = objectSchema('CardUnload', { object: constant('card_unload'), movement: ref('CardMovement'), card: ref('Card') });
const CardSimulation = objectSchema('CardSimulation', { object: constant('card_simulation'), transaction_id: nullableStr('The transaction it made, if any.', { format: 'uuid' }), card: ref('Card') });
const CardReveal = objectSchema('CardReveal', {
  object: constant('card_reveal'),
  card_id: uuid('The card.'),
  kind: oneOf('`secure_view_url`: open `url` to see the details on our card partner’s page; `sandbox`: made-up details (test mode only).', ['secure_view_url', 'sandbox']),
  url: nullableStr('The short-lived page showing the details.'),
  number: nullableStr('Sandbox only.'),
  cvv: nullableStr('Sandbox only.'),
  exp_month: nullableInt('Sandbox only.'),
  exp_year: nullableInt('Sandbox only.'),
  expires_at: time('When the link or details stop working.'),
});

const activity = { anyOf: [ref('CardMovement'), ref('CardTransaction')] };
const card = exampleCard();
const pendingHolder = exampleCardholder({ status: 'pending', updated_at: '2026-12-16T09:00:00.000Z' });
const program = {
  object: 'business_card_program',
  mode: 'live',
  available: true,
  reason: null,
  reason_text: null,
  program: {
    object: 'card_program',
    country: 'NG',
    mode: 'live',
    enabled: true,
    brand: 'visa',
    currency: 'USD',
    max_cards_per_holder: 5,
    min_load: 500,
    max_balance: 1000000,
    daily_load: 500000,
    monthly_load: 2000000,
    fees: { creation: 300, funding_bps: 150, funding_min: 50, monthly: 0, unload: 0 },
    decline_limit: 3,
    new_holders: { daily_load: 100000, max_balance: 200000 },
    holder_daily_loads: 10,
    blocked_mccs: ['7995', '6051', '4829'],
  },
  cardholder: exampleCardholder(),
  cards_left: 4,
};
const wallets = { amount: 8238000, currency: 'NGN' };

export const cardsDocs: DocsArea = {
  schemas: { CardProgramTerms: ProgramTerms, BusinessCardProgram, CardQuote, CardLoadQuote, CardUnloadQuote, CardLoad, CardUnload, CardSimulation, CardReveal },
  responses: {
    'GET /v1/cards/program': { status: 200, description: 'Whether your business can have cards, and on what terms.', schema: 'BusinessCardProgram', example: program },
    'GET /v1/cards/cardholder': { status: 200, description: 'Your business as our card partner has it.', schema: 'Cardholder', example: exampleCardholder() },
    'POST /v1/cards/cardholder': { status: 200, description: 'Your business’s set-up: usually `approved` at once; `pending` is decided shortly (`cardholder.updated`).', schema: 'Cardholder', example: pendingHolder },
    'POST /v1/cards': { status: 201, description: 'The card, `creating` until our card partner confirms it (or, with `preview`, the fee: `CardQuote`).', schema: { anyOf: [ref('Card'), ref('CardQuote')] }, example: exampleCard({ status: 'creating', brand: null, last4: null, balance: 0 }) },
    'GET /v1/cards': { status: 200, description: 'Your business’s cards, newest first.', schema: list(ref('Card'), { has_more: bool('Always `false`: the newest 100 are listed.') }, false), example: listExample([card]) },
    'GET /v1/cards/{id}': { status: 200, description: 'The card.', schema: 'Card', example: card },
    'POST /v1/cards/{id}/fund': { status: 200, description: 'The load and the card (or, with `preview`, the quote: `CardLoadQuote`).', schema: { anyOf: [ref('CardLoad'), ref('CardLoadQuote')] }, example: { object: 'card_load', movement: exampleCardMovement(), card } },
    'POST /v1/cards/{id}/unload': {
      status: 200,
      description: 'The unload and the card (or, with `preview`, the quote: `CardUnloadQuote`).',
      schema: { anyOf: [ref('CardUnload'), ref('CardUnloadQuote')] },
      example: { object: 'card_unload', movement: exampleCardMovement({ kind: 'unload', amount: 2000, fee: 0, wallet: { amount: 3240000, currency: 'NGN' } }), card: { ...card, balance: 3000 } },
    },
    'POST /v1/cards/{id}/freeze': { status: 200, description: 'The card, frozen by you.', schema: 'Card', example: exampleCard({ status: 'frozen', frozen_by: 'you' }) },
    'POST /v1/cards/{id}/unfreeze': { status: 200, description: 'The card, active again.', schema: 'Card', example: card },
    'POST /v1/cards/{id}/terminate': { status: 200, description: 'The card, `terminating` until payments settle, then `terminated` (`card.terminated`).', schema: 'Card', example: exampleCard({ status: 'terminating' }) },
    'GET /v1/cards/{id}/transactions': { status: 200, description: 'The card’s loads, unloads and payments, newest first.', schema: list(activity, { has_more: bool('Always `false`: the newest 100 are listed.') }, false), example: listExample([exampleCardTransaction(), exampleCardMovement({ wallet: wallets })]) },
    'POST /v1/cards/{id}/simulate': { status: 200, description: 'What the simulation made, and the card.', schema: 'CardSimulation', example: { object: 'card_simulation', transaction_id: '4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f8a', card: { ...card, balance: 3800, pending: 1200 } } },
    'POST /v1/cards/{id}/reveal': {
      status: 200,
      description: 'A short-lived link to the card’s details (Seller HQ only).',
      schema: 'CardReveal',
      example: { object: 'card_reveal', card_id: card.id, kind: 'secure_view_url', url: 'https://cards.example.com/view/vt_9f8e7d6c', number: null, cvv: null, exp_month: null, exp_year: null, expires_at: '2026-12-16T10:02:00.000Z' },
    },
  },
};
