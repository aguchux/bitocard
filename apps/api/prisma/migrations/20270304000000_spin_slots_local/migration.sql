-- Spin and win in each market's own currency: admins set the wheel's 10 slots and what each customer can win in all,
-- per market. A market without them has no Spin and win, whatever the switch says.
ALTER TABLE "countries" ADD COLUMN "spin_slots" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "countries" ADD COLUMN "spin_total_minor" INTEGER;

-- Allowances and visitor claims are counted in a currency (US cents for those from before).
ALTER TABLE "spin_allowances" ADD COLUMN "currency" VARCHAR(10) NOT NULL DEFAULT 'USD';
ALTER TABLE "spin_allowances" ADD COLUMN "country" CHAR(2);
ALTER TABLE "public_spin_claims" ADD COLUMN "currency" VARCHAR(10) NOT NULL DEFAULT 'USD';

-- A spin wins a slot of its market's wheel (minor units of its currency), no longer 1 to 10 US cents; an exchange may
-- move only local rewards (no US cents).
ALTER TABLE "spins" DROP CONSTRAINT "spins_amounts_check";
ALTER TABLE "spins" ADD CONSTRAINT "spins_amounts_check" CHECK ("cents" >= 1 AND "amount" > 0);
ALTER TABLE "spin_exchanges" DROP CONSTRAINT "spin_exchanges_amounts_check";
ALTER TABLE "spin_exchanges" ADD CONSTRAINT "spin_exchanges_amounts_check" CHECK ("usd_cents" >= 0 AND "amount_minor" > 0);

-- All 10 slots or none, each above zero; the total above zero.
ALTER TABLE "countries" ADD CONSTRAINT "countries_spin_slots_check"
  CHECK (cardinality("spin_slots") IN (0, 10) AND 0 < ALL ("spin_slots") AND ("spin_total_minor" IS NULL OR "spin_total_minor" > 0));
