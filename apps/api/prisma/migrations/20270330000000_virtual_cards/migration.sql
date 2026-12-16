-- Virtual cards (the owner's decision, 16 December 2026; docs/BITOCARD_VIRTUAL_CARDS_PLAN.md): prepaid US dollar cards
-- from a licensed issuer, BitoCard the programme manager. Phase 1: the records and the ledger accounts. No card number,
-- CVV or full expiry date is ever stored.
-- CreateEnum
CREATE TYPE "CardholderOwner" AS ENUM ('customer', 'reseller_customer', 'reseller');

-- CreateEnum
CREATE TYPE "CardholderStatus" AS ENUM ('pending', 'approved', 'rejected', 'suspended');

-- CreateEnum
CREATE TYPE "CardStatus" AS ENUM ('creating', 'active', 'frozen', 'terminating', 'terminated', 'failed');

-- CreateEnum
CREATE TYPE "CardMovementKind" AS ENUM ('fund', 'unload', 'termination_refund');

-- CreateEnum
CREATE TYPE "CardMovementStatus" AS ENUM ('pending', 'succeeded', 'failed', 'unclear');

-- CreateEnum
CREATE TYPE "CardTransactionKind" AS ENUM ('authorisation', 'settlement', 'reversal', 'refund', 'decline', 'fee');

-- CreateEnum
CREATE TYPE "CardTransactionStatus" AS ENUM ('pending', 'settled', 'reversed', 'declined');

-- CreateEnum
CREATE TYPE "CardWebhookStatus" AS ENUM ('received', 'processed', 'unhandled', 'failed');



ALTER TYPE "AccountKind" ADD VALUE 'card_float';
ALTER TYPE "AccountKind" ADD VALUE 'card_balance';
ALTER TYPE "AccountKind" ADD VALUE 'card_authorised';
ALTER TYPE "AccountKind" ADD VALUE 'card_funding_pending';
ALTER TYPE "AccountKind" ADD VALUE 'card_revenue';
ALTER TYPE "AccountKind" ADD VALUE 'card_costs';

-- CreateTable
CREATE TABLE "card_programs" (
    "id" UUID NOT NULL,
    "issuer" TEXT NOT NULL,
    "country" CHAR(2) NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "brand" TEXT NOT NULL DEFAULT 'visa',
    "issuer_program" TEXT,
    "max_cards_per_holder" INTEGER NOT NULL DEFAULT 3,
    "min_load_cents" INTEGER NOT NULL DEFAULT 500,
    "max_balance_cents" INTEGER NOT NULL DEFAULT 250000,
    "daily_load_cents" INTEGER NOT NULL DEFAULT 250000,
    "monthly_load_cents" INTEGER NOT NULL DEFAULT 1000000,
    "creation_fee_cents" INTEGER NOT NULL DEFAULT 300,
    "funding_fee_bps" INTEGER NOT NULL DEFAULT 150,
    "funding_fee_min_cents" INTEGER NOT NULL DEFAULT 100,
    "monthly_fee_cents" INTEGER NOT NULL DEFAULT 0,
    "unload_fee_cents" INTEGER NOT NULL DEFAULT 0,
    "decline_limit" INTEGER NOT NULL DEFAULT 3,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "card_programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cardholders" (
    "id" UUID NOT NULL,
    "owner_kind" "CardholderOwner" NOT NULL,
    "customer_id" UUID,
    "reseller_id" UUID NOT NULL,
    "customer_reference" TEXT,
    "issuer" TEXT NOT NULL,
    "issuer_cardholder_id" TEXT,
    "mode" "LedgerMode" NOT NULL,
    "status" "CardholderStatus" NOT NULL DEFAULT 'pending',
    "status_reason" TEXT,
    "identity_verification_id" UUID,
    "reference" TEXT NOT NULL,
    "consented_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cardholders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cards" (
    "id" UUID NOT NULL,
    "cardholder_id" UUID NOT NULL,
    "reseller_id" UUID NOT NULL,
    "store_id" UUID,
    "mode" "LedgerMode" NOT NULL,
    "issuer" TEXT NOT NULL,
    "issuer_card_id" TEXT,
    "reference" TEXT NOT NULL,
    "status" "CardStatus" NOT NULL DEFAULT 'creating',
    "brand" TEXT,
    "last4" CHAR(4),
    "exp_month" INTEGER,
    "exp_year" INTEGER,
    "label" TEXT,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "balance_minor" BIGINT NOT NULL DEFAULT 0,
    "limits" JSONB,
    "frozen_by" TEXT,
    "decline_count" INTEGER NOT NULL DEFAULT 0,
    "status_reason" TEXT,
    "last_swept_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "terminated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_movements" (
    "id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "kind" "CardMovementKind" NOT NULL,
    "reference" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "source_currency" CHAR(3) NOT NULL,
    "source_amount_minor" BIGINT NOT NULL,
    "rate" TEXT,
    "fee_minor" BIGINT NOT NULL DEFAULT 0,
    "status" "CardMovementStatus" NOT NULL DEFAULT 'pending',
    "issuer_movement_id" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "next_check_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "card_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_transactions" (
    "id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "issuer_transaction_id" TEXT NOT NULL,
    "kind" "CardTransactionKind" NOT NULL,
    "status" "CardTransactionStatus" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "merchant_amount_minor" BIGINT,
    "merchant_currency" CHAR(3),
    "merchant_name" TEXT,
    "merchant_country" CHAR(2),
    "mcc" VARCHAR(4),
    "decline_reason" TEXT,
    "parent_id" UUID,
    "authorised_at" TIMESTAMP(3),
    "settled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "card_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_webhooks" (
    "id" UUID NOT NULL,
    "issuer" TEXT NOT NULL,
    "body_hash" TEXT NOT NULL,
    "body_encrypted" TEXT NOT NULL,
    "event_type" TEXT,
    "event_id" TEXT,
    "issuer_card_id" TEXT,
    "reference" TEXT,
    "status" "CardWebhookStatus" NOT NULL DEFAULT 'received',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "card_webhooks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_reconciliations" (
    "id" UUID NOT NULL,
    "issuer" TEXT NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "day" DATE NOT NULL,
    "issuer_float" BIGINT,
    "ledger_float" BIGINT NOT NULL,
    "cards_checked" INTEGER NOT NULL DEFAULT 0,
    "mismatches" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_reveals" (
    "id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "viewer_kind" TEXT NOT NULL,
    "viewer_id" TEXT,
    "channel" TEXT NOT NULL,
    "ip_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_reveals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "card_programs_issuer_country_mode_key" ON "card_programs"("issuer", "country", "mode");

-- CreateIndex
CREATE UNIQUE INDEX "cardholders_reference_key" ON "cardholders"("reference");

-- CreateIndex
CREATE INDEX "cardholders_customer_id_idx" ON "cardholders"("customer_id");

-- CreateIndex
CREATE INDEX "cardholders_reseller_id_customer_reference_idx" ON "cardholders"("reseller_id", "customer_reference");

-- CreateIndex
CREATE UNIQUE INDEX "cardholders_issuer_mode_issuer_cardholder_id_key" ON "cardholders"("issuer", "mode", "issuer_cardholder_id");

-- CreateIndex
CREATE UNIQUE INDEX "cards_reference_key" ON "cards"("reference");

-- CreateIndex
CREATE INDEX "cards_cardholder_id_idx" ON "cards"("cardholder_id");

-- CreateIndex
CREATE INDEX "cards_reseller_id_created_at_idx" ON "cards"("reseller_id", "created_at");

-- CreateIndex
CREATE INDEX "cards_status_updated_at_idx" ON "cards"("status", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "cards_issuer_mode_issuer_card_id_key" ON "cards"("issuer", "mode", "issuer_card_id");

-- CreateIndex
CREATE UNIQUE INDEX "card_movements_reference_key" ON "card_movements"("reference");

-- CreateIndex
CREATE INDEX "card_movements_card_id_created_at_idx" ON "card_movements"("card_id", "created_at");

-- CreateIndex
CREATE INDEX "card_movements_status_next_check_at_idx" ON "card_movements"("status", "next_check_at");

-- CreateIndex
CREATE INDEX "card_transactions_card_id_created_at_idx" ON "card_transactions"("card_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "card_transactions_card_id_issuer_transaction_id_key" ON "card_transactions"("card_id", "issuer_transaction_id");

-- CreateIndex
CREATE INDEX "card_webhooks_status_next_attempt_at_idx" ON "card_webhooks"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "card_webhooks_issuer_event_id_idx" ON "card_webhooks"("issuer", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "card_webhooks_issuer_body_hash_key" ON "card_webhooks"("issuer", "body_hash");

-- CreateIndex
CREATE UNIQUE INDEX "card_reconciliations_issuer_mode_day_key" ON "card_reconciliations"("issuer", "mode", "day");

-- CreateIndex
CREATE INDEX "card_reveals_card_id_created_at_idx" ON "card_reveals"("card_id", "created_at");

-- AddForeignKey
ALTER TABLE "cardholders" ADD CONSTRAINT "cardholders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cardholders" ADD CONSTRAINT "cardholders_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_cardholder_id_fkey" FOREIGN KEY ("cardholder_id") REFERENCES "cardholders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_movements" ADD CONSTRAINT "card_movements_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_transactions" ADD CONSTRAINT "card_transactions_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_reveals" ADD CONSTRAINT "card_reveals_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Amounts are positive, mirrored balances never negative, and only the last four digits of a card number fit.
ALTER TABLE "cards" ADD CONSTRAINT "cards_balance_non_negative" CHECK ("balance_minor" >= 0);
ALTER TABLE "cards" ADD CONSTRAINT "cards_last4_digits" CHECK ("last4" IS NULL OR "last4" ~ '^[0-9]{4}$');
ALTER TABLE "card_movements" ADD CONSTRAINT "card_movements_amount_positive" CHECK ("amount_minor" > 0 AND "source_amount_minor" > 0 AND "fee_minor" >= 0);
ALTER TABLE "card_transactions" ADD CONSTRAINT "card_transactions_amount_non_negative" CHECK ("amount_minor" >= 0);
ALTER TABLE "card_programs" ADD CONSTRAINT "card_programs_limits" CHECK ("max_cards_per_holder" BETWEEN 1 AND 10 AND "decline_limit" BETWEEN 2 AND 11 AND "funding_fee_bps" BETWEEN 0 AND 2000 AND "min_load_cents" > 0);
