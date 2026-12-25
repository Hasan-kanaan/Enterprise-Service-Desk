import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
} from 'node:crypto';

export type MfaKey = { key: Buffer; id: string };

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;

/**
 * The key that encrypts authenticator secrets. Required everywhere: without
 * it admins could never sign in, so the server refuses to start instead.
 */
export function mfaKey(env: NodeJS.ProcessEnv = process.env): MfaKey {
  const encoded = env.MFA_ENCRYPTION_KEY?.trim();
  if (!encoded)
    throw new Error(
      'MFA_ENCRYPTION_KEY is required: 32 random bytes, base64 (openssl rand -base64 32)',
    );
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded)
    throw new Error('MFA_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  const id = env.MFA_ENCRYPTION_KEY_ID?.trim() || 'mfa-1';
  if (!KEY_ID.test(id))
    throw new Error(
      'MFA_ENCRYPTION_KEY_ID may use letters, digits, ".", "_" and "-" (at most 32)',
    );
  return { key, id };
}

/** iv (12) | ciphertext | tag (16); the user ID is authenticated with it. */
export function encryptSecret(key: MfaKey, userId: number, secret: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key.key, iv);
  cipher.setAAD(Buffer.from(`mfa:${key.id}:${userId}`));
  const body = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

export function decryptSecret(
  key: MfaKey,
  keyId: string,
  userId: number,
  stored: Uint8Array,
) {
  if (keyId !== key.id)
    throw new Error(
      `This authenticator was saved with key "${keyId}", but MFA_ENCRYPTION_KEY_ID is "${key.id}"`,
    );
  const data = Buffer.from(stored);
  if (data.length < 12 + 16 + 1) throw new Error('Stored secret is damaged');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key.key,
    data.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(`mfa:${keyId}:${userId}`));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([
    decipher.update(data.subarray(12, data.length - 16)),
    decipher.final(),
  ]);
}

/** 160-bit secrets, the size RFC 4226 recommends for HMAC-SHA1. */
export function newTotpSecret() {
  return randomBytes(20);
}

// No 0/O, 1/I/L: codes are typed from paper.
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_COUNT = 10;

/** "ABCDE-FGHJK": about 49 bits each. */
export function newRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  return Array.from({ length: count }, () => {
    const characters = Array.from(
      { length: 10 },
      () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)],
    ).join('');
    return `${characters.slice(0, 5)}-${characters.slice(5)}`;
  });
}

export function normalizeRecoveryCode(code: string) {
  return code.replace(/[\s-]+/g, '').toUpperCase();
}

export function looksLikeRecoveryCode(code: string) {
  return /^[A-Z0-9]{10}$/.test(normalizeRecoveryCode(code));
}

/** Keyed so a database copy alone can't be used to test guesses offline. */
export function recoveryCodeHash(key: MfaKey, code: string) {
  return createHmac('sha256', key.key)
    .update('recovery-code:')
    .update(normalizeRecoveryCode(code))
    .digest('hex');
}

export function newChallengeToken() {
  return randomBytes(32).toString('base64url');
}

export function challengeHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
