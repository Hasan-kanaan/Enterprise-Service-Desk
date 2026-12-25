-- Help article opens, "solved my problem" clicks and helpful answers by source.
-- AlterTable
ALTER TABLE "HelpArticleFeedback" ADD COLUMN     "fromSuggestion" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "HelpArticleDailyStats" (
    "articleId" INTEGER NOT NULL,
    "day" DATE NOT NULL,
    "suggestionOpens" INTEGER NOT NULL DEFAULT 0,
    "otherOpens" INTEGER NOT NULL DEFAULT 0,
    "solved" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "HelpArticleDailyStats_pkey" PRIMARY KEY ("articleId","day")
);

-- CreateTable
CREATE TABLE "HelpSolvedClick" (
    "articleId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HelpSolvedClick_pkey" PRIMARY KEY ("articleId","userId")
);

-- CreateIndex
CREATE INDEX "HelpArticleDailyStats_day_idx" ON "HelpArticleDailyStats"("day");

-- CreateIndex
CREATE INDEX "HelpSolvedClick_createdAt_idx" ON "HelpSolvedClick"("createdAt");

-- AddForeignKey
ALTER TABLE "HelpArticleDailyStats" ADD CONSTRAINT "HelpArticleDailyStats_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "HelpArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HelpSolvedClick" ADD CONSTRAINT "HelpSolvedClick_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "HelpArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HelpSolvedClick" ADD CONSTRAINT "HelpSolvedClick_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

