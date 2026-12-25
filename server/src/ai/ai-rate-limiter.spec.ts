import { timedLimiter } from './timed-limiter-for-spec';

describe('AI local budgets', () => {
  it('shares token reservations without counting refused calls', async () => {
    const limiter = timedLimiter();
    await limiter.consumeAssistant(1, 0, 120000);
    await limiter.consumeKnowledge(2, 0, 100000);
    await expect(limiter.consumeKnowledge(3, 0, 6000)).rejects.toThrow();
    await expect(limiter.consumeAssistant(3, 0, 5000)).resolves.toBeDefined();
    await expect(limiter.consumeKnowledge(3, 0, 1)).rejects.toThrow();
    await expect(
      limiter.consumeKnowledge(3, 60000, 6000),
    ).resolves.toBeDefined();
  });

  it('shares the twelve calls a minute between both features', async () => {
    const limiter = timedLimiter();
    for (let i = 0; i < 6; i++) {
      await limiter.consumeAssistant(i, 0);
      await limiter.consumeKnowledge(i, 0);
    }
    await expect(limiter.consumeKnowledge(20, 0)).rejects.toThrow();
    await expect(limiter.consumeAssistant(20, 0)).rejects.toThrow();
    await expect(limiter.consumeKnowledge(20, 60000)).resolves.toBeDefined();
  });

  it('shares the 400 calls a day between both features', async () => {
    const limiter = timedLimiter();
    for (let i = 0; i < 400; i++) {
      if (i % 2) await limiter.consumeKnowledge(i, i * 60000);
      else await limiter.consumeAssistant(i, i * 60000);
    }
    await expect(limiter.consumeKnowledge(500, 400 * 60000)).rejects.toThrow();
    await expect(limiter.consumeAssistant(500, 400 * 60000)).rejects.toThrow();
    await expect(
      limiter.consumeKnowledge(500, 86400000),
    ).resolves.toBeDefined();
  });

  it('caps one person at fifteen solution suggestions an hour', async () => {
    const limiter = timedLimiter();
    for (let i = 0; i < 15; i++)
      await limiter.consumeKnowledge(1, Math.floor(i / 10) * 60000);
    await expect(limiter.consumeKnowledge(1, 120000)).rejects.toThrow(
      'AI generation limit',
    );
    await expect(limiter.consumeKnowledge(1, 3600000)).resolves.toBeDefined();
  });

  it('caps one person at forty solution suggestions a day', async () => {
    const limiter = timedLimiter();
    for (let i = 0; i < 40; i++)
      await limiter.consumeKnowledge(1, Math.floor(i / 10) * 3600000);
    await expect(limiter.consumeKnowledge(1, 5 * 3600000)).rejects.toThrow(
      'AI generation limit',
    );
    await expect(limiter.consumeKnowledge(1, 86400000)).resolves.toBeDefined();
  });

  it('does not use the shared budget for calls refused by a personal cap', async () => {
    const limiter = timedLimiter();
    for (let i = 0; i < 15; i++)
      await limiter.consumeKnowledge(1, Math.floor(i / 10) * 60000);
    for (let i = 0; i < 20; i++)
      await expect(limiter.consumeKnowledge(1, 120000)).rejects.toThrow();
    for (let i = 0; i < 12; i++)
      await expect(
        limiter.consumeKnowledge(2 + i, 120000),
      ).resolves.toBeDefined();
    await expect(limiter.consumeKnowledge(20, 120000)).rejects.toThrow();
  });
});
