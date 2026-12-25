BEGIN;

ALTER TYPE "CompanyKnowledgeVersionStatus" ADD VALUE 'REJECTED';

CREATE TYPE "CompanyKnowledgeRevisionProvenanceStatus" AS ENUM (
    'VERIFIED',
    'PARTIAL',
    'UNAVAILABLE'
);

CREATE TYPE "CompanyKnowledgeSourceKind" AS ENUM (
    'DOCLING_ITEM',
    'TEXT_FILE'
);

CREATE TYPE "CompanyKnowledgeSourceCoordinateSystem" AS ENUM (
    'DOCLING_ITEM_CODEPOINT',
    'REVISION_UTF16'
);

CREATE TYPE "CompanyKnowledgeSourceMappingStatus" AS ENUM (
    'VERIFIED',
    'UNVERIFIED'
);

CREATE TYPE "CompanyKnowledgeChunkMappingStatus" AS ENUM (
    'MAPPED',
    'UNMAPPED',
    'UNVERIFIED'
);

CREATE TYPE "CompanyKnowledgePublicationAction" AS ENUM (
    'PUBLISH',
    'REJECT',
    'DEACTIVATE',
    'REACTIVATE',
    'REPROCESS'
);

CREATE TYPE "CompanyKnowledgeReprocessPhase" AS ENUM (
    'STARTED',
    'SUCCEEDED',
    'FAILED'
);

ALTER TABLE "CompanyKnowledgeDocumentVersion"
    ADD COLUMN "approvedExtractionRevisionId" INTEGER,
    ADD COLUMN "approvedById" INTEGER,
    ADD COLUMN "approvedAt" TIMESTAMP(3),
    ADD COLUMN "activeReprocessOperationId" UUID,
    ADD COLUMN "activeReprocessActorId" INTEGER;

CREATE TABLE "CompanyKnowledgeExtractionRevision" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "sourceSha256" CHAR(64) NOT NULL,
    "extractorVersion" VARCHAR(100) NOT NULL,
    "normalizationVersion" VARCHAR(100) NOT NULL,
    "projectionVersion" VARCHAR(100) NOT NULL,
    "provenanceStatus" "CompanyKnowledgeRevisionProvenanceStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyKnowledgeExtractionRevision_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeExtractionRevision_revisionNumber_check"
        CHECK ("revisionNumber" > 0)
);

CREATE UNIQUE INDEX "CompanyKnowledgeExtractionRevision_versionId_revisionNumber_key"
    ON "CompanyKnowledgeExtractionRevision"("versionId", "revisionNumber");
CREATE UNIQUE INDEX "CompanyKnowledgeExtractionRevision_versionId_id_key"
    ON "CompanyKnowledgeExtractionRevision"("versionId", "id");
CREATE INDEX "CompanyKnowledgeExtractionRevision_versionId_createdAt_id_idx"
    ON "CompanyKnowledgeExtractionRevision"("versionId", "createdAt", "id");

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
    ON version."id" = legacy."versionId";

UPDATE "CompanyKnowledgeDocumentVersion"
SET "status" = 'READY_FOR_REVIEW'
WHERE "status" = 'PUBLISHED';

