-- Duplicate-upload checks look versions up by file content hash.
CREATE INDEX "CompanyKnowledgeDocumentVersion_sha256_idx"
    ON "CompanyKnowledgeDocumentVersion"("sha256");

-- Chunks of a published revision carry their retrieval text and location.
-- No chunks were written before this migration, so the table is empty.
ALTER TABLE "CompanyKnowledgeChunk"
    ADD COLUMN "text" TEXT NOT NULL,
    ADD COLUMN "pageStart" INTEGER,
    ADD COLUMN "pageEnd" INTEGER,
    ADD COLUMN "figureKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD CONSTRAINT "CompanyKnowledgeChunk_text_check"
        CHECK (length(btrim("text")) > 0),
    ADD CONSTRAINT "CompanyKnowledgeChunk_page_range_check"
        CHECK (
            ("pageStart" IS NULL AND "pageEnd" IS NULL)
            OR ("pageStart" > 0 AND "pageEnd" >= "pageStart")
        );
