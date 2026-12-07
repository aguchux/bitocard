-- Ghana and Kenya: Paystack and pawaPay (7 December 2026, the owner's request). Both are switched on in Ghana's and Kenya's
-- payment methods for top-ups and checkout. Ghana's cedi wallets stay funded through each person's own account number,
-- with Paystack (`static_account_paystack`) and pawaPay's mobile money (`static_account_pawapay`) now offered beside it.
-- Kenya's shilling wallets are not funded through account numbers, so every gateway switched on there is offered.
INSERT INTO "feature_switches" ("id", "key", "country_code", "reseller_id", "enabled", "updated_at")
SELECT gen_random_uuid(), s."key", c."code", NULL, true, CURRENT_TIMESTAMP
FROM "countries" c, (VALUES ('static_account_paystack'), ('static_account_pawapay')) AS s("key")
WHERE c."code" = 'GH'
  AND NOT EXISTS (SELECT 1 FROM "feature_switches" f WHERE f."key" = s."key" AND f."country_code" = c."code" AND f."reseller_id" IS NULL);

UPDATE "feature_switches" SET "enabled" = true, "updated_at" = CURRENT_TIMESTAMP
WHERE "key" IN ('static_account_paystack', 'static_account_pawapay') AND "country_code" = 'GH' AND "reseller_id" IS NULL;

INSERT INTO "payment_methods" ("country_code", "purpose", "gateway", "enabled", "position", "updated_at")
SELECT c."code", p."purpose"::"PaymentMethodPurpose", g."gateway", true,
  COALESCE((SELECT MAX(m."position") + 1 FROM "payment_methods" m WHERE m."country_code" = c."code" AND m."purpose"::text = p."purpose"), 0) + g."offset",
  CURRENT_TIMESTAMP
FROM "countries" c, (VALUES ('checkout'), ('wallet_top_up')) AS p("purpose"), (VALUES ('paystack', 0), ('pawapay', 1)) AS g("gateway", "offset")
WHERE c."code" IN ('GH', 'KE')
ON CONFLICT ("country_code", "purpose", "gateway") DO UPDATE SET "enabled" = true, "updated_at" = CURRENT_TIMESTAMP;
