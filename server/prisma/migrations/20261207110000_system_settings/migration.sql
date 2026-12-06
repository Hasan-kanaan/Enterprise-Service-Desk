-- Runtime switches for AI features and help article search, controlled by SUPER_ADMIN.
-- CreateEnum
CREATE TYPE "HelpSearchMode" AS ENUM ('HYBRID', 'KEYWORD');

-- CreateTable
CREATE TABLE "SystemSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "aiDraftAssistance" BOOLEAN NOT NULL DEFAULT true,
    "aiVoiceDictation" BOOLEAN NOT NULL DEFAULT true,
    "aiRoutingSuggestions" BOOLEAN NOT NULL DEFAULT false,
    "aiKnowledgeSuggestions" BOOLEAN NOT NULL DEFAULT true,
    "helpSearchMode" "HelpSearchMode" NOT NULL DEFAULT 'HYBRID',
    "updatedById" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SystemSettings_pkey" PRIMARY KEY ("id")
);

