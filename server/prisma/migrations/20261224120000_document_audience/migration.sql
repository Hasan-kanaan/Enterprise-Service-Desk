CREATE TYPE "CompanyKnowledgeAudience" AS ENUM ('EVERYONE', 'SUPPORT', 'ADMINS');

ALTER TABLE "CompanyKnowledgeDocument" ADD COLUMN "audience" "CompanyKnowledgeAudience" NOT NULL DEFAULT 'SUPPORT';
