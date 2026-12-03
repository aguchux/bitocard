-- Support tickets handed to BitoCard's teams (3 December 2026, the owner's request): admins tag the teams (support,
-- operations, finance) a ticket is for, beside the one admin it is assigned to; tickets admins open for a customer or
-- reseller (on WhatsApp, by phone) record who opened them.
ALTER TABLE "support_tickets" ADD COLUMN "teams" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "support_tickets" ADD COLUMN "opened_by_id" UUID;
