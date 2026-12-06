-- Priority changes by managers and team leads, and response targets (SLA).
-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "businessDayEndMinute" INTEGER NOT NULL DEFAULT 1020,
ADD COLUMN     "businessDayStartMinute" INTEGER NOT NULL DEFAULT 540,
ADD COLUMN     "businessDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
ADD COLUMN     "businessTimezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
ADD COLUMN     "defaultPriority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
ADD COLUMN     "slaCriticalAroundClock" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "slaCriticalResolutionMinutes" INTEGER NOT NULL DEFAULT 480,
ADD COLUMN     "slaCriticalResponseMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "slaHighResolutionMinutes" INTEGER NOT NULL DEFAULT 960,
ADD COLUMN     "slaHighResponseMinutes" INTEGER NOT NULL DEFAULT 240,
ADD COLUMN     "slaLowResolutionMinutes" INTEGER NOT NULL DEFAULT 4800,
ADD COLUMN     "slaLowResponseMinutes" INTEGER NOT NULL DEFAULT 960,
ADD COLUMN     "slaMediumResolutionMinutes" INTEGER NOT NULL DEFAULT 2400,
ADD COLUMN     "slaMediumResponseMinutes" INTEGER NOT NULL DEFAULT 480;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "firstRespondedAt" TIMESTAMP(3),
ADD COLUMN     "firstResponseDueAt" TIMESTAMP(3),
ADD COLUMN     "firstResponseWarnAt" TIMESTAMP(3),
ADD COLUMN     "resolutionClockStartedAt" TIMESTAMP(3),
ADD COLUMN     "resolutionDueAt" TIMESTAMP(3),
ADD COLUMN     "resolutionWarnAt" TIMESTAMP(3),
ADD COLUMN     "slaPausedMinutes" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "TicketPriorityChange" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "fromPriority" "TicketPriority" NOT NULL,
    "toPriority" "TicketPriority" NOT NULL,
    "changedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketPriorityChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TicketPriorityChange_ticketId_createdAt_idx" ON "TicketPriorityChange"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "Ticket_status_firstResponseDueAt_idx" ON "Ticket"("status", "firstResponseDueAt");

-- CreateIndex
CREATE INDEX "Ticket_status_resolutionDueAt_idx" ON "Ticket"("status", "resolutionDueAt");

-- AddForeignKey
ALTER TABLE "TicketPriorityChange" ADD CONSTRAINT "TicketPriorityChange_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketPriorityChange" ADD CONSTRAINT "TicketPriorityChange_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Priority history is append-only.
CREATE FUNCTION "TicketPriorityChangeImmutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."ticketId" IS DISTINCT FROM OLD."ticketId"
        OR NEW."fromPriority" IS DISTINCT FROM OLD."fromPriority"
        OR NEW."toPriority" IS DISTINCT FROM OLD."toPriority"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
        RAISE EXCEPTION 'Priority history is immutable'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "TicketPriorityChange_immutable"
    BEFORE UPDATE ON "TicketPriorityChange"
    FOR EACH ROW EXECUTE FUNCTION "TicketPriorityChangeImmutable"();

ALTER TABLE "SystemSettings"
    ADD CONSTRAINT "SystemSettings_business_hours_check"
    CHECK ("businessDayStartMinute" >= 0
        AND "businessDayEndMinute" <= 1440
        AND "businessDayStartMinute" < "businessDayEndMinute"
        AND cardinality("businessDays") > 0);
