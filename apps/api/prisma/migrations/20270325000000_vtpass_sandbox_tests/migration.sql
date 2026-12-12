-- Admins' runs against VTpass's sandbox, one per service and scenario, with the request_id VTpass asks for at sign-off.
CREATE TABLE "vtpass_sandbox_tests" (
    "id" UUID NOT NULL,
    "service_id" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "scenario" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "response_code" TEXT,
    "response_description" TEXT,
    "transaction_id" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "last_error" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "checked_at" TIMESTAMP(3),
    CONSTRAINT "vtpass_sandbox_tests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vtpass_sandbox_tests_scenario_check" CHECK ("scenario" IN ('success', 'pending', 'unexpected', 'no_response', 'timeout', 'failed'))
);
CREATE UNIQUE INDEX "vtpass_sandbox_tests_request_id_key" ON "vtpass_sandbox_tests"("request_id");
CREATE INDEX "vtpass_sandbox_tests_created_at_idx" ON "vtpass_sandbox_tests"("created_at");
