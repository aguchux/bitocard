// When the app locks itself: after the chosen minutes (two by default) without use or away; sooner, it stays open.
// A phone with a screen lock (and the PIN kept behind it) unlocks with the phone; otherwise with the PIN.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultLockMinutes, lockDue, readLockMinutes, unlockMethod } from '../src/lib/app-lock.ts';

test('two minutes unless the customer chose 1, 5 or 10', () => {
  assert.equal(defaultLockMinutes, 2);
  assert.equal(readLockMinutes(null), 2);
  assert.equal(readLockMinutes('5'), 5);
  assert.equal(readLockMinutes('7'), 2);
  assert.equal(readLockMinutes('junk'), 2);
});

test('locked only once the minutes have passed; never seen, or a time in the future, is locked', () => {
  const now = 10_000_000;
  assert.equal(lockDue(now - 119_000, now, 2), false);
  assert.equal(lockDue(now - 120_000, now, 2), true);
  assert.equal(lockDue(now - 4 * 60_000, now, 5), false);
  assert.equal(lockDue(null, now, 2), true);
  assert.equal(lockDue(now + 60_000, now, 2), true);
});

test("the phone's lock when it has one and keeps the PIN, else the PIN", () => {
  assert.equal(unlockMethod(true, true), 'device');
  assert.equal(unlockMethod(true, false), 'pin');
  assert.equal(unlockMethod(false, false), 'pin');
});
