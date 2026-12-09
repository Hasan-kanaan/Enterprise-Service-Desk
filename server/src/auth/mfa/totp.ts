import { createHmac, timingSafeEqual } from 'node:crypto';

/** RFC 4648 base32, the alphabet authenticator apps use for secrets. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Codes from one step before or after now are accepted: clock drift. */
export const TOTP_WINDOW = 1;

export function base32Encode(data: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

/**
 * Decodes base32, upper or lower case, with or without "=" padding and
 * spaces. Throws on any other character, on a length no encoder produces,
 * and on padding in the middle.
 */
export function base32Decode(input: string): Buffer {
  const cleaned = input.replace(/\s+/g, '').toUpperCase();
  const unpadded = cleaned.replace(/=+$/, '');
  if (unpadded.includes('=')) throw new Error('Invalid base32: padding');
  if (cleaned.length !== unpadded.length && cleaned.length % 8 !== 0)
    throw new Error('Invalid base32: padding');
  // 1, 3 and 6 leftover characters cannot come from whole bytes.
  if ([1, 3, 6].includes(unpadded.length % 8))
    throw new Error('Invalid base32: length');
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const character of unpadded) {
    const index = ALPHABET.indexOf(character);
    if (index < 0) throw new Error('Invalid base32: character');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export type TotpAlgorithm = 'sha1' | 'sha256' | 'sha512';

/** RFC 4226 HOTP: the code for one counter value. */
export function hotp(
  secret: Buffer,
  counter: number,
  digits = TOTP_DIGITS,
  algorithm: TotpAlgorithm = 'sha1',
): string {
  if (!Number.isSafeInteger(counter) || counter < 0)
    throw new Error('Invalid counter');
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac(algorithm, secret).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function totpCounter(timeMs: number, step = TOTP_STEP_SECONDS) {
  return Math.floor(timeMs / 1000 / step);
}

/** RFC 6238 TOTP: the code for one moment. */
export function totp(
  secret: Buffer,
  timeMs: number,
  digits = TOTP_DIGITS,
  algorithm: TotpAlgorithm = 'sha1',
) {
  return hotp(secret, totpCounter(timeMs), digits, algorithm);
}

/**
 * The time step a code belongs to, or null. Every step in the window is
 * compared in constant time, and a step at or before lastCounter is never
 * accepted, so a code works once.
 */
export function verifyTotp(
  secret: Buffer,
  code: string,
  timeMs: number,
  lastCounter: number | null,
  window = TOTP_WINDOW,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const given = Buffer.from(code);
  const now = totpCounter(timeMs);
  let matched: number | null = null;
  for (let counter = now - window; counter <= now + window; counter++) {
    if (counter < 0) continue;
    const expected = Buffer.from(hotp(secret, counter));
    if (timingSafeEqual(expected, given) && matched === null) matched = counter;
  }
  if (matched === null) return null;
  if (lastCounter !== null && matched <= lastCounter) return null;
  return matched;
}

/** Whether a valid code was refused only because it was used already. */
export function reusedTotp(
  secret: Buffer,
  code: string,
  timeMs: number,
  lastCounter: number | null,
  window = TOTP_WINDOW,
) {
  return (
    lastCounter !== null &&
    verifyTotp(secret, code, timeMs, null, window) !== null &&
    verifyTotp(secret, code, timeMs, lastCounter, window) === null
  );
}

export const MFA_ISSUER = 'Kino Service Desk';

/** The otpauth:// link authenticator apps read from the QR code. */
export function otpauthUri(secret: Buffer, account: string) {
  const label = encodeURIComponent(`${MFA_ISSUER}:${account}`);
  const query = new URLSearchParams({
    secret: base32Encode(secret),
    issuer: MFA_ISSUER,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString().replace(/\+/g, '%20')}`;
}
