export type LimitRule = {
  key: string;
  limit: number;
  windowMs: number;
  weight?: number;
};

export type SlowdownRule = {
  key: string;
  freeAttempts: number;
  firstWaitMs: number;
  longestWaitMs: number;
  forgetAfterMs: number;
};

export type TakeResult = { at: number; waitsMs: number[] };
export type AttemptResult = { waitsMs: number[]; attempts: number[] };

export interface LimitStore {
  take(rules: LimitRule[]): Promise<TakeResult>;
  giveBack(rule: LimitRule, amount: number, at: number): Promise<void>;
  used(rule: LimitRule): Promise<number>;
  attempt(rules: SlowdownRule[]): Promise<AttemptResult>;
  forget(keys: string[], undo: string[]): Promise<void>;
}

export const SLICES = 60;

export function waitAfter(rule: SlowdownRule, attempts: number) {
  if (attempts < rule.freeAttempts) return 0;
  return Math.min(
    rule.longestWaitMs,
    rule.firstWaitMs * 2 ** Math.min(20, attempts - rule.freeAttempts),
  );
}
