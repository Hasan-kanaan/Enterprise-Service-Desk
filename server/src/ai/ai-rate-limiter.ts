import { HttpException, Injectable } from '@nestjs/common';

const FEATURE_LIMITS = {
  manager: { hour: 10, day: 25 },
  requester: { hour: 5, day: 10 },
  knowledge: { hour: 15, day: 40 },
} as const;

/** Gemini's per-minute token pool this server keeps itself within. */
export const GLOBAL_TOKENS_PER_MINUTE = 225000;

type Entry = { count: number; expires: number };

/**
 * Tokens held for one call. Settle it once the call is over: the pool then
 * counts what Gemini reported using instead of the estimate. Request counts
 * (per person, per minute, per day) are never given back.
 */
export class TokenReservation {
  private settled = false;
  constructor(
    readonly tokens: number,
    private readonly pool: Entry | null,
    private readonly current: () => Entry | undefined,
  ) {}

  /**
   * `usedTokens` is Gemini's reported total, or null when unknown. A call
   * that failed without a report releases everything (Gemini returned no
   * answer, so it spent nothing we can see); a successful call without a
   * report keeps the estimate.
   */
  settle(usedTokens: number | null, succeeded: boolean) {
    if (this.settled) return;
    this.settled = true;
    const used =
      usedTokens !== null && Number.isFinite(usedTokens) && usedTokens >= 0
        ? usedTokens
        : succeeded
          ? this.tokens
          : 0;
    // Only the window the tokens were taken from; a new minute starts at zero.
    if (this.pool && this.current() === this.pool)
      this.pool.count = Math.max(0, this.pool.count - this.tokens + used);
  }
}

@Injectable()
export class AiRateLimiter {
  private entries = new Map<string, Entry>();

  /** Tokens held or reported in the current minute's shared pool. */
  tokensUsedThisMinute(now = Date.now()) {
    const pool = this.entries.get('tokens:global');
    return pool && pool.expires > now ? pool.count : 0;
  }
  consume(managerId: number, now = Date.now(), tokens = 2048) {
    return this.consumeFeature(managerId, 'manager', now, tokens);
  }

  consumeRequester(requesterId: number, now = Date.now(), tokens = 2048) {
    return this.consumeFeature(requesterId, 'requester', now, tokens);
  }

  consumeKnowledge(userId: number, now = Date.now(), tokens = 2048) {
    return this.consumeFeature(userId, 'knowledge', now, tokens);
  }

  private consumeFeature(
    userId: number,
    feature: keyof typeof FEATURE_LIMITS,
    now: number,
    tokens: number,
  ) {
    for (const [key, entry] of this.entries)
      if (entry.expires <= now) this.entries.delete(key);
    const policies: [string, number, number, number][] = [
      [`${feature}:hour:${userId}`, FEATURE_LIMITS[feature].hour, 3600000, 1],
      [`${feature}:day:${userId}`, FEATURE_LIMITS[feature].day, 86400000, 1],
      ['minute:global', 12, 60000, 1],
      ['day:global', 400, 86400000, 1],
      ['tokens:global', GLOBAL_TOKENS_PER_MINUTE, 60000, tokens],
    ];
    const retry = Math.max(
      0,
      ...policies.map(([key, limit, duration, weight]) => {
        const entry = this.entries.get(key);
        return (entry?.count ?? 0) + weight > limit
          ? Math.ceil(((entry?.expires ?? now + duration) - now) / 1000)
          : 0;
      }),
    );
    if (
      retry ||
      this.entries.size +
        policies.filter(([key]) => !this.entries.has(key)).length >
        10002
    )
      throw new HttpException(
        {
          message: 'AI generation limit reached. Please try again later.',
          retryAfter: retry || 60,
        },
        429,
      );
    for (const [key, , duration, weight] of policies) {
      const entry = this.entries.get(key) ?? {
        count: 0,
        expires: now + duration,
      };
      entry.count += weight;
      this.entries.set(key, entry);
    }
    return new TokenReservation(
      tokens,
      this.entries.get('tokens:global') ?? null,
      () => this.entries.get('tokens:global'),
    );
  }
}
