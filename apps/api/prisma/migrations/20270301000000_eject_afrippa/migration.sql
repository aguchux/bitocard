-- Afrippa (the escrowed P2P crypto market, and every crypto feature) has left BitoCard for its own monorepo and
-- database (29 November 2026). Its tables are dropped and its rows deleted from the shared ones.
--
-- Kept on purpose: the Prisma enums (`Realm.afrippa_admin`, `Platform.afrippa`, the crypto `AccountKind`s and entry
-- types) and the columns they live in, so nothing that already exists stops parsing.
--
-- Deleted too, at the owner's decision (no real customers yet): every Afrippa journal entry, including the Spin and
-- win history from before the move to US dollars (`crypto_spin`, `crypto_spin_revoked`, `spin_exchange`), with the
-- balances it moved on BitoCard's own accounts taken back out (a customer's NGN wallet and BitoCard's NGN
-- promotions), and the crypto spins and spin exchanges behind them.

-- 1. Afrippa's and crypto's own tables.
DROP TABLE IF EXISTS "p2p_ad_payment_methods" CASCADE;
DROP TABLE IF EXISTS "p2p_order_messages" CASCADE;
DROP TABLE IF EXISTS "p2p_feedback" CASCADE;
DROP TABLE IF EXISTS "p2p_reports" CASCADE;
DROP TABLE IF EXISTS "p2p_orders" CASCADE;
DROP TABLE IF EXISTS "p2p_payment_methods" CASCADE;
DROP TABLE IF EXISTS "p2p_ads" CASCADE;
DROP TABLE IF EXISTS "p2p_blocks" CASCADE;
DROP TABLE IF EXISTS "p2p_merchants" CASCADE;
DROP TABLE IF EXISTS "p2p_merchant_rules" CASCADE;
DROP TABLE IF EXISTS "p2p_standings" CASCADE;
DROP TABLE IF EXISTS "p2p_fee_rates" CASCADE;
DROP TABLE IF EXISTS "p2p_profiles" CASCADE;
DROP TABLE IF EXISTS "crypto_withdrawals" CASCADE;
DROP TABLE IF EXISTS "crypto_withdrawal_addresses" CASCADE;
DROP TABLE IF EXISTS "crypto_deposits" CASCADE;
DROP TABLE IF EXISTS "crypto_addresses" CASCADE;
DROP TABLE IF EXISTS "crypto_freezes" CASCADE;
DROP TABLE IF EXISTS "crypto_reconciliations" CASCADE;
DROP TABLE IF EXISTS "crypto_market_limits" CASCADE;
DROP TABLE IF EXISTS "crypto_declarations" CASCADE;
DROP TABLE IF EXISTS "crypto_networks" CASCADE;
DROP TABLE IF EXISTS "crypto_assets" CASCADE;
DROP TABLE IF EXISTS "chain_notices" CASCADE;
DROP TABLE IF EXISTS "chain_cursors" CASCADE;
DROP TABLE IF EXISTS "chain_routes" CASCADE;
DROP TABLE IF EXISTS "trader_devices" CASCADE;
DROP TABLE IF EXISTS "afrippa_two_step_policies" CASCADE;

DROP TYPE IF EXISTS "P2pOrderStatus";
DROP TYPE IF EXISTS "P2pPaymentMethodKind";

-- 2. Afrippa's settings, switches, files, audit trail and notices.
DELETE FROM "integration_settings" WHERE "platform" = 'afrippa';
DELETE FROM "audit_logs" WHERE "platform" = 'afrippa';
DELETE FROM "media_assets" WHERE "platform" = 'afrippa';
DELETE FROM "classified_prohibited_words" WHERE "platform" = 'afrippa';
DELETE FROM "feature_switches" WHERE "key" IN ('crypto_wallets', 'p2p_trading', 'crypto_app', 'crypto_global', 'crypto_cross_border', 'crypto_install_prompt', 'crypto_exchange', 'reseller_exchange', 'reseller_desks', 'crypto_trade_abroad');
DELETE FROM "notifications"
WHERE "type" LIKE 'customer.p2p.%' OR "type" LIKE 'customer.crypto.%' OR "type" LIKE 'admin.crypto.%' OR "type" LIKE 'admin.p2p.%' OR "type" LIKE 'admin.afrippa.%'
   OR "type" IN ('customer.security.two_step_changed', 'customer.security.payment_method_added', 'customer.security.new_device');
