import { AI_PROMPT_BYTES, type AiInput } from './ai-contract';
import { AiRateLimiter, GLOBAL_TOKENS_PER_MINUTE } from './ai-rate-limiter';
import {
  AI_MAX_OUTPUT_TOKENS,
  draftTokenReservation,
  estimateTokens,
  reportedTokens,
  requestGeminiJson,
  routingTokenReservation,
} from './gemini.provider';
import type { DraftAiInput } from './ticket-assistance.contract';

describe('AI token estimate', () => {
  it('is about four characters per token plus the most the answer can use', () => {
    expect(estimateTokens('')).toBe(AI_MAX_OUTPUT_TOKENS);
    expect(estimateTokens('a'.repeat(400))).toBe(100 + 2048);
    expect(estimateTokens('a'.repeat(401))).toBe(101 + 2048);
    // Characters, not bytes: non-Latin text isn't counted three times over.
    expect(estimateTokens('ع'.repeat(400))).toBe(100 + 2048);
  });

  it('reads the total Gemini reports, or adds up its parts', () => {
    expect(reportedTokens({ totalTokenCount: 812 })).toBe(812);
    expect(
      reportedTokens({
        promptTokenCount: 700,
        candidatesTokenCount: 100,
        thoughtsTokenCount: 12,
      }),
    ).toBe(812);
    expect(
      reportedTokens({ promptTokenCount: 700, candidatesTokenCount: 100 }),
    ).toBe(800);
    expect(reportedTokens(undefined)).toBeNull();
    expect(reportedTokens({ promptTokenCount: 700 })).toBeNull();
    expect(reportedTokens({ totalTokenCount: -1 })).toBeNull();
    expect(reportedTokens({ totalTokenCount: '812' })).toBeNull();
  });
});

describe('AI token reconciliation', () => {
  it('counts what Gemini reported instead of the estimate', () => {
    const limiter = new AiRateLimiter();
    const call = limiter.consume(1, 0, 50_000);
    expect(limiter.tokensUsedThisMinute(0)).toBe(50_000);
    call.settle(9_000, true);
    expect(limiter.tokensUsedThisMinute(0)).toBe(9_000);
    // Reported usage above the estimate is counted too.
    limiter.consume(2, 0, 1_000).settle(3_000, true);
    expect(limiter.tokensUsedThisMinute(0)).toBe(12_000);
  });

  it('releases the whole reservation when a call fails without an answer', () => {
    const limiter = new AiRateLimiter();
    limiter.consume(1, 0, 20_000).settle(null, false);
    expect(limiter.tokensUsedThisMinute(0)).toBe(0);
  });

  it('counts reported usage when an answer came back but was refused', () => {
    const limiter = new AiRateLimiter();
    limiter.consume(1, 0, 20_000).settle(4_000, false);
    expect(limiter.tokensUsedThisMinute(0)).toBe(4_000);
  });

  it('keeps the estimate for a successful call that reported nothing', () => {
    const limiter = new AiRateLimiter();
    limiter.consume(1, 0, 20_000).settle(null, true);
    expect(limiter.tokensUsedThisMinute(0)).toBe(20_000);
  });

  it('settles once, and never touches a later minute', () => {
    const limiter = new AiRateLimiter();
    const call = limiter.consume(1, 0, 20_000);
    call.settle(null, false);
    call.settle(null, false);
    limiter.consume(2, 0, 5_000);
    expect(limiter.tokensUsedThisMinute(0)).toBe(5_000);

    const late = limiter.consume(3, 10_000, 30_000);
    limiter.consume(4, 60_000, 1_000); // the minute rolls over
    late.settle(null, false);
    expect(limiter.tokensUsedThisMinute(60_000)).toBe(1_000);
  });

  it('frees the token pool but never gives back request counts', () => {
    const limiter = new AiRateLimiter();
    for (let i = 0; i < 12; i++) limiter.consume(i, 0, 100).settle(0, false);
    expect(limiter.tokensUsedThisMinute(0)).toBe(0);
    expect(() => limiter.consume(20, 0, 100)).toThrow('AI generation limit');
  });

  it('lets a big call through once earlier estimates are reconciled', () => {
    const limiter = new AiRateLimiter();
    limiter.consume(1, 0, 200_000).settle(10_000, true);
    expect(() => limiter.consume(2, 0, 200_000)).not.toThrow();
  });
});

describe('Gemini usage reports', () => {
  const realFetch = global.fetch;
  const realKey = process.env.GEMINI_API_KEY;
  const respond = (status: number, body: object) =>
    jest.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-key';
  });
  afterEach(() => {
    global.fetch = realFetch;
    if (realKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = realKey;
  });

  it('reports usage with the answer', async () => {
    global.fetch = respond(200, {
      candidates: [
        { finishReason: 'STOP', content: { parts: [{ text: '{"ok":true}' }] } },
      ],
      usageMetadata: { totalTokenCount: 1234 },
    });
    const usage = jest.fn();
    await expect(requestGeminiJson({}, 'p', {}, usage)).resolves.toEqual({
      ok: true,
    });
    expect(usage).toHaveBeenCalledWith(1234);
  });

  it('reports usage even when the answer is refused', async () => {
    global.fetch = respond(200, {
      candidates: [{ finishReason: 'SAFETY' }],
      usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 0 },
    });
    const usage = jest.fn();
    await expect(requestGeminiJson({}, 'p', {}, usage)).rejects.toMatchObject({
      category: 'rejected',
    });
    expect(usage).toHaveBeenCalledWith(900);
  });

  it('reports nothing when Gemini returns an error', async () => {
    global.fetch = respond(503, { error: {} });
    const usage = jest.fn();
    await expect(requestGeminiJson({}, 'p', {}, usage)).rejects.toMatchObject({
      category: 'unavailable',
    });
    expect(usage).not.toHaveBeenCalled();
  });
});

