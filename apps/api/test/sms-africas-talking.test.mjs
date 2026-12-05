// SMS verification codes through Africa's Talking: a queued text (102) is taken, refusals say why in words, delivery
// reports are checked by token and tell operations about texts that never arrived, and Test connection reads the balance.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { adminClient, fakeService, startApp } from './helpers.mjs';

const { acceptedRecipient, smsDeliveryReport, maskNumber } = await import('../dist/notifications/africas-talking-sms.js');

let server;
let at;
let admin;
let prisma;
let balanceStatus = 200;

before(async () => {
  at = await fakeService(call => {
    if (call.url.startsWith('/version1/user')) {
      if (balanceStatus !== 200) return { status: balanceStatus, body: 'The supplied authentication is invalid' };
      return { body: { UserData: { balance: 'NGN 1250.00' } } };
    }
    return { body: { SMSMessageData: { Message: 'Sent to 1/1', Recipients: [{ statusCode: 102, status: 'Queued', messageId: 'ATXid_1', number: '+2348031234567', cost: 'NGN 4.00' }] } } };
  });
  server = await startApp({
    env: { AFRICASTALKING_USERNAME: 'bitocard', AFRICASTALKING_API_KEY: 'sms-key', AFRICASTALKING_SENDER_ID: 'BitoCard', AFRICASTALKING_API_URL: at.url, AFRICAS_TALKING_CALLBACK_TOKEN: 'at-callback' },
  });
  admin = await adminClient(server);
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
});

after(async () => {
  await server?.close();
  await at?.close();
});

test('a queued, processed or sent recipient is taken; any other code is a refusal in words', () => {
  for (const statusCode of [100, 101, 102]) assert.equal(acceptedRecipient({ SMSMessageData: { Recipients: [{ statusCode, messageId: 'x' }] } }).messageId, 'x');
  assert.throws(() => acceptedRecipient({ SMSMessageData: { Recipients: [{ statusCode: 409, status: 'DoNotDisturbRejection' }] } }), /DoNotDisturbRejection: the number is on the do-not-disturb list/);
  assert.throws(() => acceptedRecipient({ SMSMessageData: { Recipients: [{ statusCode: 405, status: 'InsufficientBalance' }] } }), /SMS balance is too low/);
  assert.throws(() => acceptedRecipient({ SMSMessageData: { Message: 'InvalidSenderId' } }), /InvalidSenderId/);
  assert.equal(maskNumber('+2348031234567'), '+234…4567');
});

test('delivery reports are read from a form or JSON, and failures marked', () => {
  const form = smsDeliveryReport('id=ATXid_1&status=Rejected&phoneNumber=%2B2348031234567&networkCode=62130&failureReason=DNDReject&retryCount=0');
  assert.deepEqual(form, { id: 'ATXid_1', status: 'Rejected', failed: true, phone: '+2348031234567', network: '62130', failureReason: 'DNDReject', retryCount: 0 });
  assert.equal(smsDeliveryReport(JSON.stringify({ id: 'ATXid_2', status: 'Success' })).failed, false);
  assert.equal(smsDeliveryReport('status=Success'), null, 'a report naming no message is ignored');
});

test('a code sent through Africa’s Talking is taken when queued, with the sender ID', async () => {
  const { SmsService } = await import('../dist/notifications/sms.service.js');
  await prisma.country.update({ where: { code: 'NG' }, data: { smsProvider: 'africas_talking', smsProviders: ['africas_talking'] } });
  assert.equal(await server.app.get(SmsService).sendForCountry('NG', { to: '+2348031234567', text: 'Your BitoCard code is 123456.' }), 'africas_talking');
  const sent = at.calls.findLast(call => call.url === '/version1/messaging');
  assert.equal(sent.headers.apikey, 'sms-key');
  const form = new URLSearchParams(sent.raw.toString());
  assert.deepEqual([form.get('username'), form.get('to'), form.get('from')], ['bitocard', '+2348031234567', 'BitoCard']);
});

test('delivery reports need the token; a failed one tells operations once a day per reason', async () => {
  const post = (query, body) => fetch(`${server.base}/v1/webhooks/africas-talking/sms${query}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const failed = 'id=ATXid_1&status=Rejected&phoneNumber=%2B2348031234567&failureReason=DNDReject';
  assert.equal((await post('', failed)).status, 401);
  assert.equal((await post('?token=wrong', failed)).status, 401);
  assert.equal((await post('?token=at-callback', 'id=ATXid_3&status=Success')).status, 200);
  assert.equal(await prisma.notification.count({ where: { type: 'admin.sms.delivery_failed' } }), 0, 'a delivered text tells nobody');
  assert.equal((await post('?token=at-callback', failed)).status, 200);
  assert.equal((await post('?token=at-callback', failed)).status, 200);
  const notices = await prisma.notification.findMany({ where: { type: 'admin.sms.delivery_failed' } });
  assert.ok(notices.length >= 1);
  assert.equal(new Set(notices.map(notice => notice.userId)).size, notices.length, 'once per admin, however many reports');
  assert.match(notices[0].body, /do-not-disturb/);
});

test('Test connection reads the balance and names the sender ID; a refused key says so', async () => {
  const tested = (await admin.post('/v1/admin/integrations/sms_africas_talking/test')).json;
  assert.equal(tested.ok, true, JSON.stringify(tested));
  assert.match(tested.message, /balance NGN 1250\.00, sender ID BitoCard/);
  const listed = (await admin.get('/v1/admin/integrations')).json.data.find(group => group.id === 'sms_africas_talking');
  assert.equal(listed.testable, true);
  balanceStatus = 401;
  const refused = (await admin.post('/v1/admin/integrations/sms_africas_talking/test')).json;
  assert.equal(refused.ok, false);
  assert.match(refused.message, /refused these credentials/);
  balanceStatus = 200;
});
