-- Reply templates: personal or team-shared canned replies.
CREATE TABLE "ReplyTemplate" (
    "id" SERIAL NOT NULL,
    "ownerId" INTEGER,
    "teamId" INTEGER,
    "title" VARCHAR(80) NOT NULL,
    "body" TEXT NOT NULL,
    "setStatus" "TicketStatus",
    "updatedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReplyTemplate_pkey" PRIMARY KEY ("id"),
    -- Exactly one scope: a person's own, or a team's.
    CONSTRAINT "ReplyTemplate_one_scope" CHECK (("ownerId" IS NULL) <> ("teamId" IS NULL)),
    -- Only follow-up statuses that need nothing more than the reply itself.
    CONSTRAINT "ReplyTemplate_set_status" CHECK (
        "setStatus" IS NULL OR "setStatus" IN ('IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'BLOCKED')
    )
);
CREATE INDEX "ReplyTemplate_ownerId_title_idx" ON "ReplyTemplate"("ownerId", "title");
CREATE INDEX "ReplyTemplate_teamId_title_idx" ON "ReplyTemplate"("teamId", "title");
ALTER TABLE "ReplyTemplate" ADD CONSTRAINT "ReplyTemplate_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReplyTemplate" ADD CONSTRAINT "ReplyTemplate_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReplyTemplate" ADD CONSTRAINT "ReplyTemplate_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
