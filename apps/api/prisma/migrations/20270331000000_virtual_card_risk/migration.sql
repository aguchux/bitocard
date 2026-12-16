-- Virtual cards phase 6: risk limits per programme (new holders, loads a day, blocked merchant categories) and holders'
-- disputes of card transactions.
ALTER TABLE "card_programs"
  ADD COLUMN "new_holder_daily_load_cents" INTEGER NOT NULL DEFAULT 50000,
  ADD COLUMN "new_holder_max_balance_cents" INTEGER NOT NULL DEFAULT 50000,
  ADD COLUMN "holder_daily_loads" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "blocked_mccs" TEXT[] NOT NULL DEFAULT ARRAY['4829', '6051', '6540', '7800', '7801', '7802', '7995']::TEXT[];

CREATE TABLE "card_disputes" (
    "id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "reason" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "reference" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "issuer_dispute_id" TEXT,
    "fee_minor" BIGINT NOT NULL DEFAULT 0,
    "holder_at_fault" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "filed_at" TIMESTAMP(3),
    "decided_at" TIMESTAMP(3),
    "next_check_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "card_disputes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "card_disputes_transaction_id_key" ON "card_disputes"("transaction_id");
CREATE UNIQUE INDEX "card_disputes_dispute_id_key" ON "card_disputes"("dispute_id");
CREATE UNIQUE INDEX "card_disputes_reference_key" ON "card_disputes"("reference");
CREATE INDEX "card_disputes_card_id_idx" ON "card_disputes"("card_id");
CREATE INDEX "card_disputes_status_next_check_at_idx" ON "card_disputes"("status", "next_check_at");

ALTER TABLE "card_disputes" ADD CONSTRAINT "card_disputes_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Disputes about a virtual card payment.
ALTER TABLE "disputes" DROP CONSTRAINT "disputes_topic_check";
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_topic_check" CHECK ("topic" IN ('order', 'payment', 'funding', 'trade', 'other', 'card'));
