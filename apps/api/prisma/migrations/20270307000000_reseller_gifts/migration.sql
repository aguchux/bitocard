-- Gifts, phase 4 (docs/BITOCARD_GIFTS_PLAN.md): resellers' own systems make gifts through the API for their customers,
-- paid from the reseller's wallet (a hold) instead of a store customer's; a claim then places an ordinary order.
ALTER TABLE "gifts" ALTER COLUMN "sender_id" DROP NOT NULL;
ALTER TABLE "gifts" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'store';
ALTER TABLE "gifts" ADD COLUMN "customer_reference" TEXT;
ALTER TABLE "gifts" ADD COLUMN "hold_id" UUID;
ALTER TABLE "gifts" ADD COLUMN "order_id" UUID;
-- The sandbox only: the outcome a claim's order simulates (as `simulate` on POST /v1/orders).
ALTER TABLE "gifts" ADD COLUMN "simulate" TEXT;
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_source_check" CHECK (
    ("source" = 'store' AND "sender_id" IS NOT NULL)
    OR ("source" = 'api' AND "sender_id" IS NULL AND "customer_reference" IS NOT NULL)
);
CREATE UNIQUE INDEX "gifts_order_id_key" ON "gifts"("order_id");
CREATE INDEX "gifts_reseller_id_mode_created_at_idx" ON "gifts"("reseller_id", "mode", "created_at");

-- The gift an order was placed for (a claim of an API gift), so its outcome settles the gift.
ALTER TABLE "orders" ADD COLUMN "gift_id" UUID;
CREATE INDEX "orders_gift_id_idx" ON "orders"("gift_id");
