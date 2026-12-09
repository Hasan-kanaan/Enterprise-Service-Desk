import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { TicketAuthorizationService } from '../tickets/ticket-authorization.service';
import { TicketAuthorizationUser } from '../tickets/ticket-authorization.types';
import { AiRateLimiter } from './ai-rate-limiter';
import {
  AiRecommendationProvider,
  draftTokenReservation,
} from './gemini.provider';
import { AiUnavailableException } from './ai-unavailable.exception';
import {
  AiProviderError,
  AI_MODEL,
  AI_PROMPT_BYTES,
  redact,
} from './ai-contract';
import {
  DRAFT_CANDIDATE_LIMIT,
  DRAFT_DESCRIPTION_MAX,
  DRAFT_HINT_MAX,
  DRAFT_DESCRIPTION_MIN,
  DRAFT_PROMPT_VERSION,
  DraftAiInput,
  meaningfulCharacters,
  validateDraftResult,
} from './ticket-assistance.contract';
import { TicketAssistanceDto } from './ticket-assistance.dto';

/**
 * Every category is sent. Hints are the optional extra: if a very large
 * directory would push the request over the size limit, they are left out
 * rather than dropping categories.
 */
function fitCandidates(
  candidates: DraftAiInput['candidates'],
): DraftAiInput['candidates'] {
  const size = (value: DraftAiInput['candidates']) =>
    Buffer.byteLength(JSON.stringify(value));
  const room = AI_PROMPT_BYTES - 16_000 - DRAFT_DESCRIPTION_MAX * 2;
  if (size(candidates) <= room) return candidates;
  return {
    ...candidates,
    categories: candidates.categories.map(({ id, name }) => ({ id, name })),
  };
}

@Injectable()
export class TicketAssistanceService {
  private readonly logger = new Logger(TicketAssistanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: TicketAuthorizationService,
    private readonly provider: AiRecommendationProvider,
    private readonly limiter: AiRateLimiter,
  ) {}

  private choices(actor: TicketAuthorizationUser) {
    this.policy.assertCanCreateTicket(actor);
    return this.prisma.$transaction(
      async (db) => {
        await requireActiveActor(db, actor);
        const query = {
          where: { archivedAt: null },
          select: { id: true, name: true },
          orderBy: { id: 'asc' },
          take: DRAFT_CANDIDATE_LIMIT,
        } as const;
        const [categories, tags, regions, departments] = await Promise.all([
          db.ticketCategory.findMany({
            ...query,
            select: { id: true, name: true, hint: true },
          }),
          db.ticketTag.findMany(query),
          db.region.findMany(query),
          db.department.findMany(query),
        ]);
        const clean = (items: { id: number; name: string }[]) =>
          items.map((c) => ({ id: c.id, name: redact(c.name, 100) }));
        return {
          categories: categories.map((c) => ({
            id: c.id,
            name: redact(c.name, 100),
            ...(c.hint?.trim()
              ? { hint: redact(c.hint.trim(), DRAFT_HINT_MAX) }
              : {}),
          })),
          tags: clean(tags),
          regions: clean(regions),
          departments: clean(departments),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async assist(actor: TicketAuthorizationUser, dto: TicketAssistanceDto) {
    if (
      typeof dto.description !== 'string' ||
      dto.description.length > DRAFT_DESCRIPTION_MAX ||
      meaningfulCharacters(dto.description) < DRAFT_DESCRIPTION_MIN ||
      (dto.title !== undefined &&
        (typeof dto.title !== 'string' || dto.title.length > 200))
    )
      throw new BadRequestException(
        'For AI assistance, use a description with at least 20 letters or digits and no more than 3,000 characters, and a title of at most 200 characters. Your manual ticket can still be submitted.',
      );
    const candidates = await this.choices(actor);
    const input: DraftAiInput = {
      draft: {
        title: redact(dto.title ?? '', 200),
        description: redact(dto.description, DRAFT_DESCRIPTION_MAX),
      },
      candidates: fitCandidates(candidates),
    };
    const reservation = this.limiter.consumeRequester(
      actor.id,
      undefined,
      draftTokenReservation(input),
    );
    let used: number | null = null;
    let answered = false;
    let result: ReturnType<typeof validateDraftResult>;
    try {
      const raw = await this.provider.generateDraft(input, (tokens) => {
        used = tokens;
      });
      answered = true;
      reservation.settle(used, true);
      result = validateDraftResult(raw, input);
    } catch (error) {
      if (!answered) reservation.settle(used, false);
      if (error instanceof AiProviderError) {
        this.logger.warn(
          `Gemini draft request failed: category=${error.category} httpStatus=${error.httpStatus ?? 'none'}`,
        );
        if (error.category === 'quota' || error.httpStatus === 429)
          throw new HttpException(
            'Gemini request limit reached. Please wait and try again.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        if ([400, 413, 415, 422].includes(error.httpStatus ?? 0))
          throw new BadRequestException(
            'Gemini rejected this request. Your original text is preserved; try again later or complete the ticket manually.',
          );
      } else {
        this.logger.error('Gemini draft request failed unexpectedly');
      }
      throw new AiUnavailableException();
    }
    const current = await this.choices(actor);
    if (JSON.stringify(current) !== JSON.stringify(candidates))
      throw new ConflictException(
        'Available choices changed. Review your draft and ask for assistance again.',
      );
    return {
      ...result,
      provider: 'gemini',
      model: AI_MODEL,
      promptVersion: DRAFT_PROMPT_VERSION,
      generatedAt: new Date().toISOString(),
    };
  }
}
