-- New enum values live in their own migration: PostgreSQL cannot use a value
-- in the same transaction that added it (the next migration does).
ALTER TYPE "NotificationType" ADD VALUE 'DATA_EXPORT_REQUESTED';
