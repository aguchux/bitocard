-- The app's contact picker: how many contact numbers each customer checked against BitoCard a day (a count only, never
-- the numbers), to hold them to the daily limit.
CREATE TABLE "contact_lookup_days" (
    "customer_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "numbers" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "contact_lookup_days_pkey" PRIMARY KEY ("customer_id", "day"),
    CONSTRAINT "contact_lookup_days_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
