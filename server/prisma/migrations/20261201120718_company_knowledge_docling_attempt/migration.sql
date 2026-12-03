-- AlterTable
ALTER TABLE "CompanyKnowledgeDocument" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "CompanyKnowledgeDocumentVersion" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "CompanyKnowledgeExtractedText" ALTER COLUMN "updatedAt" DROP DEFAULT;
