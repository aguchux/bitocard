-- Withdrawals paid as a Tremendous reward, emailed to the person's own confirmed address: resellers' earnings, and
-- customers' wallet money from top-ups and sales once the payout hold has passed.
ALTER TYPE "PayoutAccountKind" ADD VALUE IF NOT EXISTS 'tremendous';

-- Customers' payout accounts say what they are, as resellers' do (existing ones are bank accounts).
ALTER TABLE "customer_bank_accounts" ADD COLUMN "kind" "PayoutAccountKind" NOT NULL DEFAULT 'bank';

-- Each Tremendous payout's reward and how its email delivery stands, so a bounced email can be resent or the reward
-- cancelled (money returned) before it is redeemed; customers can also hide finished rewards from their list.
ALTER TABLE "payouts" ADD COLUMN "reward_id" TEXT;
ALTER TABLE "payouts" ADD COLUMN "delivery_status" TEXT;
ALTER TABLE "payouts" ADD COLUMN "delivery_checked_at" TIMESTAMP(3);
ALTER TABLE "payouts" ADD COLUMN "cancelled_at" TIMESTAMP(3);
ALTER TABLE "customer_payouts" ADD COLUMN "reward_id" TEXT;
ALTER TABLE "customer_payouts" ADD COLUMN "delivery_status" TEXT;
ALTER TABLE "customer_payouts" ADD COLUMN "delivery_checked_at" TIMESTAMP(3);
ALTER TABLE "customer_payouts" ADD COLUMN "cancelled_at" TIMESTAMP(3);
ALTER TABLE "customer_payouts" ADD COLUMN "hidden_at" TIMESTAMP(3);
CREATE INDEX "payouts_provider_status_idx" ON "payouts"("provider", "status");
CREATE INDEX "customer_payouts_provider_status_idx" ON "customer_payouts"("provider", "status");
