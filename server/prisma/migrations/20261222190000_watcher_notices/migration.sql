ALTER TYPE "NotificationType" ADD VALUE 'REQUEST_WATCHER_ADDED';

ALTER TABLE "Notification" ADD COLUMN "subjectUserId" INTEGER;

CREATE INDEX "Notification_subjectUserId_idx" ON "Notification"("subjectUserId");

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_subjectUserId_fkey" FOREIGN KEY ("subjectUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
