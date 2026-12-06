-- Helen in SHQ (src/helen/reseller): conversations with a reseller's team, and an index of each reseller account's own
-- records (what the reseller already sees, never suppliers or costs) plus the public reseller documentation, kept apart
-- from Helen's admin index (helen_chunks).
CREATE TABLE "reseller_helen_threads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "reseller_helen_threads_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reseller_helen_threads_reseller_id_user_id_updated_at_idx" ON "reseller_helen_threads"("reseller_id", "user_id", "updated_at");

CREATE TABLE "reseller_helen_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "thread_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "context" JSONB,
    "sources" JSONB NOT NULL DEFAULT '[]',
    "tools" JSONB NOT NULL DEFAULT '[]',
    "cost_micros" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reseller_helen_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reseller_helen_messages_thread_id_created_at_idx" ON "reseller_helen_messages"("thread_id", "created_at");
ALTER TABLE "reseller_helen_messages" ADD CONSTRAINT "reseller_helen_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "reseller_helen_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "helen_account_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID,
    "mode" TEXT,
    "source" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "part" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "refs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hash" TEXT NOT NULL,
    "source_updated_at" TIMESTAMP(3),
    "search" tsvector,
    "indexed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "helen_account_chunks_pkey" PRIMARY KEY ("id")
);
-- One piece per account, record and part; the shared documentation (no account) is unique by its own index.
CREATE UNIQUE INDEX "helen_account_chunks_account_key" ON "helen_account_chunks"("reseller_id", "source", "source_id", "part") WHERE "reseller_id" IS NOT NULL;
CREATE UNIQUE INDEX "helen_account_chunks_shared_key" ON "helen_account_chunks"("source", "source_id", "part") WHERE "reseller_id" IS NULL;
CREATE INDEX "helen_account_chunks_reseller_id_source_source_id_idx" ON "helen_account_chunks"("reseller_id", "source", "source_id");
CREATE INDEX "helen_account_chunks_search_idx" ON "helen_account_chunks" USING GIN ("search");
CREATE INDEX "helen_account_chunks_refs_idx" ON "helen_account_chunks" USING GIN ("refs");

CREATE TABLE "helen_account_syncs" (
    "reseller_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "cursor_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "helen_account_syncs_pkey" PRIMARY KEY ("reseller_id", "source")
);
