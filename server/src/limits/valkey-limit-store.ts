import type { Redis } from 'iovalkey';
import {
  ATTEMPT_SCRIPT,
  FORGET_SCRIPT,
  GIVE_BACK_SCRIPT,
  TAKE_SCRIPT,
  USED_SCRIPT,
} from './limit-scripts';
import {
  SLICES,
  type AttemptResult,
  type LimitRule,
  type LimitStore,
  type SlowdownRule,
  type TakeResult,
} from './limit-store';

type Script = (
  keyCount: number,
  ...keysAndValues: (string | number)[]
) => Promise<unknown>;
type Scripts = Record<
  'limitTake' | 'limitGiveBack' | 'limitUsed' | 'limitAttempt' | 'limitForget',
  Script
>;

export class ValkeyLimitStore implements LimitStore {
  private readonly scripts: Scripts;

  constructor(client: Redis) {
    client.defineCommand('limitTake', { lua: TAKE_SCRIPT });
    client.defineCommand('limitGiveBack', { lua: GIVE_BACK_SCRIPT });
    client.defineCommand('limitUsed', { lua: USED_SCRIPT });
    client.defineCommand('limitAttempt', { lua: ATTEMPT_SCRIPT });
    client.defineCommand('limitForget', { lua: FORGET_SCRIPT });
    this.scripts = client as unknown as Scripts;
  }

  async take(rules: LimitRule[]): Promise<TakeResult> {
    const [at, ...waitsMs] = (await this.scripts.limitTake(
      rules.length,
      ...rules.map(({ key }) => key),
      ...rules.flatMap(({ limit, windowMs, weight }) => [
        limit,
        windowMs,
        weight ?? 1,
      ]),
    )) as number[];
    return { at, waitsMs };
  }

  async giveBack(rule: LimitRule, amount: number, at: number) {
    await this.scripts.limitGiveBack(
      1,
      rule.key,
      Math.floor(at / (rule.windowMs / SLICES)),
      amount,
    );
  }

  async used(rule: LimitRule) {
    return (await this.scripts.limitUsed(1, rule.key, rule.windowMs)) as number;
  }

  async attempt(rules: SlowdownRule[]): Promise<AttemptResult> {
    const [waitsMs, attempts] = (await this.scripts.limitAttempt(
      rules.length,
      ...rules.map(({ key }) => key),
      ...rules.flatMap((rule) => [
        rule.freeAttempts,
        rule.firstWaitMs,
        rule.longestWaitMs,
        rule.forgetAfterMs,
      ]),
    )) as [number[], number[]];
    return { waitsMs, attempts };
  }

  async forget(keys: string[], undo: string[]) {
    if (keys.length + undo.length)
      await this.scripts.limitForget(
        keys.length + undo.length,
        ...keys,
        ...undo,
        keys.length,
      );
  }
}
