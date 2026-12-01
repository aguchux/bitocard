-- Admins' runs against Prestmit's sandbox, with Prestmit's references and webhooks, to show Prestmit before going live.
CREATE TABLE "prestmit_sandbox_tests" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "unique_identifier" TEXT NOT NULL,
    "provider_reference" TEXT,
    "status" TEXT NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "last_error" TEXT,
    "webhooks" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "checked_at" TIMESTAMP(3),
    CONSTRAINT "prestmit_sandbox_tests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "prestmit_sandbox_tests_kind_check" CHECK ("kind" IN ('sell_approved', 'sell_rejected', 'buy', 'withdrawal'))
);
CREATE UNIQUE INDEX "prestmit_sandbox_tests_unique_identifier_key" ON "prestmit_sandbox_tests"("unique_identifier");
CREATE INDEX "prestmit_sandbox_tests_created_at_idx" ON "prestmit_sandbox_tests"("created_at");
