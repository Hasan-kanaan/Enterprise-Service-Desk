CREATE OR REPLACE FUNCTION "TicketActivityTouch"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."status" IS DISTINCT FROM OLD."status"
        OR NEW."priority" IS DISTINCT FROM OLD."priority"
        OR NEW."assignedTeamId" IS DISTINCT FROM OLD."assignedTeamId"
        OR NEW."assignedAgentId" IS DISTINCT FROM OLD."assignedAgentId"
        OR NEW."title" IS DISTINCT FROM OLD."title"
        OR NEW."description" IS DISTINCT FROM OLD."description"
        OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId"
    THEN
        NEW."lastActivityAt" := GREATEST(OLD."lastActivityAt", now() AT TIME ZONE 'UTC');
    END IF;
    RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "TicketRequesterActivityTouch"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."status" IS DISTINCT FROM OLD."status"
        OR NEW."priority" IS DISTINCT FROM OLD."priority"
        OR NEW."assignedTeamId" IS DISTINCT FROM OLD."assignedTeamId"
        OR NEW."assignedAgentId" IS DISTINCT FROM OLD."assignedAgentId"
        OR NEW."title" IS DISTINCT FROM OLD."title"
        OR NEW."description" IS DISTINCT FROM OLD."description"
        OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId"
        OR NEW."allRegions" IS DISTINCT FROM OLD."allRegions"
        OR NEW."allDepartments" IS DISTINCT FROM OLD."allDepartments"
    THEN
        NEW."requesterActivityAt" := GREATEST(OLD."requesterActivityAt", now() AT TIME ZONE 'UTC');
    END IF;
    RETURN NEW;
END
$$;

