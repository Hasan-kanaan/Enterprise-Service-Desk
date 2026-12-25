-- New enum values live in their own migration: PostgreSQL cannot use a value
-- in the same transaction that added it.
ALTER TYPE "NotificationType" ADD VALUE 'BACKUP_FAILED';
