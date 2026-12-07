-- The human check is a typed code now (7 December 2026): the code of each challenge, kept until it is cleaned up.
ALTER TABLE "human_challenges" ADD COLUMN "answer_code" TEXT;
