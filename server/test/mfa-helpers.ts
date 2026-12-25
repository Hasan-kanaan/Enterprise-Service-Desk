import type { FakeMailProvider } from './fake-mail.provider';
import { base32Decode, totp, totpCounter } from '../src/auth/mfa/totp';
import type { PrismaService } from '../src/prisma/prisma.service';

/** The authenticator app's code for now (or a number of steps away). */
export function codeFor(secret: string, steps = 0) {
  return totp(base32Decode(secret), Date.now() + steps * 30_000);
}

/**
 * A code that has not been used yet. A code works once per 30-second step;
 * rather than wait for the next step, move the account's last used step back,
 * as if time had passed.
 */
export async function nextCode(
  db: Pick<PrismaService, 'userMfa'>,
  userId: number,
  secret: string,
) {
  await db.userMfa.update({
    where: { userId },
    data: { lastCounter: BigInt(totpCounter(Date.now()) - 2) },
  });
  return codeFor(secret);
}

type Post = (path: string, token?: string) => import('supertest').Test;

export const SETUP_CODE_SUBJECT = 'Your two-step sign-in setup code';

export function emailedSetupCode(mail: FakeMailProvider, email?: string) {
  const message = mail.messages
    .filter(
      (m) => m.subject === SETUP_CODE_SUBJECT && (!email || m.email === email),
    )
    .at(-1);
  const code = /: (\d{6})\./.exec(message?.content?.text ?? '')?.[1];
  if (!code) throw new Error('Expected a setup code email');
  return code;
}

export async function setUpMfa(
  post: Post,
  token: string,
  mail: FakeMailProvider,
) {
  const started = await post('/auth/mfa/setup', token).send({}).expect(200);
  const { secret, uri } = started.body as { secret: string; uri: string };
  const confirmed = await post('/auth/mfa/setup/confirm', token)
    .send({ code: codeFor(secret), setupCode: emailedSetupCode(mail) })
    .expect(200);
  return {
    secret,
    uri,
    recoveryCodes: (confirmed.body as { recoveryCodes: string[] })
      .recoveryCodes,
  };
}
