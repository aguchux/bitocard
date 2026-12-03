-- People tagged on a support ticket (3 December 2026, the owner's request): any of BitoCard's admins on tickets with
-- BitoCard, and any member of a reseller's team on the tickets the reseller answers. Each is told and finds the ticket
-- under Assigned to me.
ALTER TABLE "support_tickets" ADD COLUMN "tagged_admin_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
ALTER TABLE "support_tickets" ADD COLUMN "tagged_member_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
