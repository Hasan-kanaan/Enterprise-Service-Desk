-- Scheduled requester notifications: auto-close warnings and "waiting on you" reminders.
-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'AUTO_CLOSE_WARNING';
ALTER TYPE "NotificationType" ADD VALUE 'WAITING_REMINDER';

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN "waitingSince" TIMESTAMP(3);

-- Tickets already waiting start their reminder clock from their last update.
UPDATE "Ticket" SET "waitingSince" = "updatedAt" WHERE "status" = 'WAITING_FOR_EMPLOYEE';
