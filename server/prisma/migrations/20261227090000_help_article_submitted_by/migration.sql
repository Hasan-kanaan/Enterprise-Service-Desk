ALTER TABLE "HelpArticle" ADD COLUMN "submittedById" INTEGER;

ALTER TABLE "HelpArticle" ADD CONSTRAINT "HelpArticle_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
