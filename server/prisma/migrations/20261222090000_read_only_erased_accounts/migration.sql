CREATE TYPE "SystemAccount" AS ENUM ('FORMER_USER');

ALTER TABLE "User" ADD COLUMN "systemAccount" "SystemAccount";

CREATE UNIQUE INDEX "User_systemAccount_key" ON "User"("systemAccount");

UPDATE "User" SET "systemAccount" = 'FORMER_USER'
WHERE "email" = 'former-user@erased.invalid';

UPDATE "User" SET
    "displayName" = 'Former user',
    "role" = 'EMPLOYEE',
    "status" = 'INACTIVE',
    "jobTitle" = NULL,
    "password" = NULL,
    "activatedAt" = NULL,
    "emailVerifiedAt" = NULL,
    "phoneNumber" = NULL,
    "phoneVerifiedAt" = NULL,
    "regionId" = NULL,
    "departmentId" = NULL,
    "mfaRequired" = false,
    "passwordChangeRequired" = false,
    "erasedAt" = COALESCE("erasedAt", CURRENT_TIMESTAMP),
    "deactivatedAt" = COALESCE("deactivatedAt", CURRENT_TIMESTAMP),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "systemAccount" = 'FORMER_USER'
  AND (
    "displayName" IS DISTINCT FROM 'Former user'
    OR "role" IS DISTINCT FROM 'EMPLOYEE'
    OR "status" IS DISTINCT FROM 'INACTIVE'
    OR "jobTitle" IS NOT NULL
    OR "password" IS NOT NULL
    OR "activatedAt" IS NOT NULL
    OR "emailVerifiedAt" IS NOT NULL
    OR "phoneNumber" IS NOT NULL
    OR "phoneVerifiedAt" IS NOT NULL
    OR "regionId" IS NOT NULL
    OR "departmentId" IS NOT NULL
    OR "mfaRequired"
    OR "passwordChangeRequired"
    OR "erasedAt" IS NULL
    OR "deactivatedAt" IS NULL
  );

UPDATE "User" SET
    "displayName" = 'Former user #' || "id",
    "email" = 'erased-' || "id" || '@erased.invalid',
    "status" = 'INACTIVE',
    "jobTitle" = NULL,
    "password" = NULL,
    "emailVerifiedAt" = NULL,
    "phoneNumber" = NULL,
    "phoneVerifiedAt" = NULL,
    "regionId" = NULL,
    "departmentId" = NULL,
    "mfaRequired" = false,
    "passwordChangeRequired" = false,
    "deactivatedAt" = COALESCE("deactivatedAt", "erasedAt"),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "erasedAt" IS NOT NULL
  AND "systemAccount" IS NULL
  AND (
    "displayName" IS DISTINCT FROM 'Former user #' || "id"
    OR "email" IS DISTINCT FROM 'erased-' || "id" || '@erased.invalid'
    OR "status" IS DISTINCT FROM 'INACTIVE'
    OR "jobTitle" IS NOT NULL
    OR "password" IS NOT NULL
    OR "emailVerifiedAt" IS NOT NULL
    OR "phoneNumber" IS NOT NULL
    OR "phoneVerifiedAt" IS NOT NULL
    OR "regionId" IS NOT NULL
    OR "departmentId" IS NOT NULL
    OR "mfaRequired"
    OR "passwordChangeRequired"
    OR "deactivatedAt" IS NULL
  );

CREATE FUNCTION "esd_account_read_only"(person INTEGER) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM "User"
        WHERE "id" = person
          AND ("erasedAt" IS NOT NULL OR "systemAccount" IS NOT NULL)
    )
$$;

