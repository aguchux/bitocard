-- Accounts on blocked email domains: money they hold moves to the fraud reserve before they are deleted.
ALTER TABLE "fraud_reserve_credits" ADD COLUMN "closure_id" UUID;
CREATE INDEX "fraud_reserve_credits_closure_id_idx" ON "fraud_reserve_credits"("closure_id");
