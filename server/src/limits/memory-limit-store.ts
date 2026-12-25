import {
  SLICES,
  waitAfter,
  type AttemptResult,
  type LimitRule,
  type LimitStore,
  type SlowdownRule,
  type TakeResult,
} from './limit-store';

type Window = { slices: Map<number, number>; expiresAt: number };
type Slowdown = { attempts: number; blockedUntil: number; expiresAt: number };

export class MemoryLimitStore implements LimitStore {
  private readonly windows = new Map<string, Window>();
  private readonly slowdowns = new Map<string, Slowdown>();

  constructor(
    private readonly maxKeys = 50_000,
    private readonly now: () => number = Date.now,
  ) {}

  take(rules: LimitRule[]): Promise<TakeResult> {
    const at = this.now();
    const waitsMs = rules.map((rule) => this.waitFor(rule, at));
    if (waitsMs.every((wait) => wait === 0))
      for (const rule of rules) this.add(rule, rule.weight ?? 1, at);
    return Promise.resolve({ at, waitsMs });
  }

  giveBack(rule: LimitRule, amount: number, at: number) {
    const slices = this.windows.get(rule.key)?.slices;
    const slice = Math.floor(at / (rule.windowMs / SLICES));
    const count = slices?.get(slice);
    if (slices && count !== undefined)
      slices.set(slice, Math.max(0, count - amount));
    return Promise.resolve();
  }

  used(rule: LimitRule) {
    return Promise.resolve(this.live(rule, this.now()).total);
  }

  attempt(rules: SlowdownRule[]): Promise<AttemptResult> {
    const at = this.now();
    const states = rules.map(({ key }) => {
      const state = this.slowdowns.get(key);
      return state && state.expiresAt > at
        ? state
        : { attempts: 0, blockedUntil: 0, expiresAt: 0 };
    });
    const waitsMs = states.map(({ blockedUntil }) =>
      Math.max(0, blockedUntil - at),
    );
    if (waitsMs.every((wait) => wait === 0))
      rules.forEach((rule, index) => {
        const state = states[index];
        state.attempts++;
        const wait = waitAfter(rule, state.attempts);
        state.blockedUntil = wait ? at + wait : 0;
        state.expiresAt = at + Math.max(rule.forgetAfterMs, wait);
        this.keep(this.slowdowns, rule.key, state);
      });
    return Promise.resolve({
      waitsMs,
      attempts: states.map(({ attempts }) => attempts),
    });
  }

  forget(keys: string[], undo: string[]) {
    for (const key of keys) this.slowdowns.delete(key);
    for (const key of undo) {
      const state = this.slowdowns.get(key);
      if (!state) continue;
      state.attempts--;
      state.blockedUntil = 0;
      if (state.attempts <= 0) this.slowdowns.delete(key);
    }
    return Promise.resolve();
  }

  private live(rule: LimitRule, at: number) {
    const slices = this.windows.get(rule.key)?.slices;
    const oldest = Math.floor(at / (rule.windowMs / SLICES)) - SLICES;
    const counts: [number, number][] = [];
    let total = 0;
    for (const [slice, count] of slices ?? []) {
      if (slice <= oldest) slices!.delete(slice);
      else {
        counts.push([slice, count]);
        total += count;
      }
    }
    return { counts: counts.sort(([a], [b]) => a - b), total };
  }

  private waitFor(rule: LimitRule, at: number) {
    const { counts, total } = this.live(rule, at);
    const excess = total + Math.max(1, rule.weight ?? 1) - rule.limit;
    if (excess <= 0) return 0;
    const size = rule.windowMs / SLICES;
    let freed = 0;
    for (const [slice, count] of counts) {
      freed += count;
      if (freed >= excess)
        return Math.max(1, Math.ceil((slice + SLICES) * size - at));
    }
    return rule.windowMs;
  }

  private add(rule: LimitRule, amount: number, at: number) {
    if (amount <= 0) return;
    const size = rule.windowMs / SLICES;
    const slice = Math.floor(at / size);
    const window = this.windows.get(rule.key) ?? {
      slices: new Map<number, number>(),
      expiresAt: 0,
    };
    window.slices.set(slice, (window.slices.get(slice) ?? 0) + amount);
    window.expiresAt = at + rule.windowMs + size;
    this.keep(this.windows, rule.key, window);
  }

  private keep<T extends { expiresAt: number }>(
    entries: Map<string, T>,
    key: string,
    value: T,
  ) {
    entries.delete(key);
    entries.set(key, value);
    if (entries.size <= this.maxKeys) return;
    const at = this.now();
    for (const [oldest, { expiresAt }] of entries) {
      if (expiresAt > at && entries.size <= this.maxKeys) break;
      entries.delete(oldest);
    }
  }
}
