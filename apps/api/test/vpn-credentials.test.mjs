// VPN credentials exist before the supplier call, are encrypted at rest, and are stable when a worker retries.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';

const { VpnCredentialsService, vpnUsername } = await import('../dist/vpn/vpn-credentials.service.js');
const { Prisma } = await import('../dist/generated/prisma/client.js');

const config = { ENCRYPTION_KEY: randomBytes(32).toString('base64') };

function fixture({ prefix = null, takenInDatabase = () => false } = {}) {
  const state = { delivery: null, subscription: null, tried: [] };
  const order = {
    id: '10000000-0000-4000-8000-000000000001',
    resellerId: '20000000-0000-4000-8000-000000000001',
    mode: 'live',
    productId: '30000000-0000-4000-8000-000000000001',
    supplierCode: 'vpnresellers',
    supplierReference: '40000000-0000-4000-8000-000000000001',
    status: 'processing',
    store: { vpnUsernamePrefix: prefix },
  };
  const prisma = {
    order: { findUniqueOrThrow: async () => order },
    vpnSubscription: {
      findUnique: async () => (state.subscription ? { ...state.subscription, delivery: state.delivery } : null),
    },
    $transaction: async work =>
      work({
        orderDelivery: {
          create: async ({ data }) => {
            state.tried.push(data.serial);
            if (takenInDatabase(data.serial, state.tried.length)) throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
            state.delivery = { id: '50000000-0000-4000-8000-000000000001', ...data };
            return state.delivery;
          },
        },
        vpnSubscription: {
          create: async ({ data }) => {
            state.subscription = { id: '60000000-0000-4000-8000-000000000001', credentialVersion: 1, ...data };
            return state.subscription;
          },
        },
      }),
  };
  return { state, order, service: new VpnCredentialsService(prisma, config) };
}

describe('VPN credential preparation', () => {
  test('stores one encrypted delivery before provisioning and returns it unchanged on retry', async () => {
    const { state, order, service } = fixture();
    const first = await service.prepare(order.id);
    assert.match(first.username, /^bito_[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(first.password.length, 32);
    assert.equal(first.expiresAt.getTime() > Date.now() + 29 * 24 * 60 * 60 * 1000, true);
    assert.equal(state.delivery.kind, 'vpn_account');
    assert.equal(state.delivery.serial, first.username);
    assert.notEqual(state.delivery.codeEncrypted, first.password);
    assert.match(state.delivery.codeEncrypted, /^v1:/);
    assert.equal(state.subscription.status, undefined, 'the database default owns provisioning status');

    const encrypted = state.delivery.codeEncrypted;
    const second = await service.prepare(order.id);
    assert.deepEqual(second, first);
    assert.equal(state.delivery.codeEncrypted, encrypted);
  });

  test('usernames are the prefix, an underscore and six characters that are never 0, O, 1 or I', () => {
    for (let i = 0; i < 200; i += 1) assert.match(vpnUsername(null), /^bito_[A-HJ-NP-Z2-9]{6}$/);
    assert.match(vpnUsername('ada'), /^ada_[A-HJ-NP-Z2-9]{6}$/);
    // A prefix that breaks the rule is never used.
    assert.match(vpnUsername('Bad Prefix'), /^bito_/);
    assert.equal(new Set(Array.from({ length: 500 }, () => vpnUsername(null))).size, 500);
  });

  test('a store with its own prefix gets usernames starting with it', async () => {
    const { service, order } = fixture({ prefix: 'ada' });
    assert.match((await service.prepare(order.id)).username, /^ada_[A-HJ-NP-Z2-9]{6}$/);
  });

  test('a name the supplier says is taken is never kept, and a check that cannot answer keeps the name', async () => {
    const { service, order } = fixture();
    const asked = [];
    let calls = 0;
    const prepared = await service.prepare(order.id, async username => {
      asked.push(username);
      calls += 1;
      return calls > 2;
    });
    assert.equal(asked.length, 3);
    assert.equal(prepared.username, asked[2]);

    const unclear = fixture();
    const kept = await unclear.service.prepare(unclear.order.id, async () => {
      throw new Error('timeout');
    });
    assert.match(kept.username, /^bito_/);
  });

  test('a name another order already holds is replaced by a new one', async () => {
    // The first name tried is already another order's (the unique username); the second is kept.
    const { service, order, state } = fixture({ takenInDatabase: (_name, tries) => tries === 1 });
    const prepared = await service.prepare(order.id);
    assert.equal(state.tried.length, 2);
    assert.notEqual(state.tried[0], state.tried[1]);
    assert.equal(prepared.username, state.tried[1]);
    assert.equal(state.subscription.username, prepared.username);
  });

  test('refuses orders outside the VPNresellers processing transition', async () => {
    const wrongStatus = fixture();
    wrongStatus.order.status = 'completed';
    await assert.rejects(wrongStatus.service.prepare(wrongStatus.order.id), /processing order/);

    const wrongSupplier = fixture();
    wrongSupplier.order.supplierCode = 'stock';
    await assert.rejects(wrongSupplier.service.prepare(wrongSupplier.order.id), /VPNresellers supplier/);
  });
});
