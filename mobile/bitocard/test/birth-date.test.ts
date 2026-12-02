import { test } from 'node:test';
import assert from 'node:assert/strict';
import { birthDateProblem } from '../src/lib/birth-date.ts';

test('a date of birth must be a real YYYY-MM-DD date, 18 or older', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  assert.equal(birthDateProblem('1990-04-21', now), null);
  assert.equal(birthDateProblem('2008-12-02', now), null, 'eighteen today');
  assert.match(birthDateProblem('2008-12-03', now) ?? '', /18 or older/);
  assert.match(birthDateProblem('1990-02-30', now) ?? '', /YYYY-MM-DD/);
  assert.match(birthDateProblem('21/04/1990', now) ?? '', /YYYY-MM-DD/);
});
