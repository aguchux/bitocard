-- Fraud controls: one mobile number topped up from many accounts is refused, and Spin and win needs a confirmed number.
CREATE TABLE "fraud_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "recipient_guard" BOOLEAN NOT NULL DEFAULT true,
    "recipient_max_accounts" INTEGER NOT NULL DEFAULT 2,
    "recipient_window_days" INTEGER NOT NULL DEFAULT 30,
    "spin_requires_phone" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,
    CONSTRAINT "fraud_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fraud_settings_one_row" CHECK ("id" = 1),
    CONSTRAINT "fraud_settings_limits" CHECK ("recipient_max_accounts" BETWEEN 1 AND 50 AND "recipient_window_days" BETWEEN 1 AND 365)
);
INSERT INTO "fraud_settings" ("id") VALUES (1);

CREATE TABLE "recipient_uses" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "uses" INTEGER NOT NULL DEFAULT 1,
    "first_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "recipient_uses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recipient_uses_phone_customer_id_key" ON "recipient_uses"("phone", "customer_id");
CREATE INDEX "recipient_uses_phone_last_at_idx" ON "recipient_uses"("phone", "last_at");

-- What came before: every account that already bought for a mobile number, so the limit holds from the start.
INSERT INTO "recipient_uses" ("id", "phone", "customer_id", "store_id", "uses", "first_at", "last_at")
SELECT gen_random_uuid(), q."recipient"->>'phone', c."customer_id", MIN(c."store_id"::text)::uuid, COUNT(*)::int, MIN(c."created_at"), MAX(c."created_at")
FROM "checkouts" c
JOIN "quotes" q ON q."id" = c."quote_id"
WHERE c."status" IN ('paid', 'completed', 'refund_pending', 'refunded') AND q."recipient"->>'phone' IS NOT NULL
GROUP BY q."recipient"->>'phone', c."customer_id";

CREATE TABLE "recipient_flags" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "accounts" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "first_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "recipient_flags_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recipient_flags_phone_customer_id_key" ON "recipient_flags"("phone", "customer_id");
CREATE INDEX "recipient_flags_last_at_idx" ON "recipient_flags"("last_at");

CREATE TABLE "blocked_recipients" (
    "phone" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "blocked_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "blocked_recipients_pkey" PRIMARY KEY ("phone")
);

-- Spin and win once per mobile number.
ALTER TABLE "spin_allowances" ADD COLUMN "phone" TEXT;
CREATE INDEX "spin_allowances_mode_phone_idx" ON "spin_allowances"("mode", "phone");
