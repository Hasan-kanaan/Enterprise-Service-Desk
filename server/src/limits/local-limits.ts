import type { LimitsService } from './limits.service';
import { MemoryLimitStore } from './memory-limit-store';

export function localLimits(now: () => number = Date.now) {
  const store = new MemoryLimitStore(50_000, now);
  return Object.assign(store, {
    key: (kind: string, ...identifiers: (string | number)[]) =>
      `${kind}:${identifiers.join(':')}`,
  }) as unknown as LimitsService;
}
