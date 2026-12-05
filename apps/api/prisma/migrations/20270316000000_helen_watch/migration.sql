-- Helen's watch: suspicious accounts for admins to act on, her settings, blocked email addresses, and admins' deletions in 24 hours.
ALTER TABLE "email_domain_closures" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'email_domain';
ALTER TABLE "email_domain_closures" ADD COLUMN "reason" TEXT;
ALTER TABLE "email_domain_closures" ADD COLUMN "requested_by_id" UUID;

CREATE TABLE "helen_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "watch_enabled" BOOLEAN NOT NULL DEFAULT true,
    "min_score" INTEGER NOT NULL DEFAULT 5,
    "ai_review" BOOLEAN NOT NULL DEFAULT true,
    "ai_min_score" INTEGER NOT NULL DEFAULT 70,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,
    CONSTRAINT "helen_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "helen_settings_one_row" CHECK ("id" = 1),
    CONSTRAINT "helen_settings_min_score" CHECK ("min_score" BETWEEN 1 AND 100),
    CONSTRAINT "helen_settings_ai_min_score" CHECK ("ai_min_score" BETWEEN 1 AND 100)
);
INSERT INTO "helen_settings" ("id") VALUES (1);

CREATE TABLE "helen_suspects" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "signals" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "ai_score" INTEGER,
    "ai_verdict" TEXT,
    "ai_reason" TEXT,
    "ai_reviewed_at" TIMESTAMP(3),
    "ai_signals_hash" TEXT,
    "dismissed_ai_score" INTEGER,
    "action" TEXT,
    "action_detail" JSONB,
    "note" TEXT,
    "dismissed_score" INTEGER,
    "decided_at" TIMESTAMP(3),
    "decided_by_id" UUID,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "helen_suspects_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "helen_suspects_kind" CHECK ("kind" IN ('customer', 'reseller')),
    CONSTRAINT "helen_suspects_status" CHECK ("status" IN ('watching', 'open', 'dismissed', 'actioned'))
);
CREATE UNIQUE INDEX "helen_suspects_kind_subject_id_key" ON "helen_suspects"("kind", "subject_id");
CREATE INDEX "helen_suspects_status_score_idx" ON "helen_suspects"("status", "score");

CREATE TABLE "blocked_emails" (
    "email_hash" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "blocked_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "blocked_emails_pkey" PRIMARY KEY ("email_hash")
);
