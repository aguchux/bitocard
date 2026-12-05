-- Every sandbox call made with an API key or a docs "Try it" token, so resellers can see what they sent, what came back
-- and why it failed (SHQ Developers > API logs). Bodies are kept with secrets redacted; rows are deleted after 30 days.
CREATE TABLE "api_request_logs" (
  "id" UUID NOT NULL,
  "reseller_id" UUID NOT NULL,
  "store_id" UUID,
  "mode" "LedgerMode" NOT NULL,
  "api_key_id" UUID,
  "via" TEXT NOT NULL,
  "request_id" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "route" TEXT,
  "status" INTEGER NOT NULL,
  "duration_ms" INTEGER NOT NULL,
  "idempotency_key" TEXT,
  "replayed" BOOLEAN NOT NULL DEFAULT false,
  "error_type" TEXT,
  "error_code" TEXT,
  "error_message" TEXT,
  "error_param" TEXT,
  "object_type" TEXT,
  "object_id" TEXT,
  "request_body" JSONB,
  "response_body" JSONB,
  "user_agent" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "api_request_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "api_request_logs_via_check" CHECK ("via" IN ('api_key', 'docs_token'))
);

CREATE INDEX "api_request_logs_reseller_id_mode_created_at_idx" ON "api_request_logs"("reseller_id", "mode", "created_at");
CREATE INDEX "api_request_logs_reseller_id_object_id_idx" ON "api_request_logs"("reseller_id", "object_id");
CREATE INDEX "api_request_logs_created_at_idx" ON "api_request_logs"("created_at");

ALTER TABLE "api_request_logs" ADD CONSTRAINT "api_request_logs_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
