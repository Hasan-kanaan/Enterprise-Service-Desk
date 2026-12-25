import { createHmac, randomInt } from 'node:crypto';
import type {
  MfaSetupCodeKind,
  Prisma,
} from '../../../generated/prisma/client';
import type { MfaKey } from './mfa-crypto';

export const EMAIL_SETUP_CODE_TTL_MS = 10 * 60_000;
export const SERVER_SETUP_CODE_TTL_MS = 60 * 60_000;
export const EMAIL_SETUP_CODE_RESEND_MS = 60_000;
export const SETUP_CODE_ATTEMPTS = 5;

const SERVER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newEmailSetupCode() {
  return String(randomInt(1_000_000)).padStart(6, '0');
}

export function newServerSetupCode() {
  const characters = Array.from(
    { length: 16 },
    () => SERVER_CODE_ALPHABET[randomInt(SERVER_CODE_ALPHABET.length)],
  ).join('');
  return characters.match(/.{4}/g)!.join('-');
}

export function normalizeSetupCode(code: string) {
  return (code ?? '').replace(/[\s-]+/g, '').toUpperCase();
}

export function setupCodeKind(code: string): MfaSetupCodeKind | null {
  const normalized = normalizeSetupCode(code);
  if (/^\d{6}$/.test(normalized)) return 'EMAIL';
  if (/^[A-Z0-9]{16}$/.test(normalized)) return 'RECOVERY';
  return null;
}

export function setupCodeHash(
  key: MfaKey,
  userId: number,
  kind: MfaSetupCodeKind,
  code: string,
) {
  return createHmac('sha256', key.key)
    .update(`setup-code:${kind}:${userId}:`)
    .update(normalizeSetupCode(code))
    .digest('hex');
}

export async function storeSetupCode(
  db: Pick<Prisma.TransactionClient, 'mfaSetupCode'>,
  key: MfaKey,
  userId: number,
  kind: MfaSetupCodeKind,
  code: string,
  now = new Date(),
) {
  const data = {
    codeHash: setupCodeHash(key, userId, kind, code),
    attempts: 0,
    createdAt: now,
    expiresAt: new Date(
      now.getTime() +
        (kind === 'EMAIL' ? EMAIL_SETUP_CODE_TTL_MS : SERVER_SETUP_CODE_TTL_MS),
    ),
  };
  await db.mfaSetupCode.upsert({
    where: { userId_kind: { userId, kind } },
    create: { userId, kind, ...data },
    update: data,
  });
}
