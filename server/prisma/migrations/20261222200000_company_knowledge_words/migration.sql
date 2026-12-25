CREATE TABLE "CompanyKnowledgeWord" (
    "versionId" INTEGER NOT NULL,
    "word" TEXT NOT NULL,
    CONSTRAINT "CompanyKnowledgeWord_pkey" PRIMARY KEY ("versionId", "word"),
    CONSTRAINT "CompanyKnowledgeWord_versionId_fkey" FOREIGN KEY ("versionId")
        REFERENCES "CompanyKnowledgeDocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CompanyKnowledgeWord_word_idx"
    ON "CompanyKnowledgeWord" USING GIN ("word" public.gin_trgm_ops);

CREATE FUNCTION "CompanyKnowledgeWordRefresh"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    DELETE FROM "CompanyKnowledgeWord" WHERE "versionId" = NEW."id";
    IF NEW."status" = 'PUBLISHED'
       AND NEW."searchIndexStatus" = 'READY'
       AND NEW."approvedExtractionRevisionId" IS NOT NULL THEN
        INSERT INTO "CompanyKnowledgeWord" ("versionId", "word")
        SELECT DISTINCT NEW."id", found.lexeme
        FROM "CompanyKnowledgeChunk" chunk
        CROSS JOIN LATERAL unnest(to_tsvector('simple', chunk."text")) found
        WHERE chunk."runId" = (
                SELECT max(run."id")
                FROM "CompanyKnowledgeChunkingRun" run
                WHERE run."revisionId" = NEW."approvedExtractionRevisionId"
              )
          AND length(found.lexeme) BETWEEN 4 AND 40
          AND found.lexeme !~ '[0-9]'
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "CompanyKnowledgeDocumentVersion_words"
    AFTER INSERT OR UPDATE OF "status", "searchIndexStatus", "approvedExtractionRevisionId"
    ON "CompanyKnowledgeDocumentVersion"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeWordRefresh"();

INSERT INTO "CompanyKnowledgeWord" ("versionId", "word")
SELECT DISTINCT version."id", found.lexeme
FROM "CompanyKnowledgeDocumentVersion" version
JOIN "CompanyKnowledgeChunk" chunk
  ON chunk."revisionId" = version."approvedExtractionRevisionId"
 AND chunk."runId" = (
       SELECT max(run."id")
       FROM "CompanyKnowledgeChunkingRun" run
       WHERE run."revisionId" = version."approvedExtractionRevisionId"
     )
CROSS JOIN LATERAL unnest(to_tsvector('simple', chunk."text")) found
WHERE version."status" = 'PUBLISHED'
  AND version."searchIndexStatus" = 'READY'
  AND length(found.lexeme) BETWEEN 4 AND 40
  AND found.lexeme !~ '[0-9]'
ON CONFLICT DO NOTHING;