UPDATE "Ticket" SET "status" = 'NEW', "waitingSince" = NULL
WHERE "assignedAgentId" IS NULL
  AND "status" IN ('ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'BLOCKED');

DROP TRIGGER "Team_lead_read_only_person" ON "Team";
DROP TRIGGER "Team_lead_change_read_only_person" ON "Team";
ALTER TABLE "Team" DROP CONSTRAINT "Team_teamLeadId_fkey";
DROP INDEX "Team_teamLeadId_key";
ALTER TABLE "Team" DROP COLUMN "teamLeadId";

DROP INDEX "TeamManager_teamId_key";

ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_assignedManagerId_fkey";
DROP INDEX "Ticket_assignedManagerId_createdAt_id_idx";
DROP INDEX "Ticket_status_assignedManagerId_createdAt_id_idx";
ALTER TABLE "Ticket" DROP COLUMN "assignedManagerId";
CREATE INDEX "Ticket_status_assignedTeamId_createdAt_id_idx" ON "Ticket"("status", "assignedTeamId", "createdAt", "id");

DROP TABLE "TicketSuggestedTag";
ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_aiReviewedById_fkey";
ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_aiSuggestedAgentId_fkey";
ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_aiSuggestedCategoryId_fkey";
ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_aiSuggestedTeamId_fkey";
ALTER TABLE "Ticket"
    DROP COLUMN "aiSuggestedCategoryId",
    DROP COLUMN "aiSuggestedPriority",
    DROP COLUMN "aiSuggestedTeamId",
    DROP COLUMN "aiSuggestedAgentId",
    DROP COLUMN "aiConfidence",
    DROP COLUMN "aiReason",
    DROP COLUMN "aiReviewedAt",
    DROP COLUMN "aiReviewedById";

ALTER TABLE "TicketWorkCycle" DROP CONSTRAINT "TicketWorkCycle_endingManagerId_fkey";
DROP INDEX "TicketWorkCycle_endingManagerId_endedAt_id_idx";
ALTER TABLE "TicketWorkCycle" DROP COLUMN "endingManagerId";

DROP TABLE "TicketRoutingTurn";
CREATE TABLE "TicketRoutingTurn" (
    "teamId" INTEGER NOT NULL,
    "turn" BIGINT NOT NULL,

    CONSTRAINT "TicketRoutingTurn_pkey" PRIMARY KEY ("teamId")
);
ALTER TABLE "TicketRoutingTurn" ADD CONSTRAINT "TicketRoutingTurn_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketRoutingConfiguration" DROP COLUMN "lastAssignedManagerId";
ALTER TABLE "TicketRoutingConfiguration" ADD COLUMN "lastAssignedTeamId" INTEGER;

ALTER TABLE "SystemSettings" DROP COLUMN "slaManagerEscalationHours";
DROP INDEX "TicketSlaEscalation_ticketId_level_createdAt_idx";
ALTER TABLE "TicketSlaEscalation" DROP COLUMN "level";
DROP TYPE "SlaEscalationLevel";
CREATE INDEX "TicketSlaEscalation_ticketId_createdAt_idx" ON "TicketSlaEscalation"("ticketId", "createdAt");

ALTER TYPE "NotificationType" RENAME TO "NotificationType_old";
CREATE TYPE "NotificationType" AS ENUM (
    'PRIMARY_AGENT_ASSIGNED',
    'SUBTASK_ASSIGNED',
    'REQUESTER_MESSAGE',
    'SUPPORT_MESSAGE',
    'WAITING_FOR_EMPLOYEE',
    'RESOLVED',
    'REOPENED',
    'AUTO_CLOSE_WARNING',
    'WAITING_REMINDER',
    'LOW_RATING',
    'CLOSED_NO_RESPONSE',
    'WAITING_CLOSE_WARNING',
    'CLOSED_AUTOMATICALLY',
    'WATCHER_ADDED',
    'CLOSED_DUPLICATE',
    'SLA_BREACHED',
    'LINE_MANAGERS_CHANGED',
    'TICKET_DECLINED',
    'APPROVAL_REQUESTED',
    'APPROVAL_REMINDER',
    'APPROVAL_ESCALATED',
    'APPROVAL_GRANTED',
    'APPROVAL_STILL_WAITING',
    'APPROVAL_WITHDRAWN',
    'APPROVAL_DECIDED',
    'APPROVED_TICKET_DECLINED',
    'BACKUP_FAILED',
    'APPROVAL_ADMIN_APPROVED',
    'APPROVAL_ADMIN_SKIPPED',
    'APPROVAL_ADMIN_ACTED',
    'APPROVAL_QUESTION',
    'APPROVAL_QUESTION_REMINDER',
    'APPROVAL_ANSWERED',
    'DATA_EXPORT_REQUESTED',
    'DUPLICATE_ORIGINAL_DONE',
    'DUPLICATE_ORIGINAL_WITHDRAWN',
    'REQUEST_WATCHER_ADDED',
    'TICKET_REACHED_TEAM',
    'SUBTASK_REACHED_TEAM',
    'PRIMARY_AGENT_UNASSIGNED',
    'SUBTASK_UNASSIGNED',
    'REQUESTER_CANCELLED',
    'REQUESTER_CLOSED'
);
ALTER TABLE "Notification" ALTER COLUMN "type" TYPE "NotificationType" USING (
    CASE "type"::text
        WHEN 'SLA_ESCALATED' THEN 'SLA_BREACHED'
        WHEN 'MANAGER_TRANSFERRED' THEN 'TICKET_REACHED_TEAM'
        WHEN 'TICKET_ROUTED' THEN 'TICKET_REACHED_TEAM'
        ELSE "type"::text
    END::"NotificationType"
);
ALTER TABLE "NotificationPreference" DROP CONSTRAINT "NotificationPreference_pkey";
ALTER TABLE "NotificationPreference" ALTER COLUMN "type" TYPE "NotificationType" USING (
    CASE "type"::text
        WHEN 'SLA_ESCALATED' THEN 'SLA_BREACHED'
        WHEN 'MANAGER_TRANSFERRED' THEN 'TICKET_REACHED_TEAM'
        WHEN 'TICKET_ROUTED' THEN 'TICKET_REACHED_TEAM'
        ELSE "type"::text
    END::"NotificationType"
);
DELETE FROM "NotificationPreference" a USING "NotificationPreference" b
WHERE a."userId" = b."userId" AND a."type" = b."type"
  AND (a."email", a.ctid) > (b."email", b.ctid);
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("userId", "type");
DROP TYPE "NotificationType_old";

UPDATE "SavedTicketView" SET
    "page" = CASE "page" WHEN 'intake' THEN 'unassigned' WHEN 'mine' THEN 'assigned' ELSE "page" END,
    "filters" = "filters" - 'queue';