describe('Twelve calls a minute with full-size candidate lists', () => {
  const text = (length: number, seed: number) =>
    `${seed} ${'x'.repeat(length)}`.slice(0, length);
  type Sizes = {
    name: number;
    specialty: number;
    specialties: number;
    description: number;
  };
  /** Routing input with every list at its cap: 30 categories and tags, 20 teams and agents. */
  const routing = (size: Sizes): AiInput => ({
    ticket: {
      title: text(200, 1),
      description: text(size.description, 2),
      category: text(Math.min(size.name, 100), 3),
      priority: 'HIGH',
      tags: Array.from({ length: 5 }, (_, i) =>
        text(Math.min(size.name, 100), i),
      ),
    },
    candidates: {
      categories: Array.from({ length: 30 }, (_, i) => ({
        id: 1000 + i,
        name: text(size.name, i),
      })),
      tags: Array.from({ length: 30 }, (_, i) => ({
        id: 2000 + i,
        name: text(size.name, i),
      })),
      teams: Array.from({ length: 20 }, (_, i) => ({
        id: 3000 + i,
        name: text(size.name, i),
        specialties: Array.from({ length: size.specialties }, (_, j) =>
          text(size.specialty, j),
        ),
      })),
      agents: Array.from({ length: 20 }, (_, i) => ({
        id: 4000 + i,
        name: text(size.name, i),
        teamIds: [3000, 3001],
        specialties: Array.from({ length: size.specialties }, (_, j) =>
          text(size.specialty, j),
        ),
      })),
    },
  });
  /** Requester draft with 150 categories (with hints), tags, regions and departments. */
  const draft: DraftAiInput = {
    draft: { title: text(200, 1), description: text(3000, 2) },
    candidates: {
      categories: Array.from({ length: 150 }, (_, i) => ({
        id: 1000 + i,
        name: text(40, i),
        hint: text(120, i),
      })),
      tags: Array.from({ length: 150 }, (_, i) => ({
        id: 2000 + i,
        name: text(30, i),
      })),
      regions: Array.from({ length: 150 }, (_, i) => ({
        id: 3000 + i,
        name: text(30, i),
      })),
      departments: Array.from({ length: 150 }, (_, i) => ({
        id: 4000 + i,
        name: text(30, i),
      })),
    },
  };

  it('fits twelve simultaneous calls with full lists of realistic names, before any reconciliation', () => {
    const routingCall = routingTokenReservation(
      routing({ name: 40, specialty: 30, specialties: 5, description: 2000 }),
    );
    const draftCall = draftTokenReservation(draft);
    console.log(
      `estimate per call: routing ${routingCall}, draft ${draftCall}`,
    );
    const limiter = new AiRateLimiter();
    for (let i = 0; i < 6; i++) {
      limiter.consume(i, 0, routingCall);
      limiter.consumeRequester(100 + i, 0, draftCall);
    }
    expect(12 * Math.max(routingCall, draftCall)).toBeLessThanOrEqual(
      GLOBAL_TOKENS_PER_MINUTE,
    );
    // The thirteenth is refused by the request count, not by tokens.
    expect(() => limiter.consume(50, 0, 1)).toThrow('AI generation limit');
  });

  it('fits twelve calls in a row with every field at its maximum, once each reconciles', () => {
    const worst = routingTokenReservation(
      routing({
        name: 150,
        specialty: 100,
        specialties: 10,
        description: 6000,
      }),
    );
    console.log(`estimate per call, every field at its maximum: ${worst}`);
    // The answer is a small JSON object; 400 tokens is a generous allowance.
    const reported = worst - AI_MAX_OUTPUT_TOKENS + 400;
    const limiter = new AiRateLimiter();
    for (let i = 0; i < 12; i++)
      limiter.consume(i, 0, worst).settle(reported, true);
    expect(limiter.tokensUsedThisMinute(0)).toBeLessThanOrEqual(
      GLOBAL_TOKENS_PER_MINUTE,
    );
  });

  it('documents the ceiling: a request at the prompt cap is about 26k tokens', () => {
    const atCap = estimateTokens('x'.repeat(AI_PROMPT_BYTES));
    expect(atCap).toBe(24_000 + AI_MAX_OUTPUT_TOKENS);
    // Eight of those at once fill the pool; such calls are bound by tokens,
    // as they would be by Gemini's own quota.
    expect(Math.floor(GLOBAL_TOKENS_PER_MINUTE / atCap)).toBe(8);
  });
});
