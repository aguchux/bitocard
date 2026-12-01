import { eventObjectSchemas, exampleGift } from '../../webhooks/openapi.js';
import { constant, int, list, listExample, nullableStr, objectSchema, ref, type Schema, str, time } from '../schema.js';
import type { DocsArea } from './index.js';

/** The gift's own fields: defined once with the webhook events (`GiftSummary`), which carry the same object without its link. */
const summaryFields = (eventObjectSchemas.GiftSummary as { properties: Record<string, Schema> }).properties;

const Gift = objectSchema(
  'Gift',
  { ...summaryFields, url: nullableStr('Your own gifts: the link to give your customer, on your published store (else on bitocard.com under your store’s name). Treat it like a code: whoever has it can claim the gift. Null for your store customers’ gifts.') },
  'A gift: airtime, data or a gift card given by its link.',
);

const GiftPreview = objectSchema('GiftPreview', {
  object: constant('gift_preview'),
  amount: int('What would be held from your wallet, in minor units of `currency`: what its order may cost you (wholesale and tax, plus the market’s cushion for gift cards).'),
  currency: str('Your wallet’s currency.'),
  face_value: int('The value given, in minor units of `face_currency`.'),
  face_currency: str('The currency of the value.'),
  expires_at: time('When it would end if nobody claims it.'),
  terms_version: str('The gift terms in force.'),
});

const link = { url: 'https://acme.bitocard.com/g/bcg_Xk3pQ9vL2mN7rT4wY8zA1b' };
const own = { ...exampleGift(), ...link };
const fromStore = {
  ...exampleGift({ id: '1d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5b', number: 'G-000124', source: 'store', kind: 'gift_card', network: 'amazon', customer_reference: null, product_name: 'Amazon US', face_value: 2500, face_currency: 'USD', locked: 4200000, product_id: '2b7e9d1c-4a3f-4e8b-9c6d-5f0a1b2c3d4e' }),
  url: null,
};

export const giftsDocs: DocsArea = {
  schemas: { Gift, GiftPreview },
  responses: {
    'POST /v1/gifts': {
      status: 201,
      description: 'The gift, with its link (or, with `preview`, what would be held: `GiftPreview`).',
      schema: { anyOf: [ref('Gift'), ref('GiftPreview')] },
      example: own,
    },
    'GET /v1/gifts': { status: 200, description: 'Gifts sold through you in this mode, newest first.', schema: list(ref('Gift')), example: listExample([own, fromStore]) },
    'GET /v1/gifts/{id}': { status: 200, description: 'The gift.', schema: 'Gift', example: own },
    'POST /v1/gifts/{id}/cancel': { status: 200, description: 'The gift, now cancelled: its hold is back in your wallet.', schema: 'Gift', example: { ...own, status: 'cancelled', updated_at: '2026-12-01T12:00:00.000Z' } },
  },
};
