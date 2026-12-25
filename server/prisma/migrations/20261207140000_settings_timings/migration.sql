-- Ticket timing and help search limits, editable by the super admin (were env variables).
-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "autoCloseAfterHours" INTEGER NOT NULL DEFAULT 72,
ADD COLUMN     "autoCloseWarningHours" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN     "helpSearchDailyLimit" INTEGER NOT NULL DEFAULT 1000,
ADD COLUMN     "helpSearchHourlyLimit" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "notificationEmailDelaySeconds" INTEGER NOT NULL DEFAULT 120,
ADD COLUMN     "waitingAutoCloseAfterHours" INTEGER NOT NULL DEFAULT 168,
ADD COLUMN     "waitingReminderAfterHours" INTEGER NOT NULL DEFAULT 48,
ADD COLUMN     "waitingReminderMax" INTEGER NOT NULL DEFAULT 2;


ALTER TABLE "SystemSettings"
  ADD CONSTRAINT "SystemSettings_timings_check" CHECK (
    "autoCloseAfterHours" BETWEEN 1 AND 8760
    AND "autoCloseWarningHours" BETWEEN 1 AND 8760
    AND "waitingReminderAfterHours" BETWEEN 1 AND 8760
    AND "waitingReminderMax" BETWEEN 0 AND 10
    AND "waitingAutoCloseAfterHours" BETWEEN 0 AND 8760
    AND "notificationEmailDelaySeconds" BETWEEN 0 AND 86400
    AND "helpSearchHourlyLimit" BETWEEN 0 AND 1000
    AND "helpSearchDailyLimit" BETWEEN 0 AND 100000
  );
