// Gifts in the app: their links open the app's own screens (the sender's gifts, Send a gift, one gift, and a gift's
// claim link), sign-in goes back only to the app's own paths, and the words and rules the screens share.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appLink, incomingRoute, safeNext } from '../src/lib/links.ts';
import { claimsOf, claimStep, expiryChoices, giftMessageProblem, giftShareText, giftTitle, keepChecking } from '../src/lib/gifts.ts';

const token = 'bcg_Xk3pQ9vL2mN7rT4wY8zA1b';

test('gift links open the app’s gift screens', () => {
  assert.equal(appLink('/account/gifts'), '/gifts');
  assert.equal(appLink('/account/gifts/new'), '/gifts/new');
  // What bitocard.com's Send as a gift chose comes along; anything else in the address does not.
  assert.deepEqual(appLink('/account/gifts/new?card=gift_cards:US:amazon:usd'), { pathname: '/gifts/new', params: { card: 'gift_cards:US:amazon:usd' } });
  assert.deepEqual(appLink('/account/gifts/new?kind=data&product=p1&utm_source=x'), { pathname: '/gifts/new', params: { kind: 'data', product: 'p1' } });
  assert.deepEqual(appLink('/account/gifts/g-1'), { pathname: '/gifts/[id]', params: { id: 'g-1' } });
  assert.deepEqual(appLink(`/g/${token}`), { pathname: '/g/[token]', params: { token } });
  assert.equal(incomingRoute(`https://bitocard.com/g/${token}`), `/g/${token}`);
  assert.equal(appLink('/g/not-a-token'), null, 'only a real token is claimed');
});

test('signing in goes back only to the app’s own paths', () => {
  assert.equal(safeNext(`/g/${token}`), `/g/${token}`);
  assert.equal(safeNext('//evil.example/x'), '/');
  assert.equal(safeNext('https://evil.example'), '/');
  assert.equal(safeNext(undefined), '/');
});

test('what a gift is called, what is shared, and what claiming asks', () => {
  assert.equal(giftTitle({ kind: 'airtime', network: 'mtn' }), 'MTN airtime');
  assert.equal(giftTitle({ kind: 'airtime', network: null }), 'Airtime (any network)');
  assert.equal(giftTitle({ kind: 'data', network: 'mtn', product_name: 'MTN 1GB 30 days' }), 'MTN 1GB 30 days');
  assert.equal(giftTitle({ kind: 'gift_card', network: 'amazon', product: { name: 'Amazon US' } }), 'Amazon US');
  const text = giftShareText({ kind: 'airtime', network: 'mtn', product_name: null, url: `https://bitocard.com/g/${token}`, message: 'Happy birthday!' }, '₦2,000');
  assert.equal(text, `Happy birthday!\n\nI sent you a gift: ₦2,000 MTN airtime. Claim it here: https://bitocard.com/g/${token}`);

  const open = { kind: 'airtime', visibility: 'public', status: 'open', needs_funds: false } as const;
  assert.equal(claimStep(open, false), 'phone');
  assert.equal(claimStep({ ...open, kind: 'gift_card' }, false), 'email');
  assert.equal(claimStep({ ...open, visibility: 'private' }, false), 'sign_in');
  assert.equal(claimStep({ ...open, visibility: 'private' }, true), 'phone');
  assert.equal(claimStep({ ...open, needs_funds: true }, false), 'waiting');
  assert.equal(claimStep({ ...open, status: 'claimed' }, false), null);
  assert.equal(keepChecking({ status: 'claiming' }), true);
  assert.equal(keepChecking({ status: 'claimed' }), false);

  assert.deepEqual(expiryChoices(30), [1, 3, 7, 14, 30]);
  assert.equal(giftMessageProblem('See www.example.com'), 'A gift message cannot hold links.');
  assert.equal(giftMessageProblem('Call 0803 123 4567'), 'A gift message cannot hold phone numbers or codes.');
  assert.equal(giftMessageProblem('Happy birthday!'), null);
});

test('a giveaway: how many people is a whole number from 1; one with every place taken asks nothing', () => {
  assert.deepEqual(['', '1', '25', '0', '2.5', 'ten', '123456'].map(claimsOf), [1, 1, 25, null, null, null, null]);
  const open = { kind: 'airtime' as const, visibility: 'public' as const, status: 'open' as const, needs_funds: false };
  assert.equal(claimStep({ ...open, giveaway: { claims: 10, left: 3, delivered: 7, per_claim: 100_000 } }, false), 'phone');
  assert.equal(claimStep({ ...open, giveaway: { claims: 10, left: 0, delivered: 9, per_claim: 100_000 } }, false), null);
});
