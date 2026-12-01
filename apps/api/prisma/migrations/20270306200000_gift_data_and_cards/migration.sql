-- Data and gift card gifts (docs/BITOCARD_GIFTS_PLAN.md, phase 3): a gift card is claimed to an email address (kept
-- encrypted), its price locked with a cushion set per market; when the price moves past it the gift waits for its
-- sender to add the difference (`needs_minor`) or cancel.
ALTER TABLE "gifts" ADD COLUMN "claimer_email" TEXT;
ALTER TABLE "gifts" ADD COLUMN "needs_minor" BIGINT;
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_needs_check" CHECK ("needs_minor" IS NULL OR "needs_minor" > 0);
ALTER TABLE "gift_settings" ADD COLUMN "price_cushion_bps" INTEGER NOT NULL DEFAULT 500;
ALTER TABLE "gift_settings" ADD CONSTRAINT "gift_settings_cushion_check" CHECK ("price_cushion_bps" BETWEEN 0 AND 5000);
