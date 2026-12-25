CREATE TYPE "AssistantDraftKind" AS ENUM ('REQUEST', 'REPLY');

ALTER TYPE "AssistantDraftStatus" ADD VALUE 'SENT';

ALTER TABLE "AssistantTicketDraft" ADD COLUMN     "kind" "AssistantDraftKind" NOT NULL DEFAULT 'REQUEST';
