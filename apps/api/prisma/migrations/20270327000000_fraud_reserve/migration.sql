-- Helen's fraud reserve: money taken from accounts flagged for fraud before they are deleted.
ALTER TYPE "AccountKind" ADD VALUE 'fraud_reserve';

ALTER TABLE "helen_settings" ADD COLUMN "fraud_sweep" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "fraud_reserve_credits" (
    "id" UUID NOT NULL,
    "suspect_id" UUID,
    "kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "sources" JSONB NOT NULL,
    "email" TEXT NOT NULL,
    "account_name" TEXT NOT NULL,
    "metadata" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returned_at" TIMESTAMP(3),
    "returned_by_id" UUID,
    "return_reason" TEXT,
    CONSTRAINT "fraud_reserve_credits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fraud_reserve_credits_amount_positive" CHECK ("amount_minor" > 0)
);

CREATE UNIQUE INDEX "fraud_reserve_credits_reference_key" ON "fraud_reserve_credits"("reference");
CREATE INDEX "fraud_reserve_credits_subject_id_idx" ON "fraud_reserve_credits"("subject_id");
CREATE INDEX "fraud_reserve_credits_suspect_id_idx" ON "fraud_reserve_credits"("suspect_id");
CREATE INDEX "fraud_reserve_credits_created_at_idx" ON "fraud_reserve_credits"("created_at");
