-- Company Knowledge embeddings (Gemini, 768 dimensions) and search readiness.
-- pgvector is installed in `public` (20261125120000_enable_pgvector).

CREATE TYPE "CompanyKnowledgeSearchIndexStatus" AS ENUM ('PENDING', 'READY', 'FAILED');

ALTER TABLE "CompanyKnowledgeDocumentVersion"
    ADD COLUMN "searchIndexStatus" "CompanyKnowledgeSearchIndexStatus",
    ADD COLUMN "searchIndexError" VARCHAR(500),
    ADD COLUMN "searchIndexedAt" TIMESTAMP(3),
    ADD COLUMN "searchIndexAttempts" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "searchIndexNextAttemptAt" TIMESTAMP(3),
    ADD COLUMN "searchIndexLeaseToken" UUID,
    ADD COLUMN "searchIndexLeaseExpiresAt" TIMESTAMP(3),
    ADD CONSTRAINT "CompanyKnowledgeDocumentVersion_search_index_check"
        CHECK (
            "searchIndexAttempts" >= 0
            AND ("searchIndexStatus" <> 'READY' OR "searchIndexedAt" IS NOT NULL)
            AND (("searchIndexLeaseToken" IS NULL) = ("searchIndexLeaseExpiresAt" IS NULL))
        );

CREATE INDEX "CompanyKnowledgeDocumentVersion_searchIndexStatus_searchInd_idx"
    ON "CompanyKnowledgeDocumentVersion"("searchIndexStatus", "searchIndexNextAttemptAt");

-- Versions approved before embeddings existed are queued for indexing.
UPDATE "CompanyKnowledgeDocumentVersion"
SET "searchIndexStatus" = 'PENDING'
WHERE "status" = 'PUBLISHED';

-- Chunks are append-only, so each embedding is its own append-only row:
-- one per chunk and model. Changing models adds rows instead of overwriting.
CREATE TABLE "CompanyKnowledgeChunkEmbedding" (
    "id" SERIAL NOT NULL,
    "chunkId" INTEGER NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "embedding" public.vector(768) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyKnowledgeChunkEmbedding_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeChunkEmbedding_model_check"
        CHECK (length(btrim("model")) > 0)
);

CREATE UNIQUE INDEX "CompanyKnowledgeChunkEmbedding_chunkId_model_key"
    ON "CompanyKnowledgeChunkEmbedding"("chunkId", "model");
CREATE INDEX "CompanyKnowledgeChunkEmbedding_revisionId_model_idx"
    ON "CompanyKnowledgeChunkEmbedding"("revisionId", "model");

ALTER TABLE "CompanyKnowledgeChunkEmbedding"
    ADD CONSTRAINT "CompanyKnowledgeChunkEmbedding_chunk_fkey"
    FOREIGN KEY ("chunkId", "revisionId")
    REFERENCES "CompanyKnowledgeChunk"("id", "revisionId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER "CompanyKnowledgeChunkEmbedding_immutable"
    BEFORE UPDATE OR DELETE ON "CompanyKnowledgeChunkEmbedding"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();
CREATE TRIGGER "CompanyKnowledgeChunkEmbedding_no_truncate"
    BEFORE TRUNCATE ON "CompanyKnowledgeChunkEmbedding"
    FOR EACH STATEMENT EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();

-- No approximate (HNSW) index: Prisma cannot represent one, and exact cosine
-- search over published chunks is fast at knowledge-base scale. Add one in a
-- later migration if the corpus grows large.
