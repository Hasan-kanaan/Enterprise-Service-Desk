import { createHmac, timingSafeEqual } from 'node:crypto';
import { NotificationType } from '../../generated/prisma/client';
import { jwtConstants } from '../auth/auth.constants';

/** Unsubscribe links in old emails should keep working for a long time. */
const TOKEN_LIFETIME_SECONDS = 400 * 24 * 60 * 60;
const MAX_TOKEN_LENGTH = 512;

// A key derived for this purpose only, so these tokens can never be
// mistaken for access tokens signed with the same root secret.
const key = createHmac('sha256', jwtConstants.secret)
  .update('notification-unsubscribe-v1')
  .digest();

const sign = (payload: string) =>
  createHmac('sha256', key).update(payload).digest('base64url');

export type UnsubscribeClaim = { userId: number; type: NotificationType };

export function createUnsubscribeToken(
  claim: UnsubscribeClaim,
  now = new Date(),
) {
  const payload = Buffer.from(
    JSON.stringify({
      u: claim.userId,
      t: claim.type,
      e: Math.floor(now.getTime() / 1000) + TOKEN_LIFETIME_SECONDS,
    }),
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifyUnsubscribeToken(
  token: unknown,
  now = new Date(),
): UnsubscribeClaim | null {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return null;
  try {
    const value = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      u?: unknown;
      t?: unknown;
      e?: unknown;
    };
    if (
      !Number.isSafeInteger(value.u) ||
      Number(value.u) < 1 ||
      !Object.values(NotificationType).includes(value.t as NotificationType) ||
      !Number.isSafeInteger(value.e) ||
      Number(value.e) <= Math.floor(now.getTime() / 1000)
    )
      return null;
    return { userId: Number(value.u), type: value.t as NotificationType };
  } catch {
    return null;
  }
}
