-- The best-known throwaway providers are blocked by default.
UPDATE "email_domains" SET "blocked" = true, "blocked_at" = CURRENT_TIMESTAMP, "note" = COALESCE("note", 'Blocked by default: a well-known throwaway provider.'), "updated_at" = CURRENT_TIMESTAMP WHERE "popular" AND NOT "blocked";

-- Accounts found on a blocked email domain: warned, then closed 24 hours later unless the address changed, the domain
-- was allowed again, an admin spared it, or money or open orders keep it.
CREATE TABLE "email_domain_closures" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "domain" TEXT NOT NULL,
    "found_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "close_after" TIMESTAMP(3) NOT NULL,
    "warned_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "cleared_at" TIMESTAMP(3),
    "cleared_reason" TEXT,
    "kept_reason" TEXT,
    "spared_at" TIMESTAMP(3),
    "spared_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_domain_closures_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_domain_closures_kind_check" CHECK ("kind" IN ('customer', 'user'))
);
CREATE UNIQUE INDEX "email_domain_closures_kind_subject_id_key" ON "email_domain_closures"("kind", "subject_id");
CREATE INDEX "email_domain_closures_close_after_idx" ON "email_domain_closures"("close_after");
