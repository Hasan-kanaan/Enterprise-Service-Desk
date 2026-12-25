-- New enum values live in their own migration: PostgreSQL cannot use a value
-- in the same transaction that added it (the next migration does).
ALTER TYPE "TicketStatus" ADD VALUE 'DECLINED';
ALTER TYPE "TicketWorkCycleOutcome" ADD VALUE 'DECLINED';
ALTER TYPE "NotificationType" ADD VALUE 'TICKET_DECLINED';
CREATE TYPE "DeclineSource" AS ENUM ('SUPPORT');
CREATE TYPE "DeclineCategory" AS ENUM ('OUT_OF_SCOPE', 'NOT_SUPPORTED', 'AGAINST_POLICY', 'OTHER');
