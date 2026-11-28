-- The startup allowance and the reseller welcome bonus are retired (28 November 2026): their switches and notices go.
-- Ledger accounts and entries stay, as entries are never deleted.
DELETE FROM "feature_switches" WHERE "key" IN ('startup_allowance', 'welcome_bonus');
DELETE FROM "notification_preferences" WHERE "type" IN ('startup_allowance.granted', 'startup_allowance.revoked');
DELETE FROM "notifications" WHERE "type" IN ('startup_allowance.granted', 'startup_allowance.revoked');

-- BitoCard's own customers' promotions: welcome, top-up and referral bonuses, paid as store credit.
ALTER TABLE "customers" ADD COLUMN "signup_channel" TEXT;
ALTER TABLE "customers" ADD COLUMN "referral_code" TEXT;
ALTER TABLE "customers" ADD COLUMN "referred_by_id" UUID;
CREATE UNIQUE INDEX "customers_referral_code_key" ON "customers"("referral_code");
ALTER TABLE "customers" ADD CONSTRAINT "customers_referred_by_id_fkey" FOREIGN KEY ("referred_by_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_signup_channel_check" CHECK ("signup_channel" IS NULL OR "signup_channel" IN ('web', 'app'));

CREATE TABLE "promotion_settings" (
    "id" TEXT NOT NULL DEFAULT 'bitocard',
    "welcome_enabled" BOOLEAN NOT NULL DEFAULT false,
    "welcome_web_cents" INTEGER NOT NULL DEFAULT 0,
    "welcome_app_cents" INTEGER NOT NULL DEFAULT 0,
    "top_up_enabled" BOOLEAN NOT NULL DEFAULT false,
    "top_up_bps" INTEGER NOT NULL DEFAULT 0,
    "top_up_max_cents" INTEGER,
    "top_up_starts_at" TIMESTAMP(3),
    "top_up_ends_at" TIMESTAMP(3),
    "referral_enabled" BOOLEAN NOT NULL DEFAULT false,
    "referral_cents" INTEGER NOT NULL DEFAULT 0,
    "referral_daily_limit" INTEGER NOT NULL DEFAULT 10,
    "referral_total_limit" INTEGER,
    "countries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "promotion_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "promotion_settings_amounts_check" CHECK (
      "welcome_web_cents" BETWEEN 0 AND 10000 AND "welcome_app_cents" BETWEEN 0 AND 10000
      AND "top_up_bps" BETWEEN 0 AND 5000 AND ("top_up_max_cents" IS NULL OR "top_up_max_cents" > 0)
      AND "referral_cents" BETWEEN 0 AND 10000 AND "referral_daily_limit" BETWEEN 1 AND 1000
      AND ("referral_total_limit" IS NULL OR "referral_total_limit" > 0)
      AND ("top_up_starts_at" IS NULL OR "top_up_ends_at" IS NULL OR "top_up_ends_at" > "top_up_starts_at")
    )
);
INSERT INTO "promotion_settings" ("id") VALUES ('bitocard');

CREATE TABLE "promotion_grants" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "currency" VARCHAR(10) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "source_id" TEXT NOT NULL,
    "channel" TEXT,
    "email_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "promotion_grants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "promotion_grants_kind_check" CHECK ("kind" IN ('welcome', 'top_up', 'referral') AND "amount_minor" > 0)
);
CREATE UNIQUE INDEX "promotion_grants_kind_source_id_key" ON "promotion_grants"("kind", "source_id");
CREATE INDEX "promotion_grants_customer_id_created_at_idx" ON "promotion_grants"("customer_id", "created_at");
CREATE INDEX "promotion_grants_kind_email_hash_idx" ON "promotion_grants"("kind", "email_hash");
ALTER TABLE "promotion_grants" ADD CONSTRAINT "promotion_grants_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "referral_visit_days" (
    "customer_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "channel" TEXT NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "referral_visit_days_pkey" PRIMARY KEY ("customer_id", "day", "channel")
);
