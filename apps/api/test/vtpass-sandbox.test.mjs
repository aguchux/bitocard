// Admins' VTpass sandbox tests: refused while VTpass is live, then one request per service and scenario to (a fake of)
// VTpass's sandbox with its sandbox numbers, each kept with its request_id and VTpass's answer, and requeried by it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { adminClient, adminCode, fakeService, startApp } from './helpers.mjs';

const state = { pays: [], verifies: [] };
const outcome = number => (['08011111111', '1212121212', '1111111111111', '1010101010101', '0123456789'].includes(number) ? 'delivered' : number === '201000000000' ? 'pending' : 'failed');

let fake;
let server;
let admin;
let readOnly;

before(async () => {
  fake = await fakeService(call => {
    const url = new URL(call.url, 'http://x');
    const path = url.pathname;
    if (call.headers['api-key'] !== 'vt_api') return { status: 401, body: { message: 'Invalid credentials' } };
    if (path.endsWith('/services')) {
      const identifier = url.searchParams.get('identifier');
      if (identifier === 'data') return { body: { content: [{ serviceID: 'glo-data', name: 'GLO Data' }, { serviceID: 'glo-best', name: 'GLO Data (Best Value)' }] } };
      return { body: { content: [{ serviceID: 'smsclone', name: 'SMSclone.com' }] } };
    }
    if (path.endsWith('/service-variations')) {
      const id = url.searchParams.get('serviceID');
      if (id === 'smile-direct') return { body: { content: { variations: [{ variation_code: 'airtime', name: 'Buy Airtime', variation_amount: '0' }, { variation_code: 'smile-1gb', name: '1GB', variation_amount: '1000' }] } } };
      if (id === 'startimes') return { body: { content: { variations: [{ variation_code: 'ewallet', name: 'Wallet', variation_amount: '0' }, { variation_code: 'nova', name: 'Nova', variation_amount: '1200' }] } } };
      return { body: { content: { varations: [{ variation_code: `${id}-plan`, name: 'Plan', variation_amount: '500' }] } } };
    }
    if (path.endsWith('/get-international-airtime-countries')) return { body: { content: { countries: [{ code: 'CM' }, { code: 'GH' }] } } };
    if (path.endsWith('/get-international-airtime-product-types')) return { body: { content: [{ product_type_id: 4, name: 'Mobile Data' }, { product_type_id: 1, name: 'Mobile Top Up' }] } };
    if (path.endsWith('/get-international-airtime-operators')) return { body: { content: [{ operator_id: '5', name: 'Ghana MTN' }] } };
    if (call.headers['secret-key'] !== 'vt_secret') return { status: 401, body: { message: 'Invalid credentials' } };
    if (path.includes('/merchant-verify')) {
      state.verifies.push({ path, body: call.body });
      return { body: { code: '000', content: { Customer_Name: 'TEST CUSTOMER', Renewal_Amount: 1850 } } };
    }
    if (path.endsWith('/pay')) {
      state.pays.push(call.body);
      const number = call.body.billersCode ?? call.body.phone;
      if (number === '300000000000') return { status: 504, body: { message: 'Gateway timeout' } };
      const status = outcome(number);
      return { body: { code: status === 'delivered' ? '000' : status === 'pending' ? '099' : '016', response_description: status === 'delivered' ? 'TRANSACTION SUCCESSFUL' : 'TRANSACTION ' + status.toUpperCase(), content: { transactions: { status, transactionId: `T${state.pays.length}` } } } };
    }
    if (path.endsWith('/requery')) {
      const pay = state.pays.find(item => item.request_id === call.body.request_id);
      return { body: { code: '000', response_description: 'TRANSACTION SUCCESSFUL', content: { transactions: { status: pay ? 'delivered' : 'failed', transactionId: 'TQ1' } } } };
    }
    return { status: 404, body: { message: 'unknown' } };
  });
  server = await startApp({ env: { VTPASS_API_KEY: 'vt_api', VTPASS_PUBLIC_KEY: 'vt_public', VTPASS_SECRET_KEY: 'vt_secret', VTPASS_API_URL: fake.url } });
  admin = await adminClient(server, ['operations']);
  readOnly = await adminClient(server, ['support']);
});

after(async () => {
  await server?.close();
  await fake?.close();
});

const run = body => admin.post('/v1/admin/vtpass-sandbox/tests', body);

