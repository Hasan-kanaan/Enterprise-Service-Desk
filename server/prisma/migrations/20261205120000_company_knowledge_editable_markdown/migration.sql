-- Editable Company Knowledge Markdown.
-- * Extraction revisions become the only stored Markdown: the legacy
--   one-row-per-version CompanyKnowledgeExtractedText copy is removed after
--   preserving any row that still has no revision.
-- * Revisions record lineage (parentRevisionId) and editor (createdById).
-- * Figures are stored per revision.
-- * Docling tables and pictures assert an empty [0, 0] character span, so
--   source spans may now be empty.

INSERT INTO "CompanyKnowledgeExtractionRevision" (
    "versionId",
    "revisionNumber",
    "text",
    "sourceSha256",
    "extractorVersion",
    "normalizationVersion",
    "projectionVersion",
    "provenanceStatus",
    "createdAt"
)
SELECT
    legacy."versionId",
    1,
    legacy."text",
    version."sha256",
    'legacy-unknown',
    'legacy-unknown',
    'legacy-unknown',
    'UNAVAILABLE',
    legacy."createdAt"
FROM "CompanyKnowledgeExtractedText" AS legacy
JOIN "CompanyKnowledgeDocumentVersion" AS version
    ON version."id" = legacy."versionId"
WHERE NOT EXISTS (
    SELECT 1
    FROM "CompanyKnowledgeExtractionRevision" AS revision
    WHERE revision."versionId" = legacy."versionId"
);

ALTER TABLE "CompanyKnowledgeExtractedText"
    DROP CONSTRAINT "CompanyKnowledgeExtractedText_versionId_fkey";
DROP TABLE "CompanyKnowledgeExtractedText";

ALTER TABLE "CompanyKnowledgeExtractionRevision"
    ADD COLUMN "createdById" INTEGER,
    ADD COLUMN "parentRevisionId" INTEGER,
    ADD CONSTRAINT "CompanyKnowledgeExtractionRevision_lineage_check"
        CHECK ("parentRevisionId" IS NULL OR "parentRevisionId" <> "id"),
    -- An edited revision always has both an editor and a parent.
    ADD CONSTRAINT "CompanyKnowledgeExtractionRevision_editor_check"
        CHECK (("createdById" IS NULL) = ("parentRevisionId" IS NULL));

CREATE INDEX "CompanyKnowledgeExtractionRevision_createdById_idx"
    ON "CompanyKnowledgeExtractionRevision"("createdById");

ALTER TABLE "CompanyKnowledgeExtractionRevision"
    ADD CONSTRAINT "CompanyKnowledgeExtractionRevision_parentRevision_fkey"
    FOREIGN KEY ("versionId", "parentRevisionId")
    REFERENCES "CompanyKnowledgeExtractionRevision"("versionId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyKnowledgeExtractionRevision"
    ADD CONSTRAINT "CompanyKnowledgeExtractionRevision_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "CompanyKnowledgeFigure" (
    "id" SERIAL NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "figureKey" VARCHAR(32) NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "sourceItemRef" VARCHAR(500),
    "pageNumber" INTEGER,
    "boundingBox" JSONB,
    "caption" TEXT,
    "classification" VARCHAR(100),
    "generatedDescription" TEXT,
    "description" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyKnowledgeFigure_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeFigure_ordinal_check" CHECK ("ordinal" > 0),
    CONSTRAINT "CompanyKnowledgeFigure_figureKey_check"
        CHECK ("figureKey" ~ '^fig-[1-9][0-9]*$'),
    CONSTRAINT "CompanyKnowledgeFigure_page_number_check"
        CHECK ("pageNumber" IS NULL OR "pageNumber" > 0),
    CONSTRAINT "CompanyKnowledgeFigure_review_fields_check"
        CHECK (("reviewedAt" IS NULL) = ("reviewedById" IS NULL))
);

CREATE UNIQUE INDEX "CompanyKnowledgeFigure_revisionId_figureKey_key"
    ON "CompanyKnowledgeFigure"("revisionId", "figureKey");
CREATE UNIQUE INDEX "CompanyKnowledgeFigure_revisionId_ordinal_key"
    ON "CompanyKnowledgeFigure"("revisionId", "ordinal");
CREATE INDEX "CompanyKnowledgeFigure_reviewedById_idx"
    ON "CompanyKnowledgeFigure"("reviewedById");

ALTER TABLE "CompanyKnowledgeFigure"
    ADD CONSTRAINT "CompanyKnowledgeFigure_revisionId_fkey"
    FOREIGN KEY ("revisionId") REFERENCES "CompanyKnowledgeExtractionRevision"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyKnowledgeFigure"
    ADD CONSTRAINT "CompanyKnowledgeFigure_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CompanyKnowledgeRevisionSourceSpan"
    DROP CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_source_range_check";
ALTER TABLE "CompanyKnowledgeRevisionSourceSpan"
    ADD CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_source_range_check"
    CHECK (
        "sourceCharStart" >= 0
        AND "sourceCharEnd" >= "sourceCharStart"
        AND ("sourceKind" <> 'TEXT_FILE' OR "sourceCharEnd" > "sourceCharStart")
    );