CREATE TABLE "CompanyKnowledgeRevisionSourceSpan" (
    "id" SERIAL NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "sourceKind" "CompanyKnowledgeSourceKind" NOT NULL,
    "coordinateSystem" "CompanyKnowledgeSourceCoordinateSystem" NOT NULL,
    "sourceItemRef" VARCHAR(500),
    "sourceCharStart" INTEGER NOT NULL,
    "sourceCharEnd" INTEGER NOT NULL,
    "revisionStartUtf16" INTEGER,
    "revisionEndUtf16" INTEGER,
    "pageNumber" INTEGER,
    "boundingBox" JSONB,
    "mappingStatus" "CompanyKnowledgeSourceMappingStatus" NOT NULL,
    CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_ordinal_check"
        CHECK ("ordinal" > 0),
    CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_source_range_check"
        CHECK ("sourceCharStart" >= 0 AND "sourceCharEnd" > "sourceCharStart"),
    CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_revision_range_pair_check"
        CHECK (("revisionStartUtf16" IS NULL) = ("revisionEndUtf16" IS NULL)),
    CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_revision_range_check"
        CHECK (
            ("mappingStatus" = 'VERIFIED'
                AND "revisionStartUtf16" IS NOT NULL
                AND "revisionStartUtf16" >= 0
                AND "revisionEndUtf16" > "revisionStartUtf16")
            OR
            ("mappingStatus" = 'UNVERIFIED'
                AND "revisionStartUtf16" IS NULL
                AND "revisionEndUtf16" IS NULL)
        ),
    CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_page_number_check"
        CHECK ("pageNumber" IS NULL OR "pageNumber" > 0),
    CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_source_kind_check"
        CHECK (
            ("sourceKind" = 'DOCLING_ITEM'
                AND "coordinateSystem" = 'DOCLING_ITEM_CODEPOINT'
                AND "sourceItemRef" IS NOT NULL
                AND length(btrim("sourceItemRef")) > 0)
            OR
            ("sourceKind" = 'TEXT_FILE'
                AND "coordinateSystem" = 'REVISION_UTF16'
                AND "sourceItemRef" IS NULL
                AND "pageNumber" IS NULL
                AND "boundingBox" IS NULL
                AND "mappingStatus" = 'VERIFIED'
                AND "revisionStartUtf16" = "sourceCharStart"
                AND "revisionEndUtf16" = "sourceCharEnd")
        )
);

CREATE UNIQUE INDEX "CompanyKnowledgeRevisionSourceSpan_revisionId_ordinal_key"
    ON "CompanyKnowledgeRevisionSourceSpan"("revisionId", "ordinal");
CREATE UNIQUE INDEX "CompanyKnowledgeRevisionSourceSpan_revisionId_id_key"
    ON "CompanyKnowledgeRevisionSourceSpan"("revisionId", "id");
CREATE INDEX "CompanyKnowledgeRevisionSourceSpan_revisionId_pageNumber_ordinal_idx"
    ON "CompanyKnowledgeRevisionSourceSpan"("revisionId", "pageNumber", "ordinal");

CREATE TABLE "CompanyKnowledgeChunkingRun" (
    "id" SERIAL NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "algorithm" VARCHAR(100) NOT NULL,
    "algorithmVersion" VARCHAR(100) NOT NULL,
    "configurationHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyKnowledgeChunkingRun_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeChunkingRun_configurationHash_check"
        CHECK ("configurationHash" ~ '^[0-9a-fA-F]{64}$')
);

CREATE UNIQUE INDEX "CompanyKnowledgeChunkingRun_revisionId_algorithm_algorithmVersion_configurationHash_key"
    ON "CompanyKnowledgeChunkingRun"("revisionId", "algorithm", "algorithmVersion", "configurationHash");
CREATE UNIQUE INDEX "CompanyKnowledgeChunkingRun_id_revisionId_key"
    ON "CompanyKnowledgeChunkingRun"("id", "revisionId");
CREATE INDEX "CompanyKnowledgeChunkingRun_revisionId_createdAt_idx"
    ON "CompanyKnowledgeChunkingRun"("revisionId", "createdAt");

CREATE TABLE "CompanyKnowledgeChunk" (
    "id" SERIAL NOT NULL,
    "runId" INTEGER NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "startUtf16" INTEGER NOT NULL,
    "endUtf16" INTEGER NOT NULL,
    "sectionPath" JSONB,
    CONSTRAINT "CompanyKnowledgeChunk_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeChunk_ordinal_check" CHECK ("ordinal" > 0),
    CONSTRAINT "CompanyKnowledgeChunk_offset_check"
        CHECK ("startUtf16" >= 0 AND "endUtf16" > "startUtf16")
);

CREATE UNIQUE INDEX "CompanyKnowledgeChunk_runId_ordinal_key"
    ON "CompanyKnowledgeChunk"("runId", "ordinal");
CREATE UNIQUE INDEX "CompanyKnowledgeChunk_id_revisionId_key"
    ON "CompanyKnowledgeChunk"("id", "revisionId");
