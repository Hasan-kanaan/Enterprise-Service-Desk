import { ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

const openSubtaskSelect = {
  id: true,
  title: true,
  assignedTeam: { select: { id: true, name: true } },
  assignedAgent: { select: { id: true, displayName: true } },
} satisfies Prisma.SubtaskSelect;

export type OpenSubtask = {
  id: number;
  title: string;
  team: { id: number; name: string } | null;
  agent: { id: number; displayName: string } | null;
};

export async function openSubtasks(
  db: Prisma.TransactionClient,
  cycleId: number,
): Promise<OpenSubtask[]> {
  const rows = await db.subtask.findMany({
    where: {
      createdInCycleId: cycleId,
      status: { in: ['TODO', 'IN_PROGRESS'] },
    },
    orderBy: { id: 'asc' },
    select: openSubtaskSelect,
  });
  return rows.map(({ id, title, assignedTeam, assignedAgent }) => ({
    id,
    title,
    team: assignedTeam,
    agent: assignedAgent,
  }));
}

export function refuseOpenSubtasks(open: OpenSubtask[]): never {
  throw new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: 'OPEN_SUBTASKS',
    message: openSubtasksMessage(open),
    subtasks: open,
  });
}

export function openSubtasksMessage(open: OpenSubtask[]) {
  const names = open.map(({ title, team }) =>
    team ? `"${title}" (${team.name})` : `"${title}"`,
  );
  return open.length === 1
    ? `The subtask ${names[0]} isn't finished yet.`
    : `These subtasks aren't finished yet: ${names.join(', ')}.`;
}
