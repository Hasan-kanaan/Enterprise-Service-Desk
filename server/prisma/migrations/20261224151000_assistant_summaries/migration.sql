ALTER TABLE "AssistantConversation" ADD COLUMN     "summary" VARCHAR(500),
ADD COLUMN     "summaryAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "summaryRetryAt" TIMESTAMP(3),
ADD COLUMN     "summaryThrough" TIMESTAMP(3);

CREATE INDEX "AssistantMessage_toolResult_idx" ON "AssistantMessage" USING GIN ("toolResult" jsonb_path_ops);

ALTER TABLE "AssistantConversation" ADD CONSTRAINT "AssistantConversation_deleted_summary"
  CHECK ("deletedAt" IS NULL OR "summary" IS NULL);
