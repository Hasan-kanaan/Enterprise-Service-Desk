ALTER TYPE "NotificationType" ADD VALUE 'WAITING_CLOSE_WARNING';
ALTER TYPE "NotificationType" ADD VALUE 'CLOSED_AUTOMATICALLY';

ALTER TABLE "Ticket" ADD COLUMN "closingWarnedAt" TIMESTAMP(3),
ADD COLUMN "closingNotBefore" TIMESTAMP(3);

UPDATE "Ticket" t SET "closingWarnedAt" = w."warnedAt"
FROM (
  SELECT n."ticketId", max(n."createdAt") AS "warnedAt"
  FROM "Notification" n
  WHERE n."type" = 'AUTO_CLOSE_WARNING'
  GROUP BY n."ticketId"
) w
WHERE w."ticketId" = t."id"
  AND t."status" = 'RESOLVED'
  AND w."warnedAt" >= t."resolvedAt";

CREATE FUNCTION "TicketClosingReset"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    IF NEW."status" IS DISTINCT FROM OLD."status"
        OR NEW."resolvedAt" IS DISTINCT FROM OLD."resolvedAt"
        OR NEW."waitingSince" IS DISTINCT FROM OLD."waitingSince"
    THEN
        NEW."closingWarnedAt" := NULL;
        NEW."closingNotBefore" := NULL;
    END IF;
    RETURN NEW;
END
$fn$;

CREATE TRIGGER "Ticket_closing_reset"
    BEFORE UPDATE ON "Ticket"
    FOR EACH ROW EXECUTE FUNCTION "TicketClosingReset"();

CREATE FUNCTION "TicketClosingResetFromMessage"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE "Ticket" SET "closingWarnedAt" = NULL
    WHERE "id" = NEW."ticketId" AND "closingWarnedAt" IS NOT NULL;
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "TicketMessage_closing_reset"
    AFTER INSERT ON "TicketMessage"
    FOR EACH ROW EXECUTE FUNCTION "TicketClosingResetFromMessage"();

UPDATE "SystemSettings" SET
  "autoCloseAfterHours" = GREATEST("autoCloseAfterHours", 2),
  "waitingAutoCloseAfterHours" = CASE
    WHEN "waitingAutoCloseAfterHours" = 1 THEN 2
    ELSE "waitingAutoCloseAfterHours" END;
UPDATE "SystemSettings" SET
  "autoCloseWarningHours" = LEAST(
    "autoCloseWarningHours",
    "autoCloseAfterHours" / 2,
    CASE WHEN "waitingAutoCloseAfterHours" > 0
      THEN "waitingAutoCloseAfterHours" / 2 END);

ALTER TABLE "SystemSettings"
  ADD CONSTRAINT "SystemSettings_closing_check" CHECK (
    "autoCloseAfterHours" >= 2
    AND "waitingAutoCloseAfterHours" <> 1
    AND "autoCloseWarningHours" * 2 <= "autoCloseAfterHours"
    AND ("waitingAutoCloseAfterHours" = 0
      OR "autoCloseWarningHours" * 2 <= "waitingAutoCloseAfterHours")
  );
