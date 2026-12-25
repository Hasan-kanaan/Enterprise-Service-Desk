-- New enum values live in their own migration: PostgreSQL cannot use a value
-- in the same transaction that added it (the next migration does).
ALTER TYPE "ApprovalSkipReason" ADD VALUE 'ADMIN_SKIPPED';
ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_ADMIN_APPROVED';
ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_ADMIN_SKIPPED';
ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_ADMIN_ACTED';
