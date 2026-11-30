// Play's install referrer carries the code from bitocard.com's `/r/<code>` page; anything else is no code.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { referralFromInstall } from '../src/lib/referrals.ts';

test('the code Play passed with the install is read, upper-cased', () => {
  assert.equal(referralFromInstall('ref=359ch6bk'), '359CH6BK');
  assert.equal(referralFromInstall('utm_source=bitocard&ref=ABCD2345'), 'ABCD2345');
});

test('organic installs, empty and malformed referrers give no code', () => {
  assert.equal(referralFromInstall('utm_source=google-play&utm_medium=organic'), null);
  assert.equal(referralFromInstall(''), null);
  assert.equal(referralFromInstall(null), null);
  assert.equal(referralFromInstall('ref=<script>'), null);
  assert.equal(referralFromInstall('ref=a'), null);
});
