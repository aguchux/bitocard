-- Giveaways: each mobile number claims once, whatever the gift. Airtime and data were already held to one claim per
-- number (`phone_hash`); a gift card is claimed to an email address, so a gift card giveaway now also takes the
-- claimer's mobile number, confirmed by a texted code (`gift_claim_codes`), and `number_hash` holds it to one claim.
ALTER TABLE "gift_claims" ADD COLUMN "number_hash" TEXT;
UPDATE "gift_claims" AS c SET "number_hash" = c."phone_hash" FROM "gifts" AS g WHERE g."id" = c."gift_id" AND g."kind" <> 'gift_card';
CREATE UNIQUE INDEX "gift_claims_giveaway_number_key" ON "gift_claims"("gift_id", "number_hash") WHERE "outcome" IN ('held', 'delivered') AND "number_hash" IS NOT NULL;

-- A code texted to a number to claim a gift card giveaway: only hashes, 10 minutes, 5 tries, the latest per gift and number.
CREATE TABLE "gift_claim_codes" (
    "id" UUID NOT NULL,
    "gift_id" UUID NOT NULL,
    "number_hash" TEXT NOT NULL,
    "address_hash" TEXT,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gift_claim_codes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "gift_claim_codes_gift_id_number_hash_created_at_idx" ON "gift_claim_codes"("gift_id", "number_hash", "created_at");
CREATE INDEX "gift_claim_codes_number_hash_created_at_idx" ON "gift_claim_codes"("number_hash", "created_at");
CREATE INDEX "gift_claim_codes_address_hash_created_at_idx" ON "gift_claim_codes"("address_hash", "created_at");
ALTER TABLE "gift_claim_codes" ADD CONSTRAINT "gift_claim_codes_gift_id_fkey" FOREIGN KEY ("gift_id") REFERENCES "gifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
