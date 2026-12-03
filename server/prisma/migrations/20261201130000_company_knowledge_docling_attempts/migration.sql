CREATE TYPE "CompanyKnowledgeDoclingAttemptState" AS ENUM (
    'SUBMITTING',
    'SUBMISSION_UNKNOWN',
    'SUBMITTED',
    'COMPLETED',
    'FAILED',
    'ABANDONED'
);

CREATE TABLE "CompanyKnowledgeDoclingAttempt" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "state" "CompanyKnowledgeDoclingAttemptState" NOT NULL DEFAULT 'SUBMITTING',
    "doclingTaskId" VARCHAR(255),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" INTEGER,
    "resolutionReason" VARCHAR(1000),
    CONSTRAINT "CompanyKnowledgeDoclingAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyKnowledgeDoclingAttempt_attemptNumber_check"
        CHECK ("attemptNumber" > 0),
    CONSTRAINT "CompanyKnowledgeDoclingAttempt_task_state_check"
        CHECK (
            ("state" NOT IN ('SUBMITTING', 'SUBMISSION_UNKNOWN', 'ABANDONED')
                OR "doclingTaskId" IS NULL)
            AND ("state" NOT IN ('SUBMITTING', 'SUBMISSION_UNKNOWN', 'ABANDONED')
                OR "submittedAt" IS NULL)
            AND ("state" NOT IN ('SUBMITTED', 'COMPLETED')
                OR ("doclingTaskId" IS NOT NULL AND "submittedAt" IS NOT NULL))
            AND ("state" <> 'COMPLETED' OR "completedAt" IS NOT NULL)
            AND ("state" = 'COMPLETED' OR "completedAt" IS NULL)
            AND ("state" <> 'FAILED' OR "failedAt" IS NOT NULL)
            AND ("state" = 'FAILED' OR "failedAt" IS NULL)
            AND ("state" <> 'ABANDONED'
                OR (
                    "resolvedById" IS NOT NULL
                    AND "resolvedAt" IS NOT NULL
                    AND "resolutionReason" IS NOT NULL
                    AND length(btrim("resolutionReason")) > 0
                ))
            AND ("state" = 'ABANDONED'
                OR (
                    "resolvedById" IS NULL
                    AND "resolvedAt" IS NULL
                    AND "resolutionReason" IS NULL
                ))
        )
);

CREATE UNIQUE INDEX "CompanyKnowledgeDoclingAttempt_versionId_attemptNumber_key"
    ON "CompanyKnowledgeDoclingAttempt"("versionId", "attemptNumber");

CREATE UNIQUE INDEX "CompanyKnowledgeDoclingAttempt_doclingTaskId_key"
    ON "CompanyKnowledgeDoclingAttempt"("doclingTaskId");

CREATE INDEX "CompanyKnowledgeDoclingAttempt_versionId_state_idx"
    ON "CompanyKnowledgeDoclingAttempt"("versionId", "state");

ALTER TABLE "CompanyKnowledgeDoclingAttempt"
    ADD CONSTRAINT "CompanyKnowledgeDoclingAttempt_versionId_fkey"
    FOREIGN KEY ("versionId") REFERENCES "CompanyKnowledgeDocumentVersion"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CompanyKnowledgeDoclingAttempt"
    ADD CONSTRAINT "CompanyKnowledgeDoclingAttempt_resolvedById_fkey"
    FOREIGN KEY ("resolvedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
