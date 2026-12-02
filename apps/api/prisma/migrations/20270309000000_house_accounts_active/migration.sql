-- BitoCard's own house accounts sell every order on bitocard.com, so they are always active: one left pending or
-- suspended refused every sale in its market as an unverified reseller (each paid checkout refunded at once).
UPDATE "resellers"
SET "status" = 'active', "verified_at" = COALESCE("verified_at", CURRENT_TIMESTAMP), "updated_at" = CURRENT_TIMESTAMP
WHERE "house" = true AND "platform" = 'bitocard' AND "status" <> 'active';