DELETE FROM "RefreshToken" WHERE "esd_account_read_only"("userId");
DELETE FROM "UserSession" WHERE "esd_account_read_only"("userId");
DELETE FROM "MfaLoginChallenge" WHERE "esd_account_read_only"("userId");
DELETE FROM "MfaRecoveryCode" WHERE "esd_account_read_only"("userId");
DELETE FROM "MfaSetupCode" WHERE "esd_account_read_only"("userId");
DELETE FROM "UserMfa" WHERE "esd_account_read_only"("userId");
DELETE FROM "AccountActionToken" WHERE "esd_account_read_only"("userId");
DELETE FROM "AccountInvitationEmail" WHERE "esd_account_read_only"("userId");
DELETE FROM "UserLineManager"
WHERE "esd_account_read_only"("userId") OR "esd_account_read_only"("managerId");
DELETE FROM "UserSpecialty" WHERE "esd_account_read_only"("userId");
DELETE FROM "TeamMember" WHERE "esd_account_read_only"("userId");
DELETE FROM "TeamManager" WHERE "esd_account_read_only"("managerId");
UPDATE "Team" SET "teamLeadId" = NULL WHERE "esd_account_read_only"("teamLeadId");
UPDATE "Department" SET "headUserId" = NULL WHERE "esd_account_read_only"("headUserId");

CREATE FUNCTION "esd_refuse_read_only_account_update"() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."erasedAt" IS NOT NULL OR OLD."systemAccount" IS NOT NULL
       OR NEW."systemAccount" IS NOT NULL THEN
        RAISE EXCEPTION 'This account was erased and can''t be changed'
            USING ERRCODE = 'ESD01';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "User_read_only_when_erased"
BEFORE UPDATE ON "User"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_account_update"();

CREATE FUNCTION "esd_refuse_read_only_person"() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
    person_column TEXT;
BEGIN
    FOREACH person_column IN ARRAY TG_ARGV LOOP
        IF "esd_account_read_only"((to_jsonb(NEW) ->> person_column)::INTEGER) THEN
            RAISE EXCEPTION 'This account was erased and can''t be changed'
                USING ERRCODE = 'ESD01';
        END IF;
    END LOOP;
    RETURN NEW;
END
$$;

CREATE TRIGGER "RefreshToken_read_only_person"
BEFORE INSERT OR UPDATE ON "RefreshToken"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "UserSession_read_only_person"
BEFORE INSERT OR UPDATE ON "UserSession"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "MfaLoginChallenge_read_only_person"
BEFORE INSERT OR UPDATE ON "MfaLoginChallenge"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "MfaRecoveryCode_read_only_person"
BEFORE INSERT OR UPDATE ON "MfaRecoveryCode"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "MfaSetupCode_read_only_person"
BEFORE INSERT OR UPDATE ON "MfaSetupCode"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "UserMfa_read_only_person"
BEFORE INSERT OR UPDATE ON "UserMfa"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "AccountActionToken_read_only_person"
BEFORE INSERT OR UPDATE ON "AccountActionToken"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "AccountInvitationEmail_read_only_person"
BEFORE INSERT OR UPDATE ON "AccountInvitationEmail"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "UserLineManager_read_only_person"
BEFORE INSERT OR UPDATE ON "UserLineManager"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId', 'managerId');

CREATE TRIGGER "UserSpecialty_read_only_person"
BEFORE INSERT OR UPDATE ON "UserSpecialty"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "TeamMember_read_only_person"
BEFORE INSERT OR UPDATE ON "TeamMember"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('userId');

CREATE TRIGGER "TeamManager_read_only_person"
BEFORE INSERT OR UPDATE ON "TeamManager"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('managerId');

CREATE TRIGGER "Team_lead_read_only_person"
BEFORE INSERT ON "Team"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('teamLeadId');

CREATE TRIGGER "Team_lead_change_read_only_person"
BEFORE UPDATE OF "teamLeadId" ON "Team"
FOR EACH ROW WHEN (NEW."teamLeadId" IS DISTINCT FROM OLD."teamLeadId")
EXECUTE FUNCTION "esd_refuse_read_only_person"('teamLeadId');

CREATE TRIGGER "Department_head_read_only_person"
BEFORE INSERT ON "Department"
FOR EACH ROW EXECUTE FUNCTION "esd_refuse_read_only_person"('headUserId');

CREATE TRIGGER "Department_head_change_read_only_person"
BEFORE UPDATE OF "headUserId" ON "Department"
FOR EACH ROW WHEN (NEW."headUserId" IS DISTINCT FROM OLD."headUserId")
EXECUTE FUNCTION "esd_refuse_read_only_person"('headUserId');
