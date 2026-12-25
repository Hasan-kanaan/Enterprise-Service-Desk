import { localLimits } from '../limits/local-limits';
import { AiRateLimiter } from './ai-rate-limiter';

export function timedLimiter() {
  let now = 0;
  const limiter = new AiRateLimiter(localLimits(() => now));
  const at = (time: number) => {
    now = time;
    return limiter;
  };
  return {
    consumeKnowledge: (id: number, time: number, tokens?: number) =>
      at(time).consumeKnowledge(id, tokens),
    consumeAssistant: (id: number, time: number, tokens?: number) =>
      at(time).consumeAssistant(id, tokens),
    tokensUsedThisMinute: (time: number) => at(time).tokensUsedThisMinute(),
  };
}
