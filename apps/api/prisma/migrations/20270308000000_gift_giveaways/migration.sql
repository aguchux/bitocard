-- Gifts, phase 5 (docs/BITOCARD_GIFTS_PLAN.md): giveaways. One link, many claims ("the first 100 people get ₦200"),
-- funded by the sender: the sender locks `unit_lock_minor` for each claim, each claim is its own checkout paid from the
-- lock, and each number, email and account claims once.
ALTER TABLE "gifts" ADD COLUMN "claim_limit" INTEGER NOT NULL DEFAULT 1;
-- Places taken: claims on their way plus delivered ones (a failed claim gives its place back).
ALTER TABLE "gifts" ADD COLUMN "claims_used" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "gifts" ADD COLUMN "claims_delivered" INTEGER NOT NULL DEFAULT 0;
-- Giveaways: the most one claim may cost (what was locked for each).
ALTER TABLE "gifts" ADD COLUMN "unit_lock_minor" BIGINT;
-- A giveaway's lock goes down as its claims are delivered (to nothing when each cost all that was locked for it).
ALTER TABLE "gifts" DROP CONSTRAINT "gifts_locked_check";
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_locked_check" CHECK ("face_value_minor" > 0 AND ("locked_minor" > 0 OR ("claim_limit" > 1 AND "locked_minor" = 0)));
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_claims_check" CHECK (
    "claim_limit" >= 1
    AND "claims_delivered" >= 0
    AND "claims_delivered" <= "claims_used"
    AND "claims_used" <= "claim_limit"
    AND ("claim_limit" = 1 OR ("unit_lock_minor" IS NOT NULL AND "unit_lock_minor" > 0 AND "source" = 'store' AND "recipient_email" IS NULL))
);

-- A giveaway's claims: `held` while on its way, `delivered` once delivered (each number, email and account once per
-- giveaway); a failed one becomes `failed` and frees its place. Single gifts never use these outcomes.
CREATE UNIQUE INDEX "gift_claims_giveaway_phone_key" ON "gift_claims"("gift_id", "phone_hash") WHERE "outcome" IN ('held', 'delivered');
CREATE UNIQUE INDEX "gift_claims_giveaway_customer_key" ON "gift_claims"("gift_id", "customer_id") WHERE "outcome" IN ('held', 'delivered') AND "customer_id" IS NOT NULL;
CREATE INDEX "gift_claims_checkout_id_idx" ON "gift_claims"("checkout_id");

ALTER TABLE "gift_settings" ADD COLUMN "max_giveaway_claims" INTEGER NOT NULL DEFAULT 100;
