CREATE TABLE "SubtaskReopening" (
    "id" SERIAL NOT NULL,
    "subtaskId" INTEGER NOT NULL,
    "reason" VARCHAR(500),
    "previousStatus" "SubtaskStatus" NOT NULL,
    "completedAt" TIMESTAMP(3),
    "completedById" INTEGER,
    "reopenedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubtaskReopening_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SubtaskReopening_subtaskId_id_idx" ON "SubtaskReopening"("subtaskId", "id");
CREATE INDEX "SubtaskReopening_completedById_idx" ON "SubtaskReopening"("completedById");
CREATE INDEX "SubtaskReopening_reopenedById_idx" ON "SubtaskReopening"("reopenedById");

ALTER TABLE "SubtaskReopening" ADD CONSTRAINT "SubtaskReopening_subtaskId_fkey" FOREIGN KEY ("subtaskId") REFERENCES "Subtask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubtaskReopening" ADD CONSTRAINT "SubtaskReopening_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SubtaskReopening" ADD CONSTRAINT "SubtaskReopening_reopenedById_fkey" FOREIGN KEY ("reopenedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
