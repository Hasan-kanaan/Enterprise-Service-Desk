import { randomUUID } from 'node:crypto';
import { Redis } from 'iovalkey';
import type { LimitStore, SlowdownRule } from './limit-store';
import { MemoryLimitStore } from './memory-limit-store';
import { ValkeyLimitStore } from './valkey-limit-store';

const url = process.env.TEST_VALKEY_URL;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const stores: [string, () => { store: LimitStore; close: () => void }][] = [
  ['memory', () => ({ store: new MemoryLimitStore(), close: () => undefined })],
];
if (url)
  stores.push([
    'Valkey',
    () => {
      const client = new Redis(url, { keyPrefix: `test:${randomUUID()}:` });
      return {
        store: new ValkeyLimitStore(client),
        close: () => client.disconnect(),
      };
    },
  ]);

describe.each(stores)('limits counted in %s', (_name, open) => {
  let store: LimitStore;
  let close: () => void;
  beforeEach(() => {
    ({ store, close } = open());
  });
  afterEach(() => close());

  it('allows exactly the limit when every request arrives at once', async () => {
    const rule = { key: 'parallel', limit: 20, windowMs: 60_000 };
    const answers = await Promise.all(
      Array.from({ length: 100 }, () => store.take([rule])),
    );
    expect(answers.filter(({ waitsMs }) => waitsMs[0] === 0)).toHaveLength(20);
    for (const { waitsMs } of answers)
      expect(waitsMs[0]).toBeLessThanOrEqual(60_000);
  });

  it('frees each request one window after it was made, so the limit never doubles', async () => {
    const rule = { key: 'sliding', limit: 4, windowMs: 1200 };
    const take = async () => (await store.take([rule])).waitsMs[0] === 0;
    expect([await take(), await take()]).toEqual([true, true]);
    await pause(700);
    expect([await take(), await take(), await take()]).toEqual([
      true,
      true,
      false,
    ]);
    await pause(620);
    expect([await take(), await take(), await take()]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('counts nothing when one of several limits refuses', async () => {
    const open = { key: 'open', limit: 5, windowMs: 60_000 };
    const full = { key: 'full', limit: 1, windowMs: 60_000 };
    await store.take([full]);
    const refused = await store.take([open, full]);
    expect(refused.waitsMs[0]).toBe(0);
    expect(refused.waitsMs[1]).toBeGreaterThan(0);
    expect(await store.used(open)).toBe(0);
  });

  it('counts by weight, gives part of it back, and only looks when the weight is 0', async () => {
    const rule = { key: 'tokens', limit: 100, windowMs: 60_000 };
    const { at } = await store.take([{ ...rule, weight: 80 }]);
    expect((await store.take([{ ...rule, weight: 30 }])).waitsMs[0]).not.toBe(
      0,
    );
    await store.giveBack(rule, 50, at);
    expect(await store.used(rule)).toBe(30);
    expect((await store.take([{ ...rule, weight: 0 }])).waitsMs).toEqual([0]);
    expect(await store.used(rule)).toBe(30);
  });

  const slowdown = (key: string): SlowdownRule => ({
    key,
    freeAttempts: 3,
    firstWaitMs: 300,
    longestWaitMs: 1000,
    forgetAfterMs: 60_000,
  });

  it('waits longer after each failure, and never longer than the maximum', async () => {
    const rule = slowdown('growing');
    const waits: number[] = [];
    const spent: number[] = [];
    for (let i = 0; i < 6; i++) {
      const began = performance.now();
      expect((await store.attempt([rule])).waitsMs).toEqual([0]);
      const [wait] = (await store.attempt([{ ...rule }])).waitsMs;
      if (i < 1) {
        expect(wait).toBe(0);
        continue;
      }
      waits.push(wait);
      spent.push(performance.now() - began);
      await pause(wait + 20);
    }
    for (const [i, full] of [300, 600, 1000, 1000, 1000].entries()) {
      expect(waits[i]).toBeGreaterThan(full - spent[i] - 10);
      expect(waits[i]).toBeLessThanOrEqual(full);
    }
  });

  it('lets no more attempts through at once than one after another', async () => {
    const rule = slowdown('at-once');
    const answers = await Promise.all(
      Array.from({ length: 50 }, () => store.attempt([rule])),
    );
    expect(answers.filter(({ waitsMs }) => waitsMs[0] === 0)).toHaveLength(3);
  });

  it('forgets failures after a success and undoes an attempt that was not one', async () => {
    const own = slowdown('own');
    const shared = slowdown('shared');
    for (let i = 0; i < 3; i++) await store.attempt([own, shared]);
    expect((await store.attempt([own])).waitsMs[0]).toBeGreaterThan(0);
    await store.forget([own.key], [shared.key]);
    const next = await store.attempt([own, shared]);
    expect(next.waitsMs).toEqual([0, 0]);
    expect(next.attempts).toEqual([1, 3]);
  });
});

describe('limits counted in memory', () => {
  it('drops the oldest visitors instead of refusing new ones when it is full', async () => {
    let now = 0;
    const store = new MemoryLimitStore(3, () => now);
    const rule = (key: string) => ({ key, limit: 1, windowMs: 60_000 });
    for (const key of ['a', 'b', 'c', 'd', 'e']) {
      now++;
      expect((await store.take([rule(key)])).waitsMs).toEqual([0]);
    }
    expect((await store.take([rule('e')])).waitsMs[0]).toBeGreaterThan(0);
    expect((await store.take([rule('a')])).waitsMs).toEqual([0]);
    now = 200_000;
    await store.take([rule('f')]);
    expect(await store.used(rule('e'))).toBe(0);
  });
});
