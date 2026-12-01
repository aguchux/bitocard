-- Public gifts (docs/BITOCARD_GIFTS_PLAN.md, phase 2): claimed by anyone with the link, signed in or not, so claims
-- are also limited per address (kept only as an HMAC).
ALTER TABLE "gift_claims" ADD COLUMN "address_hash" TEXT;
CREATE INDEX "gift_claims_address_hash_created_at_idx" ON "gift_claims"("address_hash", "created_at");
ALTER TABLE "gift_settings" ADD COLUMN "claims_per_address_day" INTEGER NOT NULL DEFAULT 20;
