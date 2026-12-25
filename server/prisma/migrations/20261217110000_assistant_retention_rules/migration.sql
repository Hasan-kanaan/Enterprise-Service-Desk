-- AlterTable
ALTER TABLE "AssistantConversation" ADD COLUMN     "deletedAt" TIMESTAMP(3);

ALTER TABLE "RetentionSettings" ADD CONSTRAINT "RetentionSettings_assistant_maximum"
  CHECK ("assistantConversationDays" <= 365 AND "assistantConversationDays" <= "anonymizeAfterDays");
