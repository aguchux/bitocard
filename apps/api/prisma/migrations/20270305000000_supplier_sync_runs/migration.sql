-- Catalogue syncs done a chunk at a time (Prestmit's whole catalogue, priced card by card), carried on by the
-- supplier-sync job from where they stopped, so a restart or deploy never loses one.
CREATE TABLE "supplier_sync_runs" (
    "id" UUID NOT NULL,
    "supplier_code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "scope_index" INTEGER NOT NULL DEFAULT 0,
    "page" INTEGER NOT NULL DEFAULT 1,
    "pages_done" INTEGER NOT NULL DEFAULT 0,
    "pages_total" INTEGER,
    "offers_saved" INTEGER NOT NULL DEFAULT 0,
    "products_created" INTEGER NOT NULL DEFAULT 0,
    "offers_withdrawn" INTEGER NOT NULL DEFAULT 0,
    "stats" JSONB NOT NULL DEFAULT '{}',
    "failures" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "claimed_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "supplier_sync_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_sync_runs_status_check" CHECK ("status" IN ('running', 'done', 'failed'))
);

CREATE INDEX "supplier_sync_runs_supplier_code_started_at_idx" ON "supplier_sync_runs"("supplier_code", "started_at");

-- One running sync per supplier.
CREATE UNIQUE INDEX "supplier_sync_runs_one_running" ON "supplier_sync_runs"("supplier_code") WHERE "status" = 'running';

ALTER TABLE "supplier_sync_runs" ADD CONSTRAINT "supplier_sync_runs_supplier_code_fkey" FOREIGN KEY ("supplier_code") REFERENCES "suppliers"("code") ON DELETE CASCADE ON UPDATE CASCADE;
