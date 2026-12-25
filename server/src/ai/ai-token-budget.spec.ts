import { timedLimiter } from './timed-limiter-for-spec';
import { AI_PROMPT_BYTES } from './ai-contract';
import { GLOBAL_TOKENS_PER_MINUTE } from './ai-rate-limiter';
import {
  AI_MAX_OUTPUT_TOKENS,
  estimateTokens,
  reportedTokens,
  requestGeminiJson,
  requestBody,
} from './gemini.provider';
import {
  chatTokenReservation,
  type ChatContent,
  type ChatRequest,
} from './assistant/assistant-model';
import {
  KNOWLEDGE_SYSTEM_PROMPT,
  knowledgeResponseSchema,
  type KnowledgeAiInput,
} from './ticket-knowledge.contract';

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
  it('counts what Gemini reported instead of the estimate', async () => {
    const limiter = timedLimiter();
    const call = await limiter.consumeKnowledge(1, 0, 50_000);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(50_000);
    await call.settle(9_000, true);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(9_000);
    // Reported usage above the estimate is counted too.
    await (await limiter.consumeKnowledge(2, 0, 1_000)).settle(3_000, true);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(12_000);
  });

  it('releases the whole reservation when a call fails without an answer', async () => {
    const limiter = timedLimiter();
    await (await limiter.consumeKnowledge(1, 0, 20_000)).settle(null, false);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(0);
  });

  it('counts reported usage when an answer came back but was refused', async () => {
    const limiter = timedLimiter();
    await (await limiter.consumeKnowledge(1, 0, 20_000)).settle(4_000, false);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(4_000);
  });

  it('keeps the estimate for a successful call that reported nothing', async () => {
    const limiter = timedLimiter();
    await (await limiter.consumeKnowledge(1, 0, 20_000)).settle(null, true);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(20_000);
  });

  it('settles once, and never touches a later minute', async () => {
    const limiter = timedLimiter();
    const call = await limiter.consumeKnowledge(1, 0, 20_000);
    await call.settle(null, false);
    await call.settle(null, false);
    await limiter.consumeKnowledge(2, 0, 5_000);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(5_000);

    const late = await limiter.consumeKnowledge(3, 10_000, 30_000);
    await limiter.consumeKnowledge(4, 60_000, 1_000);
    await late.settle(null, false);
    expect(await limiter.tokensUsedThisMinute(60_000)).toBe(1_000);
  });

  it('frees the token pool but never gives back request counts', async () => {
    const limiter = timedLimiter();
    for (let i = 0; i < 12; i++)
      await (await limiter.consumeKnowledge(i, 0, 100)).settle(0, false);
    expect(await limiter.tokensUsedThisMinute(0)).toBe(0);
    await expect(limiter.consumeKnowledge(20, 0, 100)).rejects.toThrow(
      'AI generation limit',
    );
  });

  it('lets a big call through once earlier estimates are reconciled', async () => {
    const limiter = timedLimiter();
    await (await limiter.consumeKnowledge(1, 0, 200_000)).settle(10_000, true);
    await expect(
      limiter.consumeKnowledge(2, 0, 200_000),
    ).resolves.toBeDefined();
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

describe('Twelve calls a minute at full size', () => {
  const text = (length: number, seed: number) =>
    `${seed} ${'x'.repeat(length)}`.slice(0, length);
  const knowledge = (
    description: number,
    passage: number,
  ): KnowledgeAiInput => ({
    ticket: {
      title: text(200, 1),
      description: text(description, 2),
      category: text(100, 3),
      priority: 'HIGH',
      tags: Array.from({ length: 30 }, (_, i) => text(40, i)),
      regions: Array.from({ length: 30 }, (_, i) => text(40, i)),
      departments: Array.from({ length: 30 }, (_, i) => text(40, i)),
    },
    passages: Array.from({ length: 8 }, (_, i) => ({
      id: i + 1,
      document: text(200, i),
      section: text(200, i),
      pages: '1-2',
      text: text(passage, i),
    })),
  });
  const reserve = (input: KnowledgeAiInput) =>
    estimateTokens(
      requestBody(input, KNOWLEDGE_SYSTEM_PROMPT, knowledgeResponseSchema),
    );
  const chat: ChatRequest = {
    contents: [
      ...Array.from({ length: 8 }, (_, i): ChatContent => ({
        role: i % 2 ? 'model' : 'user',
        parts: [{ text: text(1000, i) }],
      })),
      {
        role: 'user' as const,
        parts: [
          {
            functionResponse: {
              name: 'list_categories',
              response: { result: text(16000, 9) },
            },
          },
        ],
      },
    ],
    allowTools: true,
  };

  it('fits twelve simultaneous calls, before any reconciliation', async () => {
    const knowledgeCall = reserve(knowledge(2000, 1500));
    const chatCall = chatTokenReservation(chat);
    const limiter = timedLimiter();
    for (let i = 0; i < 6; i++) {
      await limiter.consumeKnowledge(i, 0, knowledgeCall);
      await limiter.consumeAssistant(100 + i, 0, chatCall);
    }
    expect(12 * Math.max(knowledgeCall, chatCall)).toBeLessThanOrEqual(
      GLOBAL_TOKENS_PER_MINUTE,
    );
    await expect(limiter.consumeKnowledge(50, 0, 1)).rejects.toThrow(
      'AI generation limit',
    );
  });

  it('fits twelve calls in a row at their maximum, once each reconciles', async () => {
    const worst = reserve(knowledge(6000, 2500));
    const reported = worst - AI_MAX_OUTPUT_TOKENS + 400;
    const limiter = timedLimiter();
    for (let i = 0; i < 12; i++)
      await (
        await limiter.consumeKnowledge(i, 0, worst)
      ).settle(reported, true);
    expect(await limiter.tokensUsedThisMinute(0)).toBeLessThanOrEqual(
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
