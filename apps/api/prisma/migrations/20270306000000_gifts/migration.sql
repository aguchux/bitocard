-- Gifts (docs/BITOCARD_GIFTS_PLAN.md, phase 1): airtime a customer pays for now and someone else claims by its link.
CREATE TABLE "gifts" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "store_id" UUID NOT NULL,
    "reseller_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "kind" TEXT NOT NULL,
    "visibility" TEXT NOT NULL,
    "country" CHAR(2) NOT NULL,
    "network" TEXT,
    "product_id" UUID,
    "face_value_minor" BIGINT NOT NULL,
    "face_currency" CHAR(3) NOT NULL,
    "locked_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "message" TEXT,
    "sender_name" TEXT NOT NULL,
    "recipient_email" TEXT,
    "token_hash" TEXT NOT NULL,
    "token_sealed" TEXT NOT NULL,
    "terms_version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "claim_failures" INTEGER NOT NULL DEFAULT 0,
    "claimer_id" UUID,
    "claimer_phone" TEXT,
    "claimed_at" TIMESTAMP(3),
    "checkout_id" UUID,
    "failure_reason" TEXT,
    "ended_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gifts_kind_check" CHECK ("kind" IN ('airtime', 'data', 'gift_card')),
    CONSTRAINT "gifts_visibility_check" CHECK ("visibility" IN ('public', 'private')),
    CONSTRAINT "gifts_status_check" CHECK ("status" IN ('open', 'claiming', 'claimed', 'failed', 'expired', 'cancelled')),
    CONSTRAINT "gifts_locked_check" CHECK ("locked_minor" > 0 AND "face_value_minor" > 0)
);
CREATE UNIQUE INDEX "gifts_number_key" ON "gifts"("number");
CREATE UNIQUE INDEX "gifts_token_hash_key" ON "gifts"("token_hash");
CREATE UNIQUE INDEX "gifts_checkout_id_key" ON "gifts"("checkout_id");
CREATE INDEX "gifts_sender_id_created_at_idx" ON "gifts"("sender_id", "created_at");
CREATE INDEX "gifts_status_expires_at_idx" ON "gifts"("status", "expires_at");
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "gift_claims" (
    "id" UUID NOT NULL,
    "gift_id" UUID NOT NULL,
    "customer_id" UUID,
    "phone_hash" TEXT,
    "outcome" TEXT NOT NULL,
    "code" TEXT,
    "checkout_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gift_claims_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "gift_claims_gift_id_created_at_idx" ON "gift_claims"("gift_id", "created_at");
CREATE INDEX "gift_claims_phone_hash_created_at_idx" ON "gift_claims"("phone_hash", "created_at");
ALTER TABLE "gift_claims" ADD CONSTRAINT "gift_claims_gift_id_fkey" FOREIGN KEY ("gift_id") REFERENCES "gifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "gift_settings" (
    "country" CHAR(2) NOT NULL,
    "max_open_per_sender" INTEGER NOT NULL,
    "max_gift_minor" BIGINT,
    "max_locked_minor" BIGINT,
    "max_per_day" INTEGER NOT NULL,
    "default_expiry_days" INTEGER NOT NULL,
    "max_expiry_days" INTEGER NOT NULL,
    "claims_per_phone_day" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gift_settings_pkey" PRIMARY KEY ("country"),
    CONSTRAINT "gift_settings_expiry_check" CHECK ("default_expiry_days" BETWEEN 1 AND "max_expiry_days" AND "max_expiry_days" <= 365)
);

ALTER TABLE "checkouts" ADD COLUMN "gift_id" UUID;
CREATE INDEX "checkouts_gift_id_idx" ON "checkouts"("gift_id");
