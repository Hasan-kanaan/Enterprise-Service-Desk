INSERT INTO "NotificationPreference" ("userId", "type", "email", "updatedAt")
SELECT p."userId",
  CASE p."type"
    WHEN 'AUTO_CLOSE_WARNING' THEN 'WAITING_CLOSE_WARNING'::"NotificationType"
    ELSE 'CLOSED_AUTOMATICALLY'::"NotificationType" END,
  false, CURRENT_TIMESTAMP
FROM "NotificationPreference" p
WHERE p."email" = false
  AND p."type" IN ('AUTO_CLOSE_WARNING', 'CLOSED_NO_RESPONSE')
ON CONFLICT DO NOTHING;
