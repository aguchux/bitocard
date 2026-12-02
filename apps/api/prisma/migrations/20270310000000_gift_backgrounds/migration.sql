-- Bito-Gift banners: a sender may put their own picture (an event, an idea, a promotion) behind a gift's card. The
-- picture is uploaded first (checked, metadata removed, stored public: anyone with the gift's link sees it), then named
-- when the gift is sent; the gift keeps its address.
CREATE TABLE "gift_backgrounds" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gift_backgrounds_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "gift_backgrounds_customer_id_created_at_idx" ON "gift_backgrounds"("customer_id", "created_at");
ALTER TABLE "gift_backgrounds" ADD CONSTRAINT "gift_backgrounds_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "gifts" ADD COLUMN "background_url" TEXT;
