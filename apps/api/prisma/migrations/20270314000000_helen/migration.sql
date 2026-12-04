-- Helen, BitoCard's internal assistant for admins (src/helen): an index of BitoCard's data and guides searched by full
-- text and, once an embedding model is set, by meaning (pgvector, on Neon and in the Docker images), her conversations
-- with admins, and staff-only notes and drafts in chats (where admins ask her with @Helen).
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "support_chat_messages" ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'all';
ALTER TABLE "support_chat_messages" ADD COLUMN "draft" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "helen_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "source" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "part" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "refs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "roles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hash" TEXT NOT NULL,
    "source_updated_at" TIMESTAMP(3),
    "embedding_model" TEXT,
    "embedding" vector(1536),
    "search" tsvector,
    "indexed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "helen_chunks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "helen_chunks_source_source_id_part_key" ON "helen_chunks"("source", "source_id", "part");
CREATE INDEX "helen_chunks_source_source_id_idx" ON "helen_chunks"("source", "source_id");
CREATE INDEX "helen_chunks_search_idx" ON "helen_chunks" USING GIN ("search");
CREATE INDEX "helen_chunks_refs_idx" ON "helen_chunks" USING GIN ("refs");
CREATE INDEX "helen_chunks_embedding_idx" ON "helen_chunks" USING hnsw ("embedding" vector_cosine_ops);

CREATE TABLE "helen_sources" (
    "kind" TEXT NOT NULL,
    "cursor_at" TIMESTAMP(3),
    "cursor_id" TEXT,
    "swept_at" TIMESTAMP(3),
    "last_run_at" TIMESTAMP(3),
    "last_error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "helen_sources_pkey" PRIMARY KEY ("kind")
);

CREATE TABLE "helen_threads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admin_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "helen_threads_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "helen_threads_admin_id_updated_at_idx" ON "helen_threads"("admin_id", "updated_at");

CREATE TABLE "helen_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "thread_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sources" JSONB NOT NULL DEFAULT '[]',
    "tools" JSONB NOT NULL DEFAULT '[]',
    "cost_micros" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "helen_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "helen_messages_thread_id_created_at_idx" ON "helen_messages"("thread_id", "created_at");
ALTER TABLE "helen_messages" ADD CONSTRAINT "helen_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "helen_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
