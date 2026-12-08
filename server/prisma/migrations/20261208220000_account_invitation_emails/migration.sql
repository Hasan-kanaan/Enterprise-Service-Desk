-- CreateTable
CREATE TABLE "AccountInvitationEmail" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "status" "NotificationEmailStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "lastError" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" INTEGER,

    CONSTRAINT "AccountInvitationEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountInvitationEmail_status_nextAttemptAt_idx" ON "AccountInvitationEmail"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "AccountInvitationEmail_userId_idx" ON "AccountInvitationEmail"("userId");

-- AddForeignKey
ALTER TABLE "AccountInvitationEmail" ADD CONSTRAINT "AccountInvitationEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountInvitationEmail" ADD CONSTRAINT "AccountInvitationEmail_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
