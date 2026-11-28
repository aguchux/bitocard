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

describe('network detection: every source asked, the majority wins', () => {
  const lookup = (code, answer, delay = 0) => ({
    code,
    configured: () => true,
    detectOperator: async () => {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (answer instanceof Error) throw answer;
      return answer ? { brand: answer, name: `${answer} name` } : null;
    },
  });
  const service = async adapters => {
    const { NetworkDetectionService } = await import('../dist/catalogue/network-detection.service.js');
    return new NetworkDetectionService({ all: () => adapters });
  };

  test('two suppliers agreeing outvote the prefix; one supplier against the prefix wins on its own weight', async () => {
    const agreeing = await service([lookup('reloadly', 'airtel'), lookup('pawapay', 'airtel')]);
    assert.deepEqual(await agreeing.detect('08031234567', 'NG'), { brand: 'airtel', name: 'airtel name', method: 'supplier', agreed: 2 });
    const split = await service([lookup('reloadly', 'glo'), lookup('pawapay', 'airtel')]);
    assert.equal((await split.detect('08031234568', 'NG')).brand, 'glo', 'a tie goes to the first supplier asked');
    const backed = await service([lookup('reloadly', 'glo'), lookup('pawapay', 'mtn')]);
    assert.equal((await backed.detect('08031234569', 'NG')).brand, 'mtn', 'the prefix breaks the tie for the supplier it agrees with');
  });

  test('a failing supplier is left out; other suppliers’ names become Africa’s Talking’s', async () => {
    const one = await service([lookup('reloadly', new Error('down')), lookup('pawapay', 'vodafone')]);
    assert.deepEqual(await one.detect('0241234567', 'GH'), { brand: 'telecel', name: 'vodafone name', method: 'supplier', agreed: 1 });
    const none = await service([lookup('reloadly', null)]);
    assert.deepEqual(await none.detect('08021234567', 'NG'), { brand: 'airtel', name: null, method: 'prefix', agreed: 1 });
    assert.equal(await none.detect('12345', 'NG'), null, 'not a mobile number');
  });
});

test('pawaPay’s mobile money providers name their networks', async () => {
  const { pawapayNetwork } = await import('../dist/suppliers/pawapay.adapter.js');
  assert.deepEqual(
    [pawapayNetwork('MTN_MOMO_NGA', 'NG'), pawapayNetwork('MPESA_KEN', 'KE'), pawapayNetwork('VODACOM_MPESA_TZA', 'TZ'), pawapayNetwork('MPESA_TZA', 'TZ'), pawapayNetwork('AIRTELTIGO_MOMO_GHA', 'GH'), pawapayNetwork('WAVE_SEN', 'SN')],
    ['mtn', 'safaricom', 'vodacom', 'vodacom', 'airteltigo', null],
  );
});
