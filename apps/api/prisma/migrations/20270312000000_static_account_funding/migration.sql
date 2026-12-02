-- Local-currency funding only by bank transfer to each person's own account number (2 December 2026, the owner's rule):
-- the `static_account_funding` switch, on for Nigeria and Ghana; the date of birth asked when the account is opened; and
-- a fingerprint of a customer's BVN (never the BVN) so one BVN opens one account per store.
ALTER TABLE "customers" ADD COLUMN "birth_date" DATE;
ALTER TABLE "customers" ADD COLUMN "bvn_fingerprint" TEXT;
CREATE UNIQUE INDEX "customers_store_id_bvn_fingerprint_key" ON "customers" ("store_id", "bvn_fingerprint") WHERE "bvn_fingerprint" IS NOT NULL;
ALTER TABLE "resellers" ADD COLUMN "owner_birth_date" DATE;

INSERT INTO "feature_switches" ("id", "key", "country_code", "reseller_id", "enabled", "updated_at")
SELECT gen_random_uuid(), 'static_account_funding', c."code", NULL, true, CURRENT_TIMESTAMP
FROM "countries" c
WHERE c."code" IN ('NG', 'GH')
  AND NOT EXISTS (SELECT 1 FROM "feature_switches" f WHERE f."key" = 'static_account_funding' AND f."country_code" = c."code" AND f."reseller_id" IS NULL);

-- Manual bank deposits are switched off everywhere: account numbers replace them.
UPDATE "feature_switches" SET "enabled" = false, "updated_at" = CURRENT_TIMESTAMP WHERE "key" = 'bank_deposits';
