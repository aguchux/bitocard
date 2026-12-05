-- The human check: a sliding puzzle before signing in or up, tracked for admins.
CREATE TABLE "human_check_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "customer_signin" BOOLEAN NOT NULL DEFAULT true,
    "customer_signup" BOOLEAN NOT NULL DEFAULT true,
    "reseller_signin" BOOLEAN NOT NULL DEFAULT true,
    "reseller_signup" BOOLEAN NOT NULL DEFAULT true,
    "app_exempt" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,
    CONSTRAINT "human_check_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "human_check_settings_one_row" CHECK ("id" = 1)
);
INSERT INTO "human_check_settings" ("id") VALUES (1);

CREATE TABLE "human_challenges" (
    "id" UUID NOT NULL,
    "surface" TEXT NOT NULL,
    "answer_x" INTEGER NOT NULL,
    "piece_y" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "passed_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "token_hash" TEXT,
    "token_expires_at" TIMESTAMP(3),
    "used_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "human_challenges_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "human_challenges_token_hash_key" ON "human_challenges"("token_hash");
CREATE INDEX "human_challenges_created_at_idx" ON "human_challenges"("created_at");

CREATE TABLE "human_check_events" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "surface" TEXT NOT NULL,
    "challenge_id" UUID,
    "ip" TEXT,
    "user_agent" TEXT,
    "email" TEXT,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "human_check_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "human_check_events_created_at_idx" ON "human_check_events"("created_at");
CREATE INDEX "human_check_events_kind_created_at_idx" ON "human_check_events"("kind", "created_at");
CREATE INDEX "human_check_events_ip_created_at_idx" ON "human_check_events"("ip", "created_at");
