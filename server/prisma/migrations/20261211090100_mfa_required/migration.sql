-- Who must use two-step sign-in beyond admins: per person and per role.
ALTER TABLE "User" ADD COLUMN "mfaRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SystemSettings"
  ADD COLUMN "mfaRequiredManagers" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "mfaRequiredAgents" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "mfaRequiredEmployees" BOOLEAN NOT NULL DEFAULT false;

-- Admins signed in before two-step sign-in existed must set it up first.
UPDATE "UserSession" s
SET "mfaSetupRequired" = true
FROM "User" u
WHERE s."userId" = u.id
  AND s."revokedAt" IS NULL
  AND u.role IN ('ADMIN', 'SUPER_ADMIN')
  AND NOT EXISTS (
    SELECT 1 FROM "UserMfa" m
    WHERE m."userId" = u.id AND m."confirmedAt" IS NOT NULL
  );