test('refused while VTpass is live, and for support', async () => {
  const overview = (await admin.get('/v1/admin/vtpass-sandbox')).json;
  assert.equal(overview.sandbox, false);
  assert.equal(overview.services.length, 30, 'every service on VTpass’s integration form');
  assert.deepEqual(overview.services.find(item => item.key === 'jamb').scenarios, ['success', 'failed']);
  assert.deepEqual(overview.services.find(item => item.key === 'mtn').scenarios, ['success', 'pending', 'unexpected', 'no_response', 'timeout', 'failed']);
  assert.equal((await run({ service: 'mtn', scenario: 'success' })).json.error.code, 'vtpass_not_in_sandbox');
  assert.equal((await readOnly.get('/v1/admin/vtpass-sandbox')).status, 403);
  const super_ = await adminClient(server);
  const saved = await super_.put('/v1/admin/integrations/vtpass', { values: { VTPASS_SANDBOX: true }, code: await adminCode(server, super_) });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
});

test('airtime is sent with the scenario’s sandbox number and a request_id starting with the Lagos date and time', async () => {
  const res = await run({ service: 'mtn', scenario: 'success' });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.match(res.json.request_id, /^\d{12}BCVT[0-9a-f]{12}$/);
  assert.equal(res.json.status, 'delivered');
  assert.equal(res.json.response_code, '000');
  assert.deepEqual(state.pays.at(-1), { request_id: res.json.request_id, serviceID: 'mtn', amount: 100, phone: '08011111111' });
  const pending = await run({ service: 'etisalat', scenario: 'pending' });
  assert.equal(pending.json.status, 'pending');
  assert.equal(state.pays.at(-1).phone, '201000000000');
  const timeout = await run({ service: 'glo', scenario: 'timeout' });
  assert.equal(timeout.json.status, 'UNCLEAR', 'no answer is not a failure');
  const requeried = (await admin.post(`/v1/admin/vtpass-sandbox/tests/${timeout.json.id}/requery`)).json;
  assert.equal(requeried.status, 'delivered');
  assert.equal(requeried.request_id, timeout.json.request_id);
});

test('data, electricity, TV, education, Smile and international airtime send their own fields', async () => {
  await run({ service: 'glo-data-best', scenario: 'failed' });
  assert.equal(state.pays.at(-1).serviceID, 'glo-best', 'found by name in VTpass’s own list');
  assert.equal(state.pays.at(-1).billersCode, '08099999999');

  const meter = await run({ service: 'ibadan-electric', scenario: 'success', meter_type: 'postpaid' });
  assert.equal(meter.json.status, 'delivered');
  assert.deepEqual(state.verifies.at(-1).body, { billersCode: '1010101010101', serviceID: 'ibadan-electric', type: 'postpaid' });
  assert.equal(state.pays.at(-1).amount, 5000);
  assert.equal(state.pays.at(-1).variation_code, 'postpaid');

  await run({ service: 'gotv', scenario: 'success', subscription_type: 'renew' });
  assert.deepEqual({ ...state.pays.at(-1), request_id: undefined }, { request_id: undefined, serviceID: 'gotv', billersCode: '1212121212', amount: 1850, phone: '08011111111', subscription_type: 'renew' });
  await run({ service: 'startimes', scenario: 'success' });
  assert.equal(state.pays.at(-1).variation_code, 'nova', 'not the wallet top-up');

  await run({ service: 'jamb', scenario: 'success' });
  assert.equal(state.verifies.at(-1).body.billersCode, '0123456789');
  assert.equal((await run({ service: 'jamb', scenario: 'pending' })).json.error.code, 'scenario_unavailable');

  const smile = await run({ service: 'smile-data', scenario: 'success' });
  assert.equal(smile.json.details.verify.name, 'TEST CUSTOMER');
  assert.equal(state.verifies.at(-1).path.endsWith('/merchant-verify/smile/email'), true);
  assert.equal(state.pays.at(-1).variation_code, 'smile-1gb');

  await run({ service: 'foreign-airtime', scenario: 'success' });
  assert.equal(state.pays.at(-1).country_code, 'GH');
  assert.equal(state.pays.at(-1).product_type_id, '1');
  assert.equal(state.pays.at(-1).operator_id, '5');

  await run({ service: 'smsclone', scenario: 'success' });
  assert.equal(state.pays.at(-1).serviceID, 'smsclone');

  const overview = (await admin.get('/v1/admin/vtpass-sandbox')).json;
  assert.ok(overview.tests.length >= 11);
  assert.ok(overview.tests.every(item => /^\d{12}/.test(item.request_id)));
  const variations = (await admin.get('/v1/admin/vtpass-sandbox/services/dstv/variations')).json;
  assert.deepEqual(variations.data, [{ code: 'dstv-plan', name: 'Plan', amount: 500 }]);
});
