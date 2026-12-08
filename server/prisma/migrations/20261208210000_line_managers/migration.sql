-- AlterEnum (not used in this migration, so adding it here is safe)
ALTER TYPE "NotificationType" ADD VALUE 'LINE_MANAGERS_CHANGED';

-- CreateEnum
CREATE TYPE "LineManagerType" AS ENUM ('PRIMARY', 'SECONDARY');

-- CreateTable
CREATE TABLE "UserLineManager" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "managerId" INTEGER NOT NULL,
    "type" "LineManagerType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" INTEGER,

    CONSTRAINT "UserLineManager_pkey" PRIMARY KEY ("id"),
    -- Nobody is their own line manager, whatever the link type.
    CONSTRAINT "UserLineManager_not_self" CHECK ("userId" <> "managerId")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserLineManager_userId_managerId_key" ON "UserLineManager"("userId", "managerId");

-- CreateIndex
CREATE INDEX "UserLineManager_managerId_idx" ON "UserLineManager"("managerId");

-- At most one primary line manager per person.
CREATE UNIQUE INDEX "UserLineManager_one_primary" ON "UserLineManager"("userId") WHERE "type" = 'PRIMARY';

-- AddForeignKey
ALTER TABLE "UserLineManager" ADD CONSTRAINT "UserLineManager_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserLineManager" ADD CONSTRAINT "UserLineManager_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserLineManager" ADD CONSTRAINT "UserLineManager_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
