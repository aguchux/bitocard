-- Nigeria: Paystack beside the account number (7 December 2026, the owner's request). Naira wallets stay funded through
-- each person's own account number, and customers' and resellers' top-ups may also go through Paystack's payment page
-- (`static_account_paystack`, on for Nigeria). Paystack is switched on in Nigeria's payment methods for both purposes.
INSERT INTO "feature_switches" ("id", "key", "country_code", "reseller_id", "enabled", "updated_at")
SELECT gen_random_uuid(), 'static_account_paystack', c."code", NULL, true, CURRENT_TIMESTAMP
FROM "countries" c
WHERE c."code" = 'NG'
  AND NOT EXISTS (SELECT 1 FROM "feature_switches" f WHERE f."key" = 'static_account_paystack' AND f."country_code" = c."code" AND f."reseller_id" IS NULL);

INSERT INTO "payment_methods" ("country_code", "purpose", "gateway", "enabled", "position", "updated_at")
SELECT c."code", p."purpose"::"PaymentMethodPurpose", 'paystack', true,
  COALESCE((SELECT MAX(m."position") + 1 FROM "payment_methods" m WHERE m."country_code" = c."code" AND m."purpose"::text = p."purpose"), 0),
  CURRENT_TIMESTAMP
FROM "countries" c, (VALUES ('checkout'), ('wallet_top_up')) AS p("purpose")
WHERE c."code" = 'NG'
ON CONFLICT ("country_code", "purpose", "gateway") DO UPDATE SET "enabled" = true, "updated_at" = CURRENT_TIMESTAMP;
