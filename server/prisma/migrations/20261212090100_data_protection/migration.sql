-- CreateEnum
CREATE TYPE "DataExportKind" AS ENUM ('MY_DATA', 'MY_WORK', 'ALL_TICKETS', 'PERSON_DATA');

-- CreateEnum
CREATE TYPE "DataExportFormat" AS ENUM ('CSV', 'ZIP');

-- CreateEnum
CREATE TYPE "DataExportStatus" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'FAILED', 'EXPIRED');


-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "purgedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "dataExportId" INTEGER;

-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "privacyContactEmail" VARCHAR(254),
ADD COLUMN     "privacyContactName" VARCHAR(100),
ADD COLUMN     "ticketExportMaxTickets" INTEGER NOT NULL DEFAULT 10000;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "anonymizedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "erasedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RetentionSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "anonymizeAfterDays" INTEGER NOT NULL DEFAULT 1095,
    "deleteAnonymizedAfterDays" INTEGER,
    "attachmentDays" INTEGER NOT NULL DEFAULT 365,
    "auditSecurityDays" INTEGER NOT NULL DEFAULT 365,
    "auditBusinessDays" INTEGER NOT NULL DEFAULT 1825,
    "autoEraseInactiveAfterDays" INTEGER,
    "pending" JSONB NOT NULL DEFAULT '{}',
    "lastRunAt" TIMESTAMP(3),
    "updatedById" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RetentionSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalHold" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER,
    "userId" INTEGER,
    "reason" VARCHAR(500) NOT NULL,
    "placedById" INTEGER NOT NULL,
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedById" INTEGER,
    "releasedAt" TIMESTAMP(3),
    "releaseReason" VARCHAR(500),

    CONSTRAINT "LegalHold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataExport" (
    "id" SERIAL NOT NULL,
    "requestedById" INTEGER NOT NULL,
    "kind" "DataExportKind" NOT NULL,
    "format" "DataExportFormat" NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "reason" VARCHAR(500),
    "subjectUserId" INTEGER,
    "status" "DataExportStatus" NOT NULL DEFAULT 'QUEUED',
    "ticketCount" INTEGER,
    "storageKey" UUID,
    "byteSize" INTEGER,
    "error" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "DataExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LegalHold_ticketId_releasedAt_idx" ON "LegalHold"("ticketId", "releasedAt");

-- CreateIndex
CREATE INDEX "LegalHold_userId_releasedAt_idx" ON "LegalHold"("userId", "releasedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DataExport_storageKey_key" ON "DataExport"("storageKey");

-- CreateIndex
CREATE INDEX "DataExport_requestedById_createdAt_idx" ON "DataExport"("requestedById", "createdAt");

-- CreateIndex
CREATE INDEX "DataExport_status_createdAt_idx" ON "DataExport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Attachment_deletedAt_purgedAt_idx" ON "Attachment"("deletedAt", "purgedAt");

-- CreateIndex
CREATE INDEX "Ticket_anonymizedAt_closedAt_idx" ON "Ticket"("anonymizedAt", "closedAt");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_dataExportId_fkey" FOREIGN KEY ("dataExportId") REFERENCES "DataExport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalHold" ADD CONSTRAINT "LegalHold_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalHold" ADD CONSTRAINT "LegalHold_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalHold" ADD CONSTRAINT "LegalHold_placedById_fkey" FOREIGN KEY ("placedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalHold" ADD CONSTRAINT "LegalHold_releasedById_fkey" FOREIGN KEY ("releasedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataExport" ADD CONSTRAINT "DataExport_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataExport" ADD CONSTRAINT "DataExport_subjectUserId_fkey" FOREIGN KEY ("subjectUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One settings row.
ALTER TABLE "RetentionSettings" ADD CONSTRAINT "RetentionSettings_singleton" CHECK ("id" = 1);
-- The server enforces the same minimums; the database refuses anything below.
ALTER TABLE "RetentionSettings" ADD CONSTRAINT "RetentionSettings_minimums" CHECK (
  "anonymizeAfterDays" >= 365
  AND "attachmentDays" >= 30
  AND "auditSecurityDays" >= 365
  AND "auditBusinessDays" >= 365
  AND ("deleteAnonymizedAfterDays" IS NULL OR "deleteAnonymizedAfterDays" > "anonymizeAfterDays")
  AND ("autoEraseInactiveAfterDays" IS NULL OR "autoEraseInactiveAfterDays" >= 365)
);
INSERT INTO "RetentionSettings" ("id") VALUES (1) ON CONFLICT DO NOTHING;

ALTER TABLE "SystemSettings" ADD CONSTRAINT "SystemSettings_export_cap_check"
  CHECK ("ticketExportMaxTickets" BETWEEN 100 AND 100000);

-- A hold is on a ticket or on a person, never both or neither.
ALTER TABLE "LegalHold" ADD CONSTRAINT "LegalHold_one_subject"
  CHECK (("ticketId" IS NULL) <> ("userId" IS NULL));
-- At most one active hold per ticket and per person.
CREATE UNIQUE INDEX "LegalHold_active_ticket" ON "LegalHold"("ticketId")
  WHERE "releasedAt" IS NULL AND "ticketId" IS NOT NULL;
CREATE UNIQUE INDEX "LegalHold_active_user" ON "LegalHold"("userId")
  WHERE "releasedAt" IS NULL AND "userId" IS NOT NULL;

-- One export queued or running per person at a time.
CREATE UNIQUE INDEX "DataExport_one_running" ON "DataExport"("requestedById")
  WHERE "status" IN ('QUEUED', 'RUNNING');

-- The audit log stays append-only, with one narrow exception for the
-- retention and erasure jobs, which say so in their own transaction with
-- SET LOCAL esd.audit_maintenance = 'retention' | 'erasure':
--  * retention may delete rows at least a year old (the shortest period);
--  * either may redact a row: names, labels and details may change, and the
--    IP address may only be cleared. What happened, when and by whom (the
--    ids) never change.
-- TRUNCATE and every other change are still refused.
CREATE OR REPLACE FUNCTION "AuditEventRejectMutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    purpose text := current_setting('esd.audit_maintenance', true);
BEGIN
    IF TG_OP = 'DELETE' AND purpose = 'retention'
        AND OLD."createdAt" < now() - interval '365 days' THEN
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND purpose IN ('retention', 'erasure')
        AND NEW."id" = OLD."id"
        AND NEW."createdAt" = OLD."createdAt"
        AND NEW."scope" = OLD."scope"
        AND NEW."action" = OLD."action"
        AND NEW."entityType" = OLD."entityType"
        AND NEW."entityId" IS NOT DISTINCT FROM OLD."entityId"
        AND NEW."actorId" IS NOT DISTINCT FROM OLD."actorId"
        AND NEW."actorRole" IS NOT DISTINCT FROM OLD."actorRole"
        AND NEW."sessionId" IS NOT DISTINCT FROM OLD."sessionId"
        AND NEW."requestId" IS NOT DISTINCT FROM OLD."requestId"
        AND (NEW."ipAddress" IS NULL OR NEW."ipAddress" = OLD."ipAddress") THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'AuditEvent is append-only'
        USING ERRCODE = '55000';
END;
$$;


ALTER TABLE "User" ADD COLUMN "deactivatedAt" TIMESTAMP(3);
-- Accounts already inactive count from their last change.
UPDATE "User" SET "deactivatedAt" = "updatedAt" WHERE "status" = 'INACTIVE';
ALTER TABLE "Attachment" ADD COLUMN "retentionRemoved" BOOLEAN NOT NULL DEFAULT false;
