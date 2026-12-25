import {
  CompanyKnowledgeAudience,
  Prisma,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ToolDisplay } from './assistant.contract';

export async function withdrawnSearches(
  prisma: PrismaService,
  where: Pick<
    Prisma.AssistantMessageWhereInput,
    'conversationId' | 'createdAt'
  >,
) {
  const searches = (
    await prisma.assistantMessage.findMany({
      where: { ...where, role: 'TOOL', toolName: 'search_help_articles' },
      select: { conversationId: true, toolResult: true, createdAt: true },
    })
  ).flatMap(({ conversationId, toolResult, createdAt }) => {
    const display = toolResult as ToolDisplay | null;
    return display?.kind === 'articles' && display.documents?.length
      ? [
          {
            conversationId,
            createdAt,
            ids: display.documents.map(({ id }) => id),
          },
        ]
      : [];
  });
  if (!searches.length) return [];
  const open = new Set(
    (
      await prisma.companyKnowledgeDocument.findMany({
        where: {
          id: { in: [...new Set(searches.flatMap(({ ids }) => ids))] },
          audience: CompanyKnowledgeAudience.EVERYONE,
        },
        select: { id: true },
      })
    ).map(({ id }) => id),
  );
  return searches.filter(({ ids }) => !ids.every((id) => open.has(id)));
}

export function withdrawnAnswers(
  searches: { createdAt: Date }[],
  newestFirst: { id: string; role: string; createdAt: Date }[],
) {
  const answers = new Set<string>();
  for (const { createdAt } of searches) {
    const answer = newestFirst.findLast(
      (row) => row.role === 'ASSISTANT' && row.createdAt > createdAt,
    );
    if (answer) answers.add(answer.id);
  }
  return answers;
}
