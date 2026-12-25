import { AI_MODEL, AiProviderError } from './ai-contract';

export const DEFAULT_AI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
export const MODEL_REST_MS = {
  dailyQuota: 60 * 60_000,
  minuteQuota: 60_000,
  noAnswer: 30_000,
} as const;

const MODEL_NAME = /^gemini-[a-z0-9.-]{1,60}$/;
const KEY_OR_REQUEST_PROBLEM = [400, 401, 403];

function optionalModel(
  name: 'AI_FALLBACK_MODEL' | 'AI_EASY_MODEL',
  byDefault: string | null,
  env: NodeJS.ProcessEnv,
) {
  const value = env[name]?.trim();
  if (!value) return byDefault;
  if (value === 'off') return null;
  if (!MODEL_NAME.test(value))
    throw new Error(`${name} must be a Gemini model name or off`);
  return value;
}

export const fallbackModel = (env: NodeJS.ProcessEnv = process.env) =>
  optionalModel('AI_FALLBACK_MODEL', DEFAULT_AI_FALLBACK_MODEL, env);

export const easyModel = (env: NodeJS.ProcessEnv = process.env) =>
  optionalModel('AI_EASY_MODEL', null, env);

export function checkAiModels(env: NodeJS.ProcessEnv = process.env) {
  fallbackModel(env);
  easyModel(env);
}

const restingUntil = new Map<string, number>();

export function clearModelRests() {
  restingUntil.clear();
}

export function restModel(
  model: string,
  problem: 'quota' | 'unavailable' | 'timeout',
  daily = false,
  now = Date.now(),
) {
  const rest =
    problem !== 'quota'
      ? MODEL_REST_MS.noAnswer
      : daily
        ? MODEL_REST_MS.dailyQuota
        : MODEL_REST_MS.minuteQuota;
  restingUntil.set(model, Math.max(restingUntil.get(model) ?? 0, now + rest));
}

export function readyModels(
  models: readonly (string | null)[],
  now = Date.now(),
): string[] {
  const known = [
    ...new Set(models.filter((model): model is string => model !== null)),
  ];
  const rests = (model: string) => (restingUntil.get(model) ?? 0) > now;
  return [
    ...known.filter((model) => !rests(model)),
    ...known.filter(rests),
  ].slice(0, 2);
}

export const modelsFor = (easy: boolean) => {
  const light = easy ? easyModel() : null;
  return readyModels(
    light ? [light, AI_MODEL, fallbackModel()] : [AI_MODEL, fallbackModel()],
  );
};

export const canTryAnotherModel = (error: AiProviderError) =>
  (error.category === 'quota' ||
    error.category === 'timeout' ||
    error.category === 'unavailable') &&
  !KEY_OR_REQUEST_PROBLEM.includes(error.httpStatus ?? 0);
