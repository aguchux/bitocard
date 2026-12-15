-- The nightly catalogue sync of every enabled supplier, tracked step by step, and each product's supply.
ALTER TABLE "products" ADD COLUMN "supplied" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "products" ADD COLUMN "supplied_changed_at" TIMESTAMP(3);

-- Today's supply, so the first nightly run reports only what changes from now on.
UPDATE "products" p SET "supplied" = true
WHERE EXISTS (
  SELECT 1 FROM "supplier_products" o JOIN "suppliers" s ON s."code" = o."supplier_code"
  WHERE o."product_id" = p."id" AND o."available" = true AND s."enabled" = true
);

CREATE TABLE "catalogue_runs" (
    "id" UUID NOT NULL,
    "trigger" TEXT NOT NULL,
    "run_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'running',
    "started_by_id" UUID,
    "own" JSONB,
    "summary" JSONB,
    "changes" JSONB,
    "claimed_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    CONSTRAINT "catalogue_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "catalogue_runs_run_date_key" ON "catalogue_runs"("run_date");
CREATE INDEX "catalogue_runs_started_at_idx" ON "catalogue_runs"("started_at");
CREATE INDEX "catalogue_runs_status_idx" ON "catalogue_runs"("status");

CREATE TABLE "catalogue_run_suppliers" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "supplier_code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "sync_run_id" UUID,
    "result" JSONB,
    "error" TEXT,
    "claimed_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    CONSTRAINT "catalogue_run_suppliers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "catalogue_run_suppliers_run_id_supplier_code_key" ON "catalogue_run_suppliers"("run_id", "supplier_code");
ALTER TABLE "catalogue_run_suppliers" ADD CONSTRAINT "catalogue_run_suppliers_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "catalogue_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "catalogue_run_suppliers" ADD CONSTRAINT "catalogue_run_suppliers_supplier_code_fkey" FOREIGN KEY ("supplier_code") REFERENCES "suppliers"("code") ON DELETE CASCADE ON UPDATE CASCADE;
