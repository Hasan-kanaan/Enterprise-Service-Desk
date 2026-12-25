import { HttpException, Logger } from '@nestjs/common';
import { AI_MODEL, AiProviderError } from './ai-contract';
import type { TokenReservation } from './ai-rate-limiter';
import { canTryAnotherModel, modelsFor, restModel } from './ai-models';
import type { UsageReport } from './gemini.provider';

const logger = new Logger('AiModels');

function sharedLimit(error: unknown) {
  if (!(error instanceof HttpException) || error.getStatus() !== 429)
    return null;
  const { scope, retryAfter = 0 } = error.getResponse() as {
    scope?: string;
    retryAfter?: number;
  };
  return scope ? { error, retryAfter } : null;
}

export async function askModels<T>({
  easy = false,
  reserve,
  ask,
}: {
  easy?: boolean;
  reserve: (model: string, countPerson: boolean) => Promise<TokenReservation>;
  ask: (model: string, usage: UsageReport) => Promise<T>;
}): Promise<{ model: string; answer: T }> {
  const models = modelsFor(easy);
  let counted = false;
  let failure: AiProviderError | undefined;
  let limited: { error: HttpException; retryAfter: number } | undefined;
  for (const [index, model] of models.entries()) {
    let reservation: TokenReservation;
    try {
      reservation = await reserve(model, !counted);
    } catch (error) {
      const limit = sharedLimit(error);
      if (!limit) throw error;
      if (!limited || limit.retryAfter < limited.retryAfter) limited = limit;
      continue;
    }
    counted = true;
    let used: number | null = null;
    try {
      const answer = await ask(model, (tokens) => {
        used = tokens;
      });
      await reservation.settle(used, true);
      logger.log(`${model} answered`);
      return { model, answer };
    } catch (error) {
      await reservation.settle(used, false);
      if (!(error instanceof AiProviderError)) throw error;
      failure = error;
      const otherModelMayAnswer = canTryAnotherModel(error);
      if (otherModelMayAnswer)
        restModel(
          model,
          error.category as 'quota' | 'unavailable' | 'timeout',
          error.daily,
        );
      const next = models[index + 1];
      if (!next || (!otherModelMayAnswer && model === AI_MODEL)) throw error;
      logger.warn(
        `${model} did not answer: category=${error.category} httpStatus=${error.httpStatus ?? 'none'}${error.daily ? ' daily quota' : ''}; trying ${next}`,
      );
    }
  }
  throw failure ?? limited?.error ?? new AiProviderError('unavailable');
}
