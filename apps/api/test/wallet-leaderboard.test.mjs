// Reports > Wallet leaderboard: every customer's and reseller's wallets ranked by what they hold, per currency.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, startApp } from './helpers.mjs';

let server;
let prisma;
let admin;
const bitocardStore = '00000000-0000-4000-8000-0000000000b2';

before(async () => {
  server = await startApp();
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  admin = await adminClient(server, ['finance']);
});
after(() => server?.close());

let n = 0;
async function account(kind, currency, owner, balance, mode = 'live') {
  const customer = owner.customerId;
  await prisma.ledgerAccount.create({
    data: {
      kind,
      mode,
      currency,
      ownerKey: customer ? `customer:${customer}` : `reseller:${owner.resellerId}`,
      customerId: customer ?? null,
      resellerId: customer ? null : owner.resellerId,
      balanceMinor: BigInt(balance),
      nonNegative: true,
    },
  });
}
async function reseller(name) {
  return (await prisma.reseller.create({ data: { name, country: 'NG', status: 'active' } })).id;
}
async function customer(name) {
  return (await prisma.customer.create({ data: { storeId: bitocardStore, email: `lb${(n += 1)}-${Date.now()}@example.com`, name, passwordHash: 'x', country: 'NG' } })).id;
}

describe('the wallet leaderboard', () => {
  test('ranks customers and resellers together by everything their wallets hold, one currency at a time', async () => {
    const ada = await customer('Ada Top');
    const bola = await customer('Bola Second');
    const shop = await reseller('Leader Shop');
    const house = '00000000-0000-4000-8000-0000000000b1';
    // Ada: 500,000 available + 100,000 held + 50,000 locked + spin rewards 10,000 = 660,000.
    await account('customer_wallet', 'NGN', { customerId: ada }, 500_000);
    await account('customer_wallet_held', 'NGN', { customerId: ada }, 100_000);
    await account('customer_wallet_locked', 'NGN', { customerId: ada }, 50_000);
    await account('spin_rewards', 'NGN', { customerId: ada }, 10_000);
    await account('customer_wallet', 'NGN', { customerId: bola }, 200_000);
    await account('customer_wallet', 'USD', { customerId: bola }, 9_999);
    // The reseller: funding + earnings + held earnings + reserved = 400,000.
    await account('reseller_funding', 'NGN', { resellerId: shop }, 100_000);
    await account('reseller_earnings', 'NGN', { resellerId: shop }, 100_000);
    await account('reseller_earnings_held', 'NGN', { resellerId: shop }, 150_000);
    await account('reseller_reserved', 'NGN', { resellerId: shop }, 50_000);
    // Never counted: BitoCard's own house account, a debt, an empty wallet and the sandbox.
    await account('reseller_funding', 'NGN', { resellerId: house }, 99_000_000);
    await account('reseller_owed', 'NGN', { resellerId: shop }, 1_000_000);
    await account('customer_wallet', 'GHS', { customerId: ada }, 0);
    await account('customer_wallet', 'NGN', { customerId: bola }, 10_000_000, 'test');

    const res = await admin.get('/v1/admin/reports/wallets?mode=live&currency=NGN');
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const mine = res.json.data.filter(row => [ada, bola, shop].includes(row.holder.id));
    assert.deepEqual(
      mine.map(row => [row.holder.name, row.total]),
      [['Ada Top', 660_000], ['Leader Shop', 400_000], ['Bola Second', 200_000]],
    );
    assert.ok(mine[0].rank < mine[1].rank && mine[1].rank < mine[2].rank);
    assert.deepEqual([mine[0].available, mine[0].on_hold, mine[0].reserved, mine[0].rewards], [500_000, 100_000, 50_000, 10_000]);
    assert.deepEqual([mine[1].available, mine[1].on_hold, mine[1].reserved], [200_000, 150_000, 50_000]);
    assert.equal(mine[1].holder.type, 'reseller');
    assert.equal(mine[0].holder.store, null, "bitocard.com's own customer");
    assert.ok(!res.json.data.some(row => row.holder.id === house), 'house accounts are never on the board');
    assert.ok(!res.json.data.some(row => row.total > 10_000_000), 'sandbox money and debts never count');

    const currencies = res.json.currencies.map(item => item.currency);
    assert.ok(currencies.includes('NGN') && currencies.includes('USD'));
    assert.ok(!currencies.includes('GHS'), 'an empty wallet has no holders');
    const usd = await admin.get('/v1/admin/reports/wallets?mode=live&currency=USD');
    assert.ok(usd.json.data.some(row => row.holder.id === bola && row.total === 9_999));
  });

  test('filters by holder type and by name or email, keeping the overall rank', async () => {
    const resellers = await admin.get('/v1/admin/reports/wallets?mode=live&currency=NGN&holder=reseller');
    assert.ok(resellers.json.data.length > 0 && resellers.json.data.every(row => row.holder.type === 'reseller'));
    assert.equal(resellers.json.data.find(row => row.holder.name === 'Leader Shop').rank, 1);

    const found = await admin.get('/v1/admin/reports/wallets?mode=live&currency=NGN&q=bola');
    assert.deepEqual(found.json.data.map(row => row.holder.name), ['Bola Second']);
    assert.ok(found.json.data[0].rank >= 3, 'its place among everyone, not among matches');
    assert.equal(found.json.matched, 1);

    const paged = await admin.get('/v1/admin/reports/wallets?mode=live&currency=NGN&limit=1');
    assert.equal(paged.json.data.length, 1);
    assert.equal(paged.json.has_more, true);
  });

  test('is for finance and operations only', async () => {
    const support = await adminClient(server, ['support']);
    assert.equal((await support.get('/v1/admin/reports/wallets?mode=live')).status, 403);
    assert.equal((await admin.get('/v1/admin/reports/wallets?mode=live&limit=500')).status, 400);
  });
});
