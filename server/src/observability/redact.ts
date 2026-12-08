/**
 * Strips personal data and secrets from anything about to be logged: values
 * under sensitive keys disappear, and emails, bearer tokens, JWTs, long hex or
 * base64 secrets and phone numbers inside strings are masked.
 */
const SENSITIVE_KEY =
  /pass(word)?|secret|token|authorization|cookie|api[-_]?key|session|email|phone|body|content|html|text/i;
const MAX_DEPTH = 5;
const MAX_STRING = 2000;

const patterns: [RegExp, string][] = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
  [/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[jwt]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/(token|key|secret|password)=([^&\s]+)/gi, '$1=[redacted]'],
  [/\b[A-Fa-f0-9]{32,}\b/g, '[hex]'],
  [/\b[A-Za-z0-9_-]{40,}\b/g, '[secret]'],
  [/\+\d{7,15}\b/g, '[phone]'],
];

export function redactText(value: string): string {
  let text =
    value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  for (const [pattern, replacement] of patterns)
    text = text.replace(pattern, replacement);
  return text;
}

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error)
    return {
      type: value.constructor.name,
      message: redactText(value.message),
      ...('code' in value && typeof value.code === 'string'
        ? { code: value.code }
        : {}),
    };
  if (depth >= MAX_DEPTH) return '[nested]';
  if (Array.isArray(value))
    return value.slice(0, 50).map((item) => redact(item, depth + 1));
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value))
      result[key] = SENSITIVE_KEY.test(key)
        ? '[redacted]'
        : redact(item, depth + 1);
    return result;
  }
  return '[unloggable]';
}
