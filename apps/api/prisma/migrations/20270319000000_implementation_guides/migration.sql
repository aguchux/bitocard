-- SHQ's implementation guides (the API and store wizards): the published version resellers see and a draft admins and
-- Helen edit. Without a row, SHQ shows BitoCard's default guide from the code.
CREATE TABLE "implementation_guides" (
  "key" TEXT NOT NULL,
  "published" JSONB,
  "version" INTEGER NOT NULL DEFAULT 0,
  "published_at" TIMESTAMP(3),
  "published_by_id" UUID,
  "draft" JSONB,
  "draft_by" TEXT,
  "draft_by_id" UUID,
  "draft_note" TEXT,
  "draft_updated_at" TIMESTAMP(3),
  CONSTRAINT "implementation_guides_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "implementation_guides_key_check" CHECK ("key" IN ('api', 'store')),
  CONSTRAINT "implementation_guides_draft_by_check" CHECK ("draft_by" IS NULL OR "draft_by" IN ('admin', 'helen'))
);

CREATE TABLE "implementation_guide_versions" (
  "key" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "content" JSONB NOT NULL,
  "published_at" TIMESTAMP(3) NOT NULL,
  "published_by_id" UUID,
  "note" TEXT,
  "draft_by" TEXT,
  CONSTRAINT "implementation_guide_versions_pkey" PRIMARY KEY ("key", "version")
);
