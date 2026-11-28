import assert from 'node:assert/strict';
import { test, describe } from 'node:test';
import { detectNetworkByPrefix, hasPrefixTable } from '../dist/catalogue/network-prefixes.js';

describe('network prefix guesses (fallback when a supplier cannot tell)', () => {
  test('matches a national or international Nigerian number to its network', () => {
    assert.equal(detectNetworkByPrefix('08031234567', 'NG'), 'mtn');
    assert.equal(detectNetworkByPrefix('+2348031234567', 'NG'), 'mtn');
    assert.equal(detectNetworkByPrefix('08021234567', 'NG'), 'airtel');
    assert.equal(detectNetworkByPrefix('08051234567', 'NG'), 'glo');
    assert.equal(detectNetworkByPrefix('08091234567', 'NG'), '9mobile');
  });

  test('matches Ghanaian and Kenyan numbers', () => {
    assert.equal(detectNetworkByPrefix('0241234567', 'GH'), 'mtn');
    assert.equal(detectNetworkByPrefix('0701234567', 'KE'), 'safaricom');
    assert.equal(detectNetworkByPrefix('0730123456', 'KE'), 'airtel');
  });

  test('matches Africa’s Talking’s other markets, in its network names', async () => {
    const { networkBrand } = await import('../dist/catalogue/network-prefixes.js');
    assert.equal(detectNetworkByPrefix('0772123456', 'UG'), 'mtn');
    assert.equal(detectNetworkByPrefix('+256701234567', 'UG'), 'airtel');
    assert.equal(detectNetworkByPrefix('0754123456', 'TZ'), 'vodacom');
    assert.equal(detectNetworkByPrefix('0971234567', 'ZM'), 'airtel');
    assert.equal(detectNetworkByPrefix('0781234567', 'RW'), 'mtn');
    assert.equal(detectNetworkByPrefix('0881234567', 'MW'), 'tnm');
    assert.equal(detectNetworkByPrefix('0712345678', 'ET'), 'safaricom');
    assert.equal(detectNetworkByPrefix('0821234567', 'ZA'), null, 'South Africa’s numbers move between networks too often');
    assert.equal(networkBrand('9mobile-etisalat'), '9mobile');
    assert.equal(networkBrand('mtn'), 'mtn');
  });

  test('an unrecognised prefix or country returns null, never a guess', () => {
    assert.equal(detectNetworkByPrefix('0999999999', 'NG'), null);
    assert.equal(detectNetworkByPrefix('+19175550123', 'US'), null);
    assert.equal(hasPrefixTable('NG'), true);
    assert.equal(hasPrefixTable('US'), false);
  });
});
