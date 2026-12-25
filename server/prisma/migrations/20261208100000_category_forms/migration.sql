-- Versioned per-category request forms and the answers stored on tickets.
-- AlterTable
ALTER TABLE "TicketCategory" ADD COLUMN     "hint" VARCHAR(500);

-- CreateTable
CREATE TABLE "CategoryFormVersion" (
    "id" SERIAL NOT NULL,
    "categoryId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "fields" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" INTEGER,

    CONSTRAINT "CategoryFormVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketFormSubmission" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "formVersionId" INTEGER NOT NULL,
    "answers" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" INTEGER,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "TicketFormSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CategoryFormVersion_categoryId_version_key" ON "CategoryFormVersion"("categoryId", "version");

-- CreateIndex
CREATE INDEX "TicketFormSubmission_ticketId_createdAt_idx" ON "TicketFormSubmission"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "TicketFormSubmission_formVersionId_idx" ON "TicketFormSubmission"("formVersionId");

-- AddForeignKey
ALTER TABLE "CategoryFormVersion" ADD CONSTRAINT "CategoryFormVersion_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "TicketCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CategoryFormVersion" ADD CONSTRAINT "CategoryFormVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketFormSubmission" ADD CONSTRAINT "TicketFormSubmission_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketFormSubmission" ADD CONSTRAINT "TicketFormSubmission_formVersionId_fkey" FOREIGN KEY ("formVersionId") REFERENCES "CategoryFormVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketFormSubmission" ADD CONSTRAINT "TicketFormSubmission_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- At most one current answer set per ticket.
CREATE UNIQUE INDEX "TicketFormSubmission_current_key" ON "TicketFormSubmission"("ticketId") WHERE "supersededAt" IS NULL;

-- A form version never changes once created: editing a form adds a version.
CREATE FUNCTION "CategoryFormVersionImmutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."categoryId" IS DISTINCT FROM OLD."categoryId"
        OR NEW."version" IS DISTINCT FROM OLD."version"
        OR NEW."fields" IS DISTINCT FROM OLD."fields"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
        RAISE EXCEPTION 'Category form versions are immutable'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "CategoryFormVersion_immutable"
    BEFORE UPDATE ON "CategoryFormVersion"
    FOR EACH ROW EXECUTE FUNCTION "CategoryFormVersionImmutable"();

-- Submitted answers are history: they can only be superseded, once.
CREATE FUNCTION "TicketFormSubmissionImmutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."ticketId" IS DISTINCT FROM OLD."ticketId"
        OR NEW."formVersionId" IS DISTINCT FROM OLD."formVersionId"
        OR NEW."answers" IS DISTINCT FROM OLD."answers"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
        OR (OLD."supersededAt" IS NOT NULL
            AND NEW."supersededAt" IS DISTINCT FROM OLD."supersededAt") THEN
        RAISE EXCEPTION 'Ticket form answers are immutable once submitted'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "TicketFormSubmission_immutable"
    BEFORE UPDATE ON "TicketFormSubmission"
    FOR EACH ROW EXECUTE FUNCTION "TicketFormSubmissionImmutable"();
