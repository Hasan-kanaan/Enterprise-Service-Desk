-- Tickets left waiting on the requester close automatically after a quiet period.
-- AlterEnum
ALTER TYPE "TicketCloseSource" ADD VALUE 'NO_RESPONSE';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'CLOSED_NO_RESPONSE';
