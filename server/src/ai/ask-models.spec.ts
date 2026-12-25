import { localLimits } from '../limits/local-limits';
import { AI_MODEL, AiProviderError } from './ai-contract';
import { isEasyQuestion, isEasyTicket } from './ai-difficulty';
import {
  checkAiModels,
  clearModelRests,
  DEFAULT_AI_FALLBACK_MODEL as FALLBACK,
  fallbackModel,
  MODEL_REST_MS,
  modelsFor,
  readyModels,
  restModel,
} from './ai-models';
import { AiRateLimiter } from './ai-rate-limiter';
import { askModels } from './ask-models';

const original = { ...process.env };
beforeEach(() => {
  delete process.env.AI_FALLBACK_MODEL;
  delete process.env.AI_EASY_MODEL;
  clearModelRests();
});
afterEach(() => {
  process.env = { ...original };
  clearModelRests();
  jest.restoreAllMocks();
});

function setup() {
  let now = 0;
  const limiter = new AiRateLimiter(localLimits(() => now));
  const asked: string[] = [];
  const run = (
    answers: Record<string, Error | string>,
    { person = 1, easy = false } = {},
  ) =>
    askModels({
      easy,
      reserve: (model, countPerson) =>
        limiter.consumeKnowledge(person, 100, model, countPerson),
      ask: (model, usage) => {
        asked.push(model);
        usage(60);
        const answer = answers[model];
        return answer instanceof Error
          ? Promise.reject(answer)
          : Promise.resolve(answer);
      },
    });
  return {
    limiter,
    asked,
    run,
    at: (time: number) => {
      now = time;
    },
  };
}

describe('Fallback model', () => {
  it.each([
    ['quota', 429],
    ['unavailable', 503],
    ['unavailable', 404],
    ['unavailable', undefined],
    ['timeout', undefined],
  ] as const)('answers after %s (%s)', async (category, status) => {
    const { run, asked, limiter } = setup();
    await expect(
      run({
        [AI_MODEL]: new AiProviderError(category, status),
        [FALLBACK]: 'answer',
      }),
    ).resolves.toEqual({ model: FALLBACK, answer: 'answer' });
    expect(asked).toEqual([AI_MODEL, FALLBACK]);
    expect(await limiter.tokensUsedThisMinute(FALLBACK)).toBe(60);
  });

  it.each([
    ['rejected', undefined],
    ['invalid', undefined],
    ['unavailable', 400],
    ['unavailable', 401],
    ['unavailable', 403],
  ] as const)('is not asked after %s (%s)', async (category, status) => {
    const { run, asked } = setup();
    const problem = new AiProviderError(category, status);
    await expect(run({ [AI_MODEL]: problem })).rejects.toBe(problem);
    expect(asked).toEqual([AI_MODEL]);
  });

  it('tries at most two models and reports the last problem', async () => {
    const { run, asked } = setup();
    const last = new AiProviderError('timeout');
    await expect(
      run({ [AI_MODEL]: new AiProviderError('quota', 429), [FALLBACK]: last }),
    ).rejects.toBe(last);
    expect(asked).toEqual([AI_MODEL, FALLBACK]);
  });

  it('goes straight to the fallback while the main model rests', async () => {
    const { run, asked } = setup();
    await run({
      [AI_MODEL]: new AiProviderError('quota', 429),
      [FALLBACK]: 'a',
    });
    await run({ [AI_MODEL]: 'b', [FALLBACK]: 'b' });
    expect(asked).toEqual([AI_MODEL, FALLBACK, FALLBACK]);
  });

  it('asks the resting main model last when the fallback fails', async () => {
    const { run, asked } = setup();
    await run({
      [AI_MODEL]: new AiProviderError('unavailable', 503),
      [FALLBACK]: 'a',
    });
    await expect(
      run({ [AI_MODEL]: 'b', [FALLBACK]: new AiProviderError('timeout') }),
    ).resolves.toEqual({ model: AI_MODEL, answer: 'b' });
    expect(asked).toEqual([AI_MODEL, FALLBACK, FALLBACK, AI_MODEL]);
  });

  it('rests longer after the daily quota than after the minute quota', () => {
    const models = [AI_MODEL, FALLBACK];
    restModel(AI_MODEL, 'quota', false, 0);
    expect(readyModels(models, MODEL_REST_MS.minuteQuota - 1)).toEqual([
      FALLBACK,
      AI_MODEL,
    ]);
    expect(readyModels(models, MODEL_REST_MS.minuteQuota)).toEqual(models);
    restModel(AI_MODEL, 'quota', true, 0);
    expect(readyModels(models, MODEL_REST_MS.dailyQuota - 1)).toEqual([
      FALLBACK,
      AI_MODEL,
    ]);
    expect(readyModels(models, MODEL_REST_MS.dailyQuota)).toEqual(models);
  });

  it('asks the models again when all of them rest', () => {
    restModel(AI_MODEL, 'timeout', false, 0);
    restModel(FALLBACK, 'timeout', false, 0);
    expect(readyModels([AI_MODEL, FALLBACK], 1)).toEqual([AI_MODEL, FALLBACK]);
  });

  it('has its own shared budget, used once the main one is full', async () => {
    const { run, asked, limiter } = setup();
    const answers = { [AI_MODEL]: 'main', [FALLBACK]: 'second' };
    for (let person = 1; person <= 24; person++) await run(answers, { person });
    expect(asked.filter((model) => model === AI_MODEL)).toHaveLength(12);
    expect(asked.filter((model) => model === FALLBACK)).toHaveLength(12);
    await expect(run(answers, { person: 25 })).rejects.toMatchObject({
      status: 429,
      response: { scope: 'shared-minute' },
    });
    expect(await limiter.tokensUsedThisMinute()).toBe(12 * 60);
  });

  it('does not get around a personal limit', async () => {
    const { run, asked, at } = setup();
    for (let i = 0; i < 15; i++) {
      at(Math.floor(i / 10) * 60_000);
      await run({ [AI_MODEL]: 'a', [FALLBACK]: 'a' });
    }
    at(180_000);
    await expect(
      run({ [AI_MODEL]: 'a', [FALLBACK]: 'a' }),
    ).rejects.toMatchObject({ status: 429 });
    expect(asked).toHaveLength(15);
  });

  it('counts a question once for the person, also when two models were asked', async () => {
    const { run, at } = setup();
    for (let i = 0; i < 15; i++) {
      clearModelRests();
      at(Math.floor(i / 10) * 60_000);
      await expect(
        run({
          [AI_MODEL]: new AiProviderError('unavailable', 503),
          [FALLBACK]: 'a',
        }),
      ).resolves.toMatchObject({ model: FALLBACK });
    }
  });

  it('can be turned off or changed, and refuses other names', () => {
    process.env.AI_FALLBACK_MODEL = 'off';
    expect(modelsFor(false)).toEqual([AI_MODEL]);
    process.env.AI_FALLBACK_MODEL = 'gemini-3.8-flash';
    expect(modelsFor(false)).toEqual([AI_MODEL, 'gemini-3.8-flash']);
    process.env.AI_FALLBACK_MODEL = 'https://example.com';
    expect(() => fallbackModel()).toThrow('AI_FALLBACK_MODEL');
    expect(() => checkAiModels()).toThrow('AI_FALLBACK_MODEL');
  });
});

