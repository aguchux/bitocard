-- Withdrawals paid as a Tremendous reward, emailed to the person's own confirmed address: resellers' earnings, and
-- customers' wallet money from top-ups and sales once the payout hold has passed.
ALTER TYPE "PayoutAccountKind" ADD VALUE IF NOT EXISTS 'tremendous';

-- Customers' payout accounts say what they are, as resellers' do (existing ones are bank accounts).
ALTER TABLE "customer_bank_accounts" ADD COLUMN "kind" "PayoutAccountKind" NOT NULL DEFAULT 'bank';
