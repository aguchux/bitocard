-- Emails to people whose static bank account was refused: by an admin (once a day at most) or by Helen after 24 hours.
CREATE TABLE "static_account_nudges" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "mode" "LedgerMode" NOT NULL,
    "reseller_id" UUID NOT NULL,
    "customer_id" UUID,
    "sent_by" TEXT NOT NULL,
    "actor_id" UUID,
    "email" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "static_account_nudges_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "static_account_nudges_reseller_id_customer_id_created_at_idx" ON "static_account_nudges"("reseller_id", "customer_id", "created_at");
