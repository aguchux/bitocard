-- US dollar funding is held before it can be spent (2 December 2026, the owner's rule): a top-up in US dollars through
-- a gateway (card or PayPal, which can be disputed for weeks) is credited to a held account first and released to the
-- wallet once the hold ends (`USD_FUNDING_HOLD_HOURS`, 48 by default; 0 releases at once).
ALTER TYPE "AccountKind" ADD VALUE 'reseller_funding_held';
ALTER TYPE "AccountKind" ADD VALUE 'customer_wallet_held';

ALTER TABLE "payments" ADD COLUMN "held_until" TIMESTAMP(3);
ALTER TABLE "payments" ADD COLUMN "released_at" TIMESTAMP(3);
CREATE INDEX "payments_held_until_idx" ON "payments"("held_until") WHERE "held_until" IS NOT NULL AND "released_at" IS NULL;
