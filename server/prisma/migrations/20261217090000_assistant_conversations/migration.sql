-- CreateEnum
CREATE TYPE "AssistantMessageRole" AS ENUM ('USER', 'ASSISTANT', 'TOOL');

-- CreateEnum
CREATE TYPE "AssistantDraftStatus" AS ENUM ('PROPOSED', 'CREATED', 'DISCARDED');

-- AlterTable
ALTER TABLE "RetentionSettings" ADD COLUMN     "assistantConversationDays" INTEGER NOT NULL DEFAULT 90;

-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "aiAgent" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AssistantConversation" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "title" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "turnStartedAt" TIMESTAMP(3),

    CONSTRAINT "AssistantConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantMessage" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "role" "AssistantMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "toolName" VARCHAR(64),
    "toolResult" JSONB,
    "clientMessageId" VARCHAR(128),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantTicketDraft" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "status" "AssistantDraftStatus" NOT NULL DEFAULT 'PROPOSED',
    "payload" JSONB NOT NULL,
    "ticketId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "AssistantTicketDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AssistantConversation_userId_lastMessageAt_idx" ON "AssistantConversation"("userId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "AssistantConversation_lastMessageAt_idx" ON "AssistantConversation"("lastMessageAt");

-- CreateIndex
CREATE INDEX "AssistantMessage_conversationId_createdAt_idx" ON "AssistantMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantMessage_conversationId_clientMessageId_key" ON "AssistantMessage"("conversationId", "clientMessageId");

-- CreateIndex
CREATE INDEX "AssistantTicketDraft_conversationId_createdAt_idx" ON "AssistantTicketDraft"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AssistantTicketDraft_userId_idx" ON "AssistantTicketDraft"("userId");

-- CreateIndex
CREATE INDEX "AssistantTicketDraft_ticketId_idx" ON "AssistantTicketDraft"("ticketId");

-- AddForeignKey
ALTER TABLE "AssistantConversation" ADD CONSTRAINT "AssistantConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantMessage" ADD CONSTRAINT "AssistantMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AssistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantTicketDraft" ADD CONSTRAINT "AssistantTicketDraft_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AssistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantTicketDraft" ADD CONSTRAINT "AssistantTicketDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantTicketDraft" ADD CONSTRAINT "AssistantTicketDraft_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The server enforces the same minimum; the database refuses anything below.
ALTER TABLE "RetentionSettings" ADD CONSTRAINT "RetentionSettings_assistant_minimum"
  CHECK ("assistantConversationDays" >= 7);

-- A draft is decided exactly when it is no longer proposed.
ALTER TABLE "AssistantTicketDraft" ADD CONSTRAINT "AssistantTicketDraft_decided"
  CHECK (("status" = 'PROPOSED') = ("decidedAt" IS NULL));
