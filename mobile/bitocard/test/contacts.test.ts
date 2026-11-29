// The contact picker's rules: only the customer's own country's numbers, in E.164 for matching (as the API stores
// confirmed numbers) and the national format for the field; searched by name or digits; sent in parts of 1,000.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { contactNumbers, countryNumber, findContacts, numberBatches } from '../src/lib/contacts.ts';

test('a number of the country, written any way, becomes E.164 and national; another country\'s is left out', () => {
  for (const raw of ['0806 857 3376', '+234 806 857 3376', '2348068573376', '(0806) 857-3376', '00234 806 857 3376']) {
    assert.deepEqual(countryNumber(raw, 'NG'), { e164: '+2348068573376', national: '0806 857 3376' }, raw);
  }
  assert.equal(countryNumber('+233 24 123 4567', 'NG'), null, 'a Ghanaian number is not Nigeria\'s');
  assert.equal(countryNumber('+233 24 123 4567', 'GH')?.e164, '+233241234567');
  assert.equal(countryNumber('112', 'NG'), null);
  assert.equal(countryNumber('not a number', 'NG'), null);
});

test('contacts become one row per name and number, by name', () => {
  const list = contactNumbers(
    [
      { name: 'Zainab', phoneNumbers: [{ number: '08031234567' }, { number: '+2348031234567' }, { number: '+447700900123' }] },
      { name: 'Ada', phoneNumbers: [{ number: '0806 857 3376' }] },
      { name: null, phoneNumbers: [{ number: '07012345678' }] },
      { name: 'Empty', phoneNumbers: null },
    ],
    'NG',
  );
  assert.deepEqual(
    list.map(item => [item.name, item.e164]),
    [
      ['Ada', '+2348068573376'],
      ['No name', '+2347012345678'],
      ['Zainab', '+2348031234567'],
    ],
  );
  assert.deepEqual(findContacts(list, 'zai').map(item => item.name), ['Zainab']);
  assert.deepEqual(findContacts(list, '857 33').map(item => item.name), ['Ada'], 'digits match with or without spaces');
  assert.equal(findContacts(list, '  ').length, 3);
});

test('numbers are sent in parts, each once', () => {
  const list = Array.from({ length: 2500 }, (_, i) => ({ key: String(i), name: 'x', e164: `+234803${String(i % 2100).padStart(7, '0')}`, national: '' }));
  const batches = numberBatches(list);
  assert.deepEqual(batches.map(batch => batch.length), [1000, 1000, 100]);
});
