import { HttpException, Injectable } from '@nestjs/common';
import type { LimitRule } from '../limits/limit-store';
import { LimitsService } from '../limits/limits.service';
import { tooManyRequestsBody } from '../limits/too-many-requests';
import { AI_MODEL } from './ai-contract';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const FEATURE_LIMITS = {
  knowledge: { hour: 15, day: 40 },
  assistant: { hour: 25, day: 60 },
} as const;

const FEATURE_GLOBAL_SHARE: Partial<
  Record<keyof typeof FEATURE_LIMITS, { minute: number; day: number }>
> = { assistant: { minute: 8, day: 250 } };

const SUMMARY_LIMITS = { minute: 2, day: 80 } as const;

/** Gemini's per-minute token pool this server keeps itself within. */
export const GLOBAL_TOKENS_PER_MINUTE = 225000;

const TOKENS: LimitRule = {
  key: 'ai-tokens:shared',
  limit: GLOBAL_TOKENS_PER_MINUTE,
  windowMs: MINUTE,
};

const ofModel = (rule: LimitRule, model: string): LimitRule =>
  model === AI_MODEL ? rule : { ...rule, key: `${rule.key}:${model}` };

type Rule = LimitRule & { scope?: 'shared-minute' | 'shared-daily' };

/**
 * Tokens held for one call. Settle it once the call is over: the pool then
 * counts what Gemini reported using instead of the estimate. Request counts
 * (per person, per minute, per day) are never given back.
 */
export class TokenReservation {
  private settled = false;
  constructor(
    readonly tokens: number,
    private readonly giveBack: (tokens: number) => Promise<void>,
  ) {}

  /**
   * `usedTokens` is Gemini's reported total, or null when unknown. A call
   * that failed without a report releases everything (Gemini returned no
   * answer, so it spent nothing we can see); a successful call without a
   * report keeps the estimate.
   */
  async settle(usedTokens: number | null, succeeded: boolean) {
    if (this.settled) return;
    this.settled = true;
    const used =
      usedTokens !== null && Number.isFinite(usedTokens) && usedTokens >= 0
        ? Math.round(usedTokens)
        : succeeded
          ? this.tokens
          : 0;
    if (used !== this.tokens) await this.giveBack(this.tokens - used);
  }
}

@Injectable()
export class AiRateLimiter {
  constructor(private readonly limits: LimitsService) {}

  /** Tokens held or reported in the last minute, from the shared pool. */
  tokensUsedThisMinute(model = AI_MODEL) {
    return this.limits.used(ofModel(TOKENS, model));
  }

  consumeKnowledge(
    userId: number,
    tokens = 2048,
    model = AI_MODEL,
    countPerson = true,
  ) {
    return this.consumeFeature(userId, 'knowledge', tokens, model, countPerson);
  }

  consumeAssistant(
    userId: number,
    tokens = 2048,
    model = AI_MODEL,
    countPerson = true,
  ) {
    return this.consumeFeature(userId, 'assistant', tokens, model, countPerson);
  }

  consumeAssistantSummary(tokens = 2048, model = AI_MODEL, countChat = true) {
    if (!countChat) return this.consume('assistant', tokens, model, []);
    return this.consume('assistant', tokens, model, [
      {
        key: 'ai-assistant-summary-minute:shared',
        limit: SUMMARY_LIMITS.minute,
        windowMs: MINUTE,
        scope: 'shared-minute',
      },
      {
        key: 'ai-assistant-summary-day:shared',
        limit: SUMMARY_LIMITS.day,
        windowMs: DAY,
        scope: 'shared-daily',
      },
    ]);
  }

  private consumeFeature(
    userId: number,
    feature: keyof typeof FEATURE_LIMITS,
    estimate: number,
    model: string,
    countPerson: boolean,
  ) {
    if (!countPerson) return this.consume(feature, estimate, model, []);
    return this.consume(feature, estimate, model, [
      {
        key: this.limits.key(`ai-${feature}-hour`, userId),
        limit: FEATURE_LIMITS[feature].hour,
        windowMs: HOUR,
      },
      {
        key: this.limits.key(`ai-${feature}-day`, userId),
        limit: FEATURE_LIMITS[feature].day,
        windowMs: DAY,
      },
    ]);
  }

  private async consume(
    feature: keyof typeof FEATURE_LIMITS,
    estimate: number,
    model: string,
    own: Rule[],
  ) {
    const pool = ofModel(TOKENS, model);
    const tokens = Math.ceil(estimate);
    const share = FEATURE_GLOBAL_SHARE[feature];
    const rules: Rule[] = [
      ...own,
      ...(share
        ? [
            {
              ...ofModel(
                {
                  key: `ai-${feature}-minute:shared`,
                  limit: share.minute,
                  windowMs: MINUTE,
                },
                model,
              ),
              scope: 'shared-minute' as const,
            },
            {
              ...ofModel(
                {
                  key: `ai-${feature}-day:shared`,
                  limit: share.day,
                  windowMs: DAY,
                },
                model,
              ),
              scope: 'shared-daily' as const,
            },
          ]
        : []),
      {
        ...ofModel(
          { key: 'ai-minute:shared', limit: 12, windowMs: MINUTE },
          model,
        ),
        scope: 'shared-minute',
      },
      {
        ...ofModel({ key: 'ai-day:shared', limit: 400, windowMs: DAY }, model),
        scope: 'shared-daily',
      },
      { ...pool, weight: tokens, scope: 'shared-minute' },
    ];
    const { at, waitsMs } = await this.limits.take(rules);
    const exceeded = rules.filter((_, index) => waitsMs[index] > 0);
    if (exceeded.length)
      throw new HttpException(
        {
          ...tooManyRequestsBody(
            Math.max(...waitsMs),
            'AI generation limit reached.',
          ),
          ...(exceeded.some(({ scope }) => scope === 'shared-daily')
            ? { scope: 'shared-daily' }
            : exceeded.every(({ scope }) => scope === 'shared-minute')
              ? { scope: 'shared-minute' }
              : {}),
        },
        429,
      );
    return new TokenReservation(tokens, (unused) =>
      this.limits.giveBack(pool, unused, at),
    );
  }
}
