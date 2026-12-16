// Virtual cards' rules on the phone: which cards Home slides through, where each stands, the funding fee as the API
// works it out, what an amount typed may be, the ID documents per country and each line of a card's activity.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { activityLine, cardState, expiry, fundingFee, fundingFeeText, groupNumber, idTypes, moveProblem, offersCards, openCards, type CardProgram, type CardSummary, type VirtualCard } from '../src/lib/cards.ts';
import { appLink } from '../src/lib/links.ts';
import { formatMoney } from '../src/lib/money.ts';

const usd = (cents: number) => formatMoney(cents, 'USD');
const program: CardProgram = {
  object: 'card_program',
  mode: 'test',
  brand: 'visa',
  currency: 'USD',
  max_cards_per_holder: 3,
  min_load: 500,
  max_balance: 100_000,
  daily_load: 200_000,
  monthly_load: 1_000_000,
  fees: { creation: 200, funding_bps: 150, funding_min: 100, monthly: 0, unload: 0 },
};
const card = (over: Partial<VirtualCard> = {}): VirtualCard => ({
  object: 'card',
  id: 'c1',
  status: 'active',
  status_reason: null,
  brand: 'visa',
  last4: '4242',
  exp_month: 3,
  exp_year: 2029,
  label: null,
  currency: 'USD',
  balance: 2_000,
  pending: 0,
  loading: 0,
  frozen_by: null,
  can_freeze: true,
  can_unfreeze: false,
  can_reveal: true,
  can_terminate: true,
  can_fund: true,
  can_unload: true,
  can_archive: false,
  archived: false,
  created_at: '2026-12-16T09:00:00Z',
  terminated_at: null,
  ...over,
});
const summary = (over: Partial<CardSummary> = {}): CardSummary => ({ object: 'card_summary', available: true, reason: null, reason_text: null, program, cardholder: null, cards: [], cards_left: 3, archived_count: 0, ...over });

test('Home slides through open cards only, and offers Get a card where cards are offered or held', () => {
  const cards = [card(), card({ id: 'c2', status: 'terminated' }), card({ id: 'c3', status: 'failed' }), card({ id: 'c4', archived: true }), card({ id: 'c5', status: 'creating' })];
  assert.deepEqual(openCards(summary({ cards })).map(item => item.id), ['c1', 'c5']);
  assert.equal(offersCards(undefined), false);
  assert.equal(offersCards(summary({ available: false, reason: 'cards_not_offered' })), false);
  // A holder whose market closed keeps seeing their cards.
  assert.equal(offersCards(summary({ available: false, cards: [card()] })), true);
  assert.equal(offersCards(summary()), true);
});

test('where a card stands, its expiry and a revealed number in fours', () => {
  assert.deepEqual(cardState(card({ status: 'frozen', frozen_by: 'bitocard' })), { label: 'Frozen by BitoCard', tone: 'warn' });
  assert.equal(cardState(card({ status: 'creating' })).label, 'Being made');
  assert.equal(expiry(card()), '03/29');
  assert.equal(expiry(card({ exp_month: null, exp_year: null })), '••/••');
  assert.equal(groupNumber('4242424242424242'), '4242 4242 4242 4242');
});

test('the funding fee is rounded up and never below its minimum, as the API takes it', () => {
  assert.equal(fundingFee(program, 5_000), 100);
  assert.equal(fundingFee(program, 10_001), 151);
  assert.equal(fundingFeeText(program, usd), '1.5% (at least $1.00)');
  assert.equal(fundingFeeText({ ...program, fees: { ...program.fees, funding_bps: 0, funding_min: 0 } }, usd), 'Free');
});

test('loads keep to the smallest load and the most a card holds; unloads to its balance', () => {
  assert.equal(moveProblem(null, 'fund', card(), program, usd), 'Enter an amount.');
  assert.equal(moveProblem(400, 'fund', card(), program, usd), 'The smallest load is $5.00.');
  assert.equal(moveProblem(99_000, 'fund', card({ loading: 500 }), program, usd), 'A card can hold up to $1,000.00. You can add up to $975.00.');
  assert.equal(moveProblem(5_000, 'fund', card(), program, usd), null);
  assert.equal(moveProblem(2_001, 'unload', card(), program, usd), 'The card holds $20.00.');
  assert.equal(moveProblem(2_000, 'unload', card(), program, usd), null);
});

test('Nigeria takes the BVN first; elsewhere a national ID', () => {
  assert.equal(idTypes('NG')[0]!.key, 'bvn');
  assert.equal(idTypes('GH')[0]!.key, 'national_id');
});

test('each activity line says what it was, with its sign and a note', () => {
  const money = { object: 'card_movement' as const, id: 'm1', status: 'succeeded' as const, amount: 5_000, currency: 'USD' as const, fee: 100, wallet: { amount: 7_650_000, currency: 'NGN' }, failure_reason: null, created_at: '' };
  assert.deepEqual(activityLine({ ...money, kind: 'fund' }, formatMoney), { title: 'Added from NGN wallet', amount: '+$50.00', note: null, tone: 'good' });
  assert.equal(activityLine({ ...money, kind: 'fund', status: 'failed' }, formatMoney).note, 'Not done, nothing was taken');
  const spend = { object: 'card_transaction' as const, id: 't1', status: 'pending', amount: 300, currency: 'USD' as const, merchant: { name: 'Netflix', country: 'US', amount: 280, currency: 'EUR' }, decline_reason: null, created_at: '' };
  assert.deepEqual(activityLine({ ...spend, kind: 'authorisation' }, formatMoney), { title: 'Netflix', amount: '−$3.00', note: 'Pending · €2.80', tone: 'warn' });
  assert.equal(activityLine({ ...spend, kind: 'decline', decline_reason: 'Insufficient balance on the card.' }, formatMoney).note, 'Declined: Insufficient balance on the card');
});

test('card notices open the card screens', () => {
  assert.deepEqual(appLink('/account/cards/c-1'), { pathname: '/cards/[id]', params: { id: 'c-1' } });
  assert.equal(appLink('/account/cards'), '/cards');
});
