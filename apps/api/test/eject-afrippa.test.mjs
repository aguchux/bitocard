// Afrippa ejected from BitoCard (migration 20270301000000_eject_afrippa): its and crypto's tables are dropped, its
// rows in shared tables deleted, and BitoCard's own rows (and the old Spin and win entries that credited BitoCard
// customers' wallets) left as they were. Run on its own PGlite with every migration before it, seeded by hand.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite/vector';
import { readdirSync, readFileSync } from 'node:fs';

const target = '20270301000000_eject_afrippa';
const dir = new URL('../prisma/migrations/', import.meta.url);
const names = readdirSync(dir).filter(entry => /^\d+_/.test(entry)).sort();
const operator = '00000000-0000-4000-8000-0000000000a1';
const afrippaStore = '00000000-0000-4000-8000-0000000000a2';

let db;
const ids = {};
const rows = async (sql, params) => (await db.query(sql, params)).rows;

async function account(kind, currency, platform, customerId = null) {
  const id = randomUUID();
  await db.query(`INSERT INTO ledger_accounts (id, kind, mode, currency, owner_key, customer_id, non_negative, platform) VALUES ($1, $2, 'live', $3, $4, $5, false, $6)`, [id, kind, currency, `${kind}:${id}`, customerId, platform]);
  return id;
}

async function entry(type, platform, lines) {
  const id = randomUUID();
  await db.query(`INSERT INTO journal_entries (id, mode, type, reference, description, platform) VALUES ($1, 'live', $2, $3, 'test', $4)`, [id, type, `${type}:${id}`, platform]);
  for (const [accountId, amount] of lines) await db.query('INSERT INTO ledger_postings (id, entry_id, account_id, amount_minor) VALUES ($1, $2, $3, $4)', [randomUUID(), id, accountId, amount]);
  return id;
}

before(async () => {
  db = new PGlite({ extensions: { pg_trgm, vector } });
  for (const name of names.slice(0, names.indexOf(target))) await db.exec(readFileSync(new URL(`${name}/migration.sql`, dir), 'utf8'));

  ids.customer = randomUUID();
  await db.query(`INSERT INTO customers (id, store_id, email, name, updated_at) VALUES ($1, (SELECT id FROM stores WHERE subdomain = 'bitocard'), 'ada@example.com', 'Ada', now())`, [ids.customer]);
  // An old Spin and win exchange: crypto rewards in Afrippa's books moved into a BitoCard customer's wallet.
  ids.cryptoRewards = await account('crypto_spin_rewards', 'USDT', 'afrippa');
  ids.cryptoPromotions = await account('crypto_promotions', 'USDT', 'afrippa');
  ids.wallet = await account('customer_wallet', 'NGN', 'bitocard', ids.customer);
  ids.promotions = await account('promotions', 'NGN', 'bitocard');
  ids.spin = await entry('spin_exchange', 'afrippa', [[ids.cryptoRewards, 100n], [ids.cryptoPromotions, -100n], [ids.promotions, 500n], [ids.wallet, -500n]]);
  // Afrippa's own entry, nothing of BitoCard's in it.
  ids.custody = await account('crypto_custody', 'USDT', 'afrippa');
  ids.cryptoWallet = await account('crypto_wallet', 'USDT', 'afrippa');
  ids.afrippaOnly = await entry('crypto_deposit', 'afrippa', [[ids.custody, 50n], [ids.cryptoWallet, -50n]]);
  ids.unused = await account('p2p_fiat_locked', 'NGN', 'afrippa');
  // A BitoCard entry.
  ids.bitocard = await entry('adjustment', 'bitocard', [[ids.promotions, 10n], [ids.wallet, -10n]]);
  // Every balance as the postings made it (debit-normal accounts by their sum, the rest by minus it).
  await db.query(`UPDATE ledger_accounts a SET balance_minor = CASE WHEN a.kind::text IN ('promotions', 'crypto_custody', 'crypto_promotions') THEN s.total ELSE -s.total END
    FROM (SELECT account_id, SUM(amount_minor) AS total FROM ledger_postings GROUP BY account_id) s WHERE a.id = s.account_id`);

  await db.query(`INSERT INTO integration_settings (platform, key, value, encrypted, updated_at) VALUES ('afrippa', 'RESEND_API_KEY', 'x', false, now()), ('bitocard', 'RESEND_API_KEY', 'y', false, now())`);
  await db.query(`INSERT INTO feature_switches (id, key, enabled, updated_at) VALUES ($1, 'crypto_wallets', true, now()), ($2, 'spin_rewards', true, now())`, [randomUUID(), randomUUID()]);
  ids.admin = randomUUID();
  await db.query(`INSERT INTO users (id, realm, email, name, updated_at) VALUES ($1, 'afrippa_admin', 'ops@afrippa.com', 'Ops', now())`, [ids.admin]);

  await db.exec(readFileSync(new URL(`${target}/migration.sql`, dir), 'utf8'));
});

after(async () => {
  await db?.close();
});

describe('ejecting Afrippa', () => {
  test("crypto's and Afrippa's tables are gone", async () => {
    const left = await rows(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND (table_name LIKE 'crypto\\_%' OR table_name LIKE 'p2p\\_%' OR table_name LIKE 'chain\\_%' OR table_name IN ('trader_devices', 'afrippa_two_step_policies'))`);
    assert.deepEqual(left, []);
  });

  test("Afrippa's operator, store, admins, settings and switches go; BitoCard's stay", async () => {
    assert.deepEqual(await rows('SELECT id FROM resellers WHERE id = $1', [operator]), []);
    assert.deepEqual(await rows('SELECT id FROM stores WHERE id = $1', [afrippaStore]), []);
    assert.deepEqual(await rows(`SELECT id FROM users WHERE realm = 'afrippa_admin'`), []);
    assert.deepEqual((await rows('SELECT platform::text FROM integration_settings ORDER BY platform')).map(row => row.platform), ['bitocard']);
    assert.deepEqual((await rows('SELECT key FROM feature_switches ORDER BY key')).map(row => row.key), ['spin_rewards']);
    assert.equal((await rows('SELECT id FROM customers WHERE id = $1', [ids.customer])).length, 1);
  });

  test("every Afrippa entry goes, Spin and win's old crypto history too, and BitoCard's balances lose what it moved", async () => {
    const entries = (await rows('SELECT id FROM journal_entries')).map(row => row.id);
    assert.deepEqual(entries, [ids.bitocard]);
    const accounts = (await rows('SELECT id FROM ledger_accounts')).map(row => row.id).sort();
    assert.deepEqual(accounts, [ids.wallet, ids.promotions].sort());
    const postings = await rows('SELECT COUNT(*)::int AS n FROM ledger_postings');
    assert.equal(postings[0].n, 2);
    const balances = await rows('SELECT id, balance_minor::int AS balance FROM ledger_accounts');
    assert.deepEqual(Object.fromEntries(balances.map(row => [row.id, row.balance])), { [ids.wallet]: 10, [ids.promotions]: 10 });
  });
});
