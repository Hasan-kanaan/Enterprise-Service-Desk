-- Daily encrypted database backups: one row per attempt, never the backup itself.
CREATE TYPE "BackupTrigger" AS ENUM ('SCHEDULED', 'MANUAL', 'TERMINAL');
CREATE TYPE "BackupStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');
CREATE TYPE "BackupTier" AS ENUM ('DAILY', 'WEEKLY');

CREATE TABLE "BackupRun" (
    "id" SERIAL NOT NULL,
    "trigger" "BackupTrigger" NOT NULL,
    "slot" VARCHAR(10),
    "requestedById" INTEGER,
    "status" "BackupStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "tier" "BackupTier",
    "objectName" VARCHAR(200),
    "sizeBytes" BIGINT,
    "sha256" CHAR(64),
    "keyId" VARCHAR(32),
    "error" VARCHAR(500),
    "verifiedAt" TIMESTAMP(3),
    "verifyOk" BOOLEAN,
    "verifyMessage" VARCHAR(500),

    CONSTRAINT "BackupRun_pkey" PRIMARY KEY ("id"),
    -- A finished success always says what was stored and where.
    CONSTRAINT "BackupRun_success_complete" CHECK (
        "status" <> 'SUCCEEDED' OR (
            "finishedAt" IS NOT NULL AND "objectName" IS NOT NULL AND
            "sizeBytes" IS NOT NULL AND "sha256" IS NOT NULL AND
            "keyId" IS NOT NULL AND "tier" IS NOT NULL
        )
    ),
    CONSTRAINT "BackupRun_slot_scheduled" CHECK (("slot" IS NOT NULL) = ("trigger" = 'SCHEDULED'))
);

CREATE UNIQUE INDEX "BackupRun_slot_key" ON "BackupRun"("slot");
CREATE INDEX "BackupRun_status_finishedAt_idx" ON "BackupRun"("status", "finishedAt");

ALTER TABLE "SystemSettings"
    ADD COLUMN "backupEnabled" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "backupTimeMinute" INTEGER NOT NULL DEFAULT 120,
    ADD CONSTRAINT "SystemSettings_backupTimeMinute_range" CHECK ("backupTimeMinute" BETWEEN 0 AND 1439);
