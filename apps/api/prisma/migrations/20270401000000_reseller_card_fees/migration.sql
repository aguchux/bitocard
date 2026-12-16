-- Virtual cards phase 7a: resellers' markup on card fees for their stores' customers, and their cut of each fee.
ALTER TABLE "resellers" ADD COLUMN "card_fee_markup_bps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "resellers" ADD CONSTRAINT "resellers_card_fee_markup_bps_check" CHECK ("card_fee_markup_bps" >= 0 AND "card_fee_markup_bps" <= 10000);

-- The reseller's part of the creation fee (US cents), paid into their earnings once the card is made.
ALTER TABLE "cards" ADD COLUMN "creation_markup_minor" BIGINT NOT NULL DEFAULT 0;
-- The reseller's part of a load's or unload's fee (US cents), paid into their earnings once it settles.
ALTER TABLE "card_movements" ADD COLUMN "fee_markup_minor" BIGINT NOT NULL DEFAULT 0;
