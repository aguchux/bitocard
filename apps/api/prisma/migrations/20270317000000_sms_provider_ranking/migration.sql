-- Each market ranks its SMS providers for phone codes (Termii, Africa's Talking…): a code goes through the first that is
-- set up and moves down the list when one refuses. `sms_provider` stays as the first of them, for code that reads it.
ALTER TABLE "countries" ADD COLUMN "sms_providers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
UPDATE "countries" SET "sms_providers" = ARRAY["sms_provider"] WHERE "sms_provider" IS NOT NULL;
