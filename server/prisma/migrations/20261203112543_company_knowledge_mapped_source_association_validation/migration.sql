BEGIN;

ALTER TABLE "CompanyKnowledgeChunkSourceAssociation"
    DROP CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_mapping_check";

ALTER TABLE "CompanyKnowledgeChunkSourceAssociation"
    ADD CONSTRAINT "CompanyKnowledgeChunkSourceAssociation_mapping_check"
    CHECK (
        ("mappingStatus" = 'MAPPED'
            AND "sourceSpanId" IS NOT NULL
            AND "sourceCharStart" IS NOT NULL
            AND "sourceCharEnd" IS NOT NULL
            AND "sourceCharEnd" > "sourceCharStart"
            AND "unmappedReason" IS NULL)
        OR
        ("mappingStatus" IN ('UNMAPPED', 'UNVERIFIED')
            AND "sourceSpanId" IS NULL
            AND "sourceCharStart" IS NULL
            AND "sourceCharEnd" IS NULL
            AND "unmappedReason" IS NOT NULL
            AND length(btrim("unmappedReason")) > 0)
    );

CREATE OR REPLACE FUNCTION "CompanyKnowledgeValidateChunkSourceAssociation"()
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

    IF NEW."mappingStatus" = 'MAPPED'
        AND (NEW."sourceCharStart" IS NULL OR NEW."sourceCharEnd" IS NULL)
    THEN
        RAISE EXCEPTION 'Mapped Company Knowledge provenance requires source offsets';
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

COMMIT;
