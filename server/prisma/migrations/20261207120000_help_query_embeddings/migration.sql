-- Cache of search-text embeddings for help article suggestions.
-- CreateTable
CREATE TABLE "HelpQueryEmbedding" (
    "fingerprint" CHAR(64) NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "embedding" public.vector(768) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HelpQueryEmbedding_pkey" PRIMARY KEY ("fingerprint")
);

-- CreateIndex
CREATE INDEX "HelpQueryEmbedding_lastUsedAt_idx" ON "HelpQueryEmbedding"("lastUsedAt");

-- CreateIndex
CREATE INDEX "HelpQueryEmbedding_createdAt_idx" ON "HelpQueryEmbedding"("createdAt");