DELETE FROM "notification_preferences"
WHERE "type" LIKE 'customer.p2p.%' OR "type" LIKE 'customer.crypto.%' OR "type" LIKE 'admin.crypto.%' OR "type" LIKE 'admin.p2p.%' OR "type" LIKE 'admin.afrippa.%'
   OR "type" IN ('customer.security.two_step_changed', 'customer.security.payment_method_added', 'customer.security.new_device');
DELETE FROM "oauth_states" WHERE "platform" = 'afrippa';

-- 3. Afrippa's support queue (its traders' tickets and chats).
DELETE FROM "support_tickets" WHERE "queue" = 'afrippa';
DELETE FROM "support_conversations" WHERE "queue" = 'afrippa';

-- 4. Afrippa's admins (their sessions, codes, notifications and devices go with them).
DELETE FROM "users" WHERE "realm" = 'afrippa_admin';

-- 5. Afrippa's books: every Afrippa journal entry, Spin and win's old crypto history included. First the balances those
-- entries moved are taken back out of every account they touched (postings are positive debits; a debit-normal
-- account's balance moved by the postings' sum, any other's by minus it, as LedgerService's `balanceDelta`), so the
-- BitoCard accounts they reached (a customer's NGN wallet, BitoCard's NGN promotions) still match their postings.
UPDATE "ledger_accounts" a
SET "balance_minor" = a."balance_minor" - CASE
    WHEN a."kind"::text IN ('reseller_owed', 'provider_balance', 'processing_fees', 'supplier_float', 'cost_of_sales',
                             'promotions', 'crypto_custody', 'crypto_promotions', 'airtime_inventory') THEN s."total"
    ELSE -s."total" END
FROM (
  SELECT p."account_id", SUM(p."amount_minor") AS "total"
  FROM "ledger_postings" p JOIN "journal_entries" e ON e."id" = p."entry_id"
  WHERE e."platform" = 'afrippa'
  GROUP BY p."account_id"
) s
WHERE a."id" = s."account_id";
-- The crypto spins and the exchanges of their coins into wallets, which those entries recorded.
DELETE FROM "spin_exchanges" x
WHERE ('spin_exchange:' || x."id") IN (SELECT "reference" FROM "journal_entries" WHERE "platform" = 'afrippa');
DELETE FROM "spins" WHERE "asset" <> 'USD';
DELETE FROM "ledger_postings" p
USING "journal_entries" e
WHERE p."entry_id" = e."id" AND e."platform" = 'afrippa';
DELETE FROM "journal_entries" e
WHERE e."platform" = 'afrippa'
  AND NOT EXISTS (SELECT 1 FROM "ledger_postings" p WHERE p."entry_id" = e."id");
DELETE FROM "ledger_accounts" a
WHERE a."platform" = 'afrippa'
  AND NOT EXISTS (SELECT 1 FROM "ledger_postings" p WHERE p."account_id" = a."id");

-- 6. Afrippa's traders (customers of its store) and what hangs off them, then its store and operator account.
DELETE FROM "customers" WHERE "store_id" IN (SELECT "id" FROM "stores" WHERE "platform" = 'afrippa')
  AND NOT EXISTS (SELECT 1 FROM "ledger_accounts" a WHERE a."customer_id" = "customers"."id");
DELETE FROM "stores" WHERE "platform" = 'afrippa'
  AND NOT EXISTS (SELECT 1 FROM "customers" c WHERE c."store_id" = "stores"."id");
DELETE FROM "resellers" WHERE "platform" = 'afrippa'
  AND NOT EXISTS (SELECT 1 FROM "stores" s WHERE s."reseller_id" = "resellers"."id")
  AND NOT EXISTS (SELECT 1 FROM "ledger_accounts" a WHERE a."reseller_id" = "resellers"."id");