CREATE INDEX "CompanyKnowledgeChunk_revisionId_startUtf16_endUtf16_idx"
    ON "CompanyKnowledgeChunk"("revisionId", "startUtf16", "endUtf16");

CREATE TABLE "CompanyKnowledgeChunkSourceAssociation" (
    "id" SERIAL NOT NULL,
    "chunkId" INTEGER NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "sourceSpanId" INTEGER,
    "ordinal" INTEGER NOT NULL,
    "startUtf16" INTEGER NOT NULL,
    "endUtf16" INTEGER NOT NULL,
    "sourceCharStart" INTEGER,
    "sourceCharEnd" INTEGER,
    "mappingStatus" "CompanyKnowledgeChunkMappingStatus" NOT NULL,
    "unmappedReason" VARCHAR(100),
    CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_ordinal_check"
        CHECK ("ordinal" > 0),
    CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_offset_check"
        CHECK ("startUtf16" >= 0 AND "endUtf16" > "startUtf16"),
    CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_mapping_check"
        CHECK (
            ("mappingStatus" = 'MAPPED'
                AND "sourceSpanId" IS NOT NULL
                AND "sourceCharStart" IS NOT NULL
                AND "sourceCharEnd" > "sourceCharStart"
                AND "unmappedReason" IS NULL)
            OR
            ("mappingStatus" IN ('UNMAPPED', 'UNVERIFIED')
                AND "sourceSpanId" IS NULL
                AND "sourceCharStart" IS NULL
                AND "sourceCharEnd" IS NULL
                AND "unmappedReason" IS NOT NULL
                AND length(btrim("unmappedReason")) > 0)
        )
);

CREATE UNIQUE INDEX "CompanyKnowledgeChunkSourceAssociation_chunkId_ordinal_key"
    ON "CompanyKnowledgeChunkSourceAssociation"("chunkId", "ordinal");
CREATE INDEX "CompanyKnowledgeChunkSourceAssociation_revisionId_sourceSpanId_idx"
    ON "CompanyKnowledgeChunkSourceAssociation"("revisionId", "sourceSpanId");

CREATE TABLE "CompanyKnowledgePublicationEvent" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "revisionId" INTEGER,
    "priorRevisionId" INTEGER,
    "actorId" INTEGER NOT NULL,
    "action" "CompanyKnowledgePublicationAction" NOT NULL,
    "phase" "CompanyKnowledgeReprocessPhase",
    "operationId" UUID,
    "evidence" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyKnowledgePublicationEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgePublicationEvent_action_phase_check"
        CHECK (
            ("action" = 'REPROCESS'
                AND "operationId" IS NOT NULL
                AND "phase" IS NOT NULL
                AND (
                    ("phase" = 'STARTED' AND "revisionId" IS NULL)
                    OR ("phase" = 'SUCCEEDED' AND "revisionId" IS NOT NULL)
                    OR ("phase" = 'FAILED' AND "revisionId" IS NULL)
                ))
            OR
            ("action" <> 'REPROCESS'
                AND "operationId" IS NULL
                AND "phase" IS NULL
                AND "revisionId" IS NOT NULL
                AND "priorRevisionId" IS NULL)
        )
);

CREATE UNIQUE INDEX "CompanyKnowledgePublicationEvent_versionId_operationId_phase_key"
    ON "CompanyKnowledgePublicationEvent"("versionId", "operationId", "phase");
CREATE INDEX "CompanyKnowledgePublicationEvent_versionId_createdAt_id_idx"
    ON "CompanyKnowledgePublicationEvent"("versionId", "createdAt", "id");
CREATE INDEX "CompanyKnowledgePublicationEvent_actorId_createdAt_idx"
    ON "CompanyKnowledgePublicationEvent"("actorId", "createdAt");

