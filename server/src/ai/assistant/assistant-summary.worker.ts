import {
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { startJob } from '../../common/job-timer';
import { trackWorkerRun } from '../../observability/worker-runs';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemSettingsService } from '../../settings/system-settings.service';
import { AiProviderError, redact } from '../ai-contract';
import { AiRateLimiter } from '../ai-rate-limiter';
import { askModels } from '../ask-models';
import { withdrawnAnswers, withdrawnSearches } from './assistant-documents';
import {
  AssistantModel,
  SummaryInput,
  summaryTokenReservation,
} from './assistant-model';
import {
  ASSISTANT_SUMMARY_ATTEMPTS,
  ASSISTANT_SUMMARY_BATCH,
  ASSISTANT_SUMMARY_INTERVAL_MS,
  ASSISTANT_SUMMARY_QUIET_MS,
  ASSISTANT_SUMMARY_RETRY_MS,
} from './assistant-summary.config';
import { ASSISTANT_LIMITS } from './assistant.contract';

type Chat = { id: string; lastMessageAt: Date };

@Injectable()
export class AssistantSummaryWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AssistantSummaryWorker.name);
  private stop?: () => void;
  private running?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly model: AssistantModel,
    private readonly limiter: AiRateLimiter,
    private readonly settings: SystemSettingsService,
  ) {}

  onApplicationBootstrap() {
    if (this.model.enabled)
      this.stop = startJob(() => this.trigger(), ASSISTANT_SUMMARY_INTERVAL_MS);
  }

  async onModuleDestroy() {
    this.stop?.();
    await this.running;
  }

  trigger() {
    this.running ??= trackWorkerRun('assistantSummaries', () => this.runOnce())
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.warn(
          `Chat summaries failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  async runOnce(now = new Date()) {
    if (!this.model.enabled || !(await this.settings.get()).aiAgent) return 0;
    let written = 0;
    for (let i = 0; i < ASSISTANT_SUMMARY_BATCH; i++) {
      const chat = await this.claim(now);
      if (!chat) break;
      try {
        if (await this.summarize(chat)) written++;
      } catch (error) {
        if (this.limited(error)) {
          await this.release(chat);
          break;
        }
        this.logger.warn(
          `Chat summary failed: ${
            error instanceof AiProviderError
              ? error.category
              : error instanceof Error
                ? error.name
                : 'unknown error'
          }`,
        );
      }
    }
    return written;
  }

  private limited(error: unknown) {
    return (
      (error instanceof HttpException && error.getStatus() === 429) ||
      (error instanceof AiProviderError && error.category === 'quota')
    );
  }

  private async claim(now: Date) {
    const quiet = new Date(now.getTime() - ASSISTANT_SUMMARY_QUIET_MS);
    const retryAt = new Date(now.getTime() + ASSISTANT_SUMMARY_RETRY_MS);
    const [chat] = await this.prisma.$queryRaw<Chat[]>`
      UPDATE "AssistantConversation" claimed
      SET "summaryAttempts" = claimed."summaryAttempts" + 1,
          "summaryRetryAt" = ${retryAt}
      WHERE claimed."id" = (
        SELECT chat."id" FROM "AssistantConversation" chat
        WHERE chat."deletedAt" IS NULL
          AND chat."lastMessageAt" < ${quiet}
          AND (chat."turnStartedAt" IS NULL OR chat."turnStartedAt" < ${quiet})
          AND (chat."summaryThrough" IS NULL
               OR chat."summaryThrough" < chat."lastMessageAt")
          AND chat."summaryAttempts" < ${ASSISTANT_SUMMARY_ATTEMPTS}
          AND (chat."summaryRetryAt" IS NULL OR chat."summaryRetryAt" <= ${now})
          AND EXISTS (
            SELECT 1 FROM "User" person
            WHERE person."id" = chat."userId" AND person."status" = 'ACTIVE')
          AND EXISTS (
            SELECT 1 FROM "AssistantMessage" answer
            WHERE answer."conversationId" = chat."id"
              AND answer."role" = 'ASSISTANT'
              AND answer."toolResult" IS NULL
              AND (chat."summaryThrough" IS NULL
                   OR answer."createdAt" > chat."summaryThrough"))
        ORDER BY chat."lastMessageAt" DESC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING claimed."id", claimed."lastMessageAt"
    `;
    return chat;
  }

  private release(chat: Chat) {
    return this.prisma.assistantConversation.updateMany({
      where: { id: chat.id, summaryAttempts: { gt: 0 } },
      data: { summaryAttempts: { decrement: 1 }, summaryRetryAt: null },
    });
  }

  private async summarize(chat: Chat) {
    const input = await this.transcript(chat.id);
    if (!input.messages.some(({ from }) => from === 'assistant')) return false;
    const tokens = summaryTokenReservation(input);
    const { answer: text } = await askModels({
      easy: true,
      reserve: (model, countChat) =>
        this.limiter.consumeAssistantSummary(tokens, model, countChat),
      ask: (model, usage) => this.model.summarize(input, usage, model),
    });
    const { count } = await this.prisma.assistantConversation.updateMany({
      where: { id: chat.id, deletedAt: null },
      data: {
        summary: redact(
          text.replace(/\s+/g, ' ').trim(),
          ASSISTANT_LIMITS.summaryChars,
        ),
        summaryThrough: chat.lastMessageAt,
        summaryAttempts: 0,
        summaryRetryAt: null,
      },
    });
    return count > 0;
  }

  private async transcript(conversationId: string): Promise<SummaryInput> {
    const rows = await this.prisma.assistantMessage.findMany({
      where: { conversationId, role: { in: ['USER', 'ASSISTANT'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ASSISTANT_LIMITS.summaryMessages,
      select: {
        id: true,
        role: true,
        content: true,
        toolResult: true,
        createdAt: true,
      },
    });
    const withdrawn = withdrawnAnswers(
      await withdrawnSearches(this.prisma, { conversationId }),
      rows,
    );
    return {
      messages: rows
        .filter((row) => row.toolResult === null && !withdrawn.has(row.id))
        .reverse()
        .map((row) => ({
          from: row.role === 'USER' ? ('person' as const) : 'assistant',
          text: redact(row.content, ASSISTANT_LIMITS.summaryMessageChars),
        })),
    };
  }
}