describe('Easy questions', () => {
  it('stay on the main model unless a lighter one is set', () => {
    expect(modelsFor(true)).toEqual([AI_MODEL, FALLBACK]);
    process.env.AI_EASY_MODEL = FALLBACK;
    expect(modelsFor(true)).toEqual([FALLBACK, AI_MODEL]);
    expect(modelsFor(false)).toEqual([AI_MODEL, FALLBACK]);
  });

  it.each(['invalid', 'rejected', 'quota'] as const)(
    'go to the main model when the lighter one fails with %s',
    async (category) => {
      process.env.AI_EASY_MODEL = FALLBACK;
      const { run, asked } = setup();
      await expect(
        run(
          { [FALLBACK]: new AiProviderError(category), [AI_MODEL]: 'answer' },
          { easy: true },
        ),
      ).resolves.toEqual({ model: AI_MODEL, answer: 'answer' });
      expect(asked).toEqual([FALLBACK, AI_MODEL]);
    },
  );

  it('are short, first in the chat and have no draft', () => {
    const chat = {
      text: 'How do I reset my password?',
      earlierMessages: 0,
      earlierDrafts: 0,
    };
    expect(isEasyQuestion(chat)).toBe(true);
    expect(isEasyQuestion({ ...chat, earlierMessages: 2 })).toBe(false);
    expect(isEasyQuestion({ ...chat, earlierDrafts: 1 })).toBe(false);
    expect(isEasyQuestion({ ...chat, text: 'a'.repeat(161) })).toBe(false);
    expect(isEasyQuestion({ ...chat, text: 'One.\nTwo.' })).toBe(false);
  });

  it('on tickets need a short text and a direct answer in few passages', () => {
    const ticket = { title: 'VPN', description: 'It drops', relevance: [3, 2] };
    expect(isEasyTicket(ticket)).toBe(true);
    expect(isEasyTicket({ ...ticket, relevance: [2, 2] })).toBe(false);
    expect(isEasyTicket({ ...ticket, relevance: [3, 2, 2, 2] })).toBe(false);
    expect(isEasyTicket({ ...ticket, relevance: [null, null] })).toBe(false);
    expect(isEasyTicket({ ...ticket, relevance: [] })).toBe(false);
    expect(isEasyTicket({ ...ticket, description: 'a'.repeat(400) })).toBe(
      false,
    );
  });
});
