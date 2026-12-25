export const MAX_ID = 2147483647;

const INVISIBLE = /[\u00AD\u061C\u180E\u200B\u200E\u200F\u2060\uFEFF]/gu;
const LOOSE_ZWNJ = /(?<![\p{L}\p{M}])\u200C|\u200C(?![\p{L}\p{M}])/gu;
const LOOSE_ZWJ =
  /(?<![\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}])\u200D|\u200D(?![\p{L}\p{M}\p{Extended_Pictographic}])/gu;
const SPACES = /\p{Zs}+/gu;
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069]/u;
const LINE_OR_CONTROL = /[\p{Cc}\u2028\u2029]/u;
const FREE_TEXT_CONTROL = /(?![\n\t])\p{Cc}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function cleanName(value: string): string {
  return value
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(LOOSE_ZWNJ, '')
    .replace(LOOSE_ZWJ, '')
    .replace(SPACES, ' ')
    .replace(/^ +| +$/g, '');
}

export function nameProblem(cleaned: string, label = 'Name'): string | null {
  if (LINE_OR_CONTROL.test(cleaned))
    return `${label} must be one line without tabs or control characters`;
  if (BIDI_CONTROL.test(cleaned))
    return `${label} can't contain text direction override characters`;
  if (!LETTER_OR_DIGIT.test(cleaned))
    return `${label} needs at least one letter or digit`;
  return null;
}

export function nameKey(value: string): string {
  return cleanName(value).toLowerCase();
}

export function cleanFreeText(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

export function freeTextProblem(
  cleaned: string,
  label = 'Text',
): string | null {
  if (FREE_TEXT_CONTROL.test(cleaned))
    return `${label} can't contain control characters`;
  if (BIDI_CONTROL.test(cleaned))
    return `${label} can't contain text direction override characters`;
  return null;
}

export function decodeUploadName(raw: string): string {
  const codes = [...raw].map((ch) => ch.codePointAt(0) ?? 0);
  if (!codes.some((code) => code >= 0x80) || codes.some((code) => code > 0xff))
    return raw;
  const decoded = Buffer.from(raw, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? raw : decoded.normalize('NFC');
}

export function fileNameProblem(value: string): string | null {
  if (LINE_OR_CONTROL.test(value))
    return "File name can't contain line breaks, tabs or control characters";
  if (BIDI_CONTROL.test(value))
    return "File name can't contain text direction override characters";
  return null;
}

export function secretProblem(value: string, label = 'Value'): string | null {
  return value.includes(String.fromCharCode(0))
    ? `${label} can't contain control characters`
    : null;
}

export function normalizeEmail<T>(value: T): T | string {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}
