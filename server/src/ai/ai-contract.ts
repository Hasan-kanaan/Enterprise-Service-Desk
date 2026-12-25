export const AI_MODEL = 'gemini-3.5-flash-lite';
export const AI_TIMEOUT_MS = 10_000;
export const AI_PROMPT_BYTES = 96_000;
export const AI_RESPONSE_BYTES = 32_000;

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_PATTERN = /\(?\+?\d[\d ().-]{6,}\d\)?/g;

function looksLikePhone(candidate: string) {
  const compact = candidate.trim();
  const digits = compact.replace(/\D/g, '').length;
  return (
    !/^\d{4}-\d{2}-\d{2}$/.test(compact) &&
    !/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(compact) &&
    !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(compact) &&
    !/^v?\d+(?:\.\d+){1,4}$/i.test(compact) &&
    digits >= 7 &&
    digits <= 15
  );
}

export function contactDetails(value: string, limit = 10): string[] {
  const found = [
    ...(value.match(EMAIL_PATTERN) ?? []),
    ...(value.match(PHONE_PATTERN) ?? []).filter(looksLikePhone),
  ].map((item) => item.trim());
  return [...new Set(found)].slice(0, limit);
}

function redactPersonalAndSecrets(value: string): string {
  return value
    .replace(EMAIL_PATTERN, '[email]')
    .replace(
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
      '[token]',
    )
    .replace(
      /\b(?:AIza[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{16,}|AKIA[A-Z0-9]{16})\b/g,
      '[secret]',
    )
    .replace(
      /\b(?:bearer\s+\S+|(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret)\s*[:=]\s*["']?[^\s"',;]+)/gi,
      '[secret]',
    );
}

const redactLongTokens = (value: string) =>
  value.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[token]');

export function redact(value: string, limit: number): string {
  return redactLongTokens(redactPersonalAndSecrets(value))
    .replace(PHONE_PATTERN, (candidate) =>
      looksLikePhone(candidate) ? '[phone]' : candidate,
    )
    .slice(0, limit);
}

export function redactPublishedTitle(value: string, limit: number): string {
  return redactPersonalAndSecrets(value).slice(0, limit);
}

export class AiProviderError extends Error {
  constructor(
    readonly category:
      'unavailable' | 'timeout' | 'quota' | 'invalid' | 'rejected',
    readonly httpStatus?: number,
    readonly daily = false,
  ) {
    super(
      'AI suggestions are temporarily unavailable. Please try again later.',
    );
  }
}