ALTER TABLE "CompanyKnowledgeExtractionRevision"
    ADD CONSTRAINT "CompanyKnowledgeExtractionRevision_versionId_fkey"
    FOREIGN KEY ("versionId") REFERENCES "CompanyKnowledgeDocumentVersion"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CompanyKnowledgeRevisionSourceSpan"
    ADD CONSTRAINT "CompanyKnowledgeRevisionSourceSpan_revisionId_fkey"
    FOREIGN KEY ("revisionId") REFERENCES "CompanyKnowledgeExtractionRevision"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CompanyKnowledgeChunkingRun"
    ADD CONSTRAINT "CompanyKnowledgeChunkingRun_revisionId_fkey"
    FOREIGN KEY ("revisionId") REFERENCES "CompanyKnowledgeExtractionRevision"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CompanyKnowledgeChunk"
    ADD CONSTRAINT "CompanyKnowledgeChunk_runId_revisionId_fkey"
    FOREIGN KEY ("runId", "revisionId")
    REFERENCES "CompanyKnowledgeChunkingRun"("id", "revisionId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CompanyKnowledgeChunkSourceAssociation"
    ADD CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_chunk_fkey"
    FOREIGN KEY ("chunkId", "revisionId")
    REFERENCES "CompanyKnowledgeChunk"("id", "revisionId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_sourceSpan_fkey"
    FOREIGN KEY ("revisionId", "sourceSpanId")
    REFERENCES "CompanyKnowledgeRevisionSourceSpan"("revisionId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CompanyKnowledgeDocumentVersion"
    ADD CONSTRAINT "CompanyKnowledgeDocumentVersion_approvedRevision_fkey"
    FOREIGN KEY ("id", "approvedExtractionRevisionId")
    REFERENCES "CompanyKnowledgeExtractionRevision"("versionId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "CompanyKnowledgeDocumentVersion_approvedById_fkey"
    FOREIGN KEY ("approvedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "CompanyKnowledgeDocumentVersion_activeReprocessActorId_fkey"
    FOREIGN KEY ("activeReprocessActorId") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "CompanyKnowledgeDocumentVersion_approval_fields_check"
    CHECK (
        ("approvedExtractionRevisionId" IS NULL AND "approvedById" IS NULL AND "approvedAt" IS NULL)
        OR
        ("approvedExtractionRevisionId" IS NOT NULL AND "approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL)
    ),
    ADD CONSTRAINT "CompanyKnowledgeDocumentVersion_published_approval_check"
    CHECK (
        "status" <> 'PUBLISHED'
        OR ("approvedExtractionRevisionId" IS NOT NULL AND "approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL)
    ),
    ADD CONSTRAINT "CompanyKnowledgeDocumentVersion_reprocess_actor_check"
    CHECK (
        ("activeReprocessOperationId" IS NULL) = ("activeReprocessActorId" IS NULL)
    );

ALTER TABLE "CompanyKnowledgePublicationEvent"
    ADD CONSTRAINT "CompanyKnowledgePublicationEvent_versionId_fkey"
    FOREIGN KEY ("versionId") REFERENCES "CompanyKnowledgeDocumentVersion"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "CompanyKnowledgePublicationEvent_revision_fkey"
    FOREIGN KEY ("versionId", "revisionId")
    REFERENCES "CompanyKnowledgeExtractionRevision"("versionId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "CompanyKnowledgePublicationEvent_priorRevision_fkey"
    FOREIGN KEY ("versionId", "priorRevisionId")
    REFERENCES "CompanyKnowledgeExtractionRevision"("versionId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "CompanyKnowledgePublicationEvent_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "CompanyKnowledgeRejectImmutableMutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Company Knowledge table % is append-only', TG_TABLE_NAME
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "CompanyKnowledgeExtractionRevision_immutable"
    BEFORE UPDATE OR DELETE ON "CompanyKnowledgeExtractionRevision"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();
CREATE TRIGGER "CompanyKnowledgeExtractionRevision_no_truncate"
    BEFORE TRUNCATE ON "CompanyKnowledgeExtractionRevision"
    FOR EACH STATEMENT EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();

CREATE TRIGGER "CompanyKnowledgeRevisionSourceSpan_immutable"
    BEFORE UPDATE OR DELETE ON "CompanyKnowledgeRevisionSourceSpan"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();
CREATE TRIGGER "CompanyKnowledgeRevisionSourceSpan_no_truncate"
    BEFORE TRUNCATE ON "CompanyKnowledgeRevisionSourceSpan"
    FOR EACH STATEMENT EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();

CREATE TRIGGER "CompanyKnowledgeChunkingRun_immutable"
    BEFORE UPDATE OR DELETE ON "CompanyKnowledgeChunkingRun"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();
CREATE TRIGGER "CompanyKnowledgeChunkingRun_no_truncate"
    BEFORE TRUNCATE ON "CompanyKnowledgeChunkingRun"
    FOR EACH STATEMENT EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();

CREATE TRIGGER "CompanyKnowledgeChunk_immutable"
    BEFORE UPDATE OR DELETE ON "CompanyKnowledgeChunk"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();
CREATE TRIGGER "CompanyKnowledgeChunk_no_truncate"
    BEFORE TRUNCATE ON "CompanyKnowledgeChunk"
    FOR EACH STATEMENT EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();

CREATE TRIGGER "CompanyKnowledgeChunkSourceAssociation_immutable"
    BEFORE UPDATE OR DELETE ON "CompanyKnowledgeChunkSourceAssociation"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();
CREATE TRIGGER "CompanyKnowledgeChunkSourceAssociation_no_truncate"
    BEFORE TRUNCATE ON "CompanyKnowledgeChunkSourceAssociation"
    FOR EACH STATEMENT EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();

CREATE TRIGGER "CompanyKnowledgePublicationEvent_immutable"
    BEFORE UPDATE OR DELETE ON "CompanyKnowledgePublicationEvent"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();
CREATE TRIGGER "CompanyKnowledgePublicationEvent_no_truncate"
    BEFORE TRUNCATE ON "CompanyKnowledgePublicationEvent"
    FOR EACH STATEMENT EXECUTE FUNCTION "CompanyKnowledgeRejectImmutableMutation"();

CREATE FUNCTION "CompanyKnowledgeValidateChunkSourceAssociation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    chunk_start INTEGER;
    chunk_end INTEGER;
    span_start INTEGER;
    span_end INTEGER;
    span_source_start INTEGER;
    span_source_end INTEGER;
    span_mapping_status "CompanyKnowledgeSourceMappingStatus";
BEGIN
    SELECT "startUtf16", "endUtf16"
    INTO chunk_start, chunk_end
    FROM "CompanyKnowledgeChunk"
    WHERE "id" = NEW."chunkId" AND "revisionId" = NEW."revisionId";

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Company Knowledge chunk/revision association is invalid';
    END IF;

    IF NEW."startUtf16" < chunk_start OR NEW."endUtf16" > chunk_end THEN
        RAISE EXCEPTION 'Company Knowledge provenance segment exceeds its chunk bounds';
    END IF;

    IF NEW."mappingStatus" = 'MAPPED' THEN
        SELECT "revisionStartUtf16", "revisionEndUtf16",
               "sourceCharStart", "sourceCharEnd", "mappingStatus"
        INTO span_start, span_end, span_source_start, span_source_end, span_mapping_status
        FROM "CompanyKnowledgeRevisionSourceSpan"
        WHERE "id" = NEW."sourceSpanId" AND "revisionId" = NEW."revisionId";

        IF NOT FOUND
            OR span_mapping_status <> 'VERIFIED'
            OR NEW."startUtf16" < span_start
            OR NEW."endUtf16" > span_end
            OR NEW."sourceCharStart" < span_source_start
            OR NEW."sourceCharEnd" > span_source_end
        THEN
            RAISE EXCEPTION 'Company Knowledge provenance segment does not match a verified source span';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "CompanyKnowledgeChunkSourceAssociation_validate"
    BEFORE INSERT ON "CompanyKnowledgeChunkSourceAssociation"
    FOR EACH ROW EXECUTE FUNCTION "CompanyKnowledgeValidateChunkSourceAssociation"();

CREATE UNIQUE INDEX "CompanyKnowledgeDocumentVersion_one_published_per_document_key"
    ON "CompanyKnowledgeDocumentVersion"("documentId")
    WHERE "status" = 'PUBLISHED';

COMMIT;
