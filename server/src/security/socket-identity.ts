import { UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { UserRole } from '../../generated/prisma/client';
import { jwtConstants } from '../auth/auth.constants';
import type { PrismaService } from '../prisma/prisma.service';

export type SocketIdentity = {
  userId: number;
  sessionId: string;
  sessionVersion: number;
  expiresAt?: number;
};

const SESSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const userSelect = {
  id: true,
  role: true,
  status: true,
  activatedAt: true,
  sessionVersion: true,
  passwordChangeRequired: true,
} as const;

type SocketUser = {
  id: number;
  role: UserRole;
  status: string;
  activatedAt: Date | null;
  sessionVersion: number;
  passwordChangeRequired: boolean;
};

function userAllowed(
  user: SocketUser | null | undefined,
  sessionVersion: number,
  roles?: readonly UserRole[],
): user is SocketUser {
  return (
    !!user &&
    (!roles || roles.includes(user.role)) &&
    user.status === 'ACTIVE' &&
    !!user.activatedAt &&
    user.sessionVersion === sessionVersion &&
    !user.passwordChangeRequired
  );
}

export async function authenticateSocketToken(
  jwt: JwtService,
  prisma: PrismaService,
  token: unknown,
  roles?: readonly UserRole[],
): Promise<SocketIdentity> {
  if (typeof token !== 'string' || token.length > 8192)
    throw new UnauthorizedException();
  const payload = await jwt.verifyAsync<{
    sub: number;
    sid?: string;
    sessionVersion?: number;
    exp?: number;
  }>(token, { secret: jwtConstants.secret });
  if (
    !Number.isInteger(payload.sub) ||
    payload.sub < 1 ||
    typeof payload.sid !== 'string' ||
    !SESSION_ID.test(payload.sid) ||
    !Number.isInteger(payload.sessionVersion)
  )
    throw new UnauthorizedException();

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: userSelect,
  });
  if (!userAllowed(user, payload.sessionVersion!, roles))
    throw new UnauthorizedException();

  const session = await prisma.userSession.findFirst({
    // A session that must first set up two-step sign-in gets no live events.
    where: {
      id: payload.sid,
      userId: user.id,
      revokedAt: null,
      mfaSetupRequired: false,
    },
    select: { id: true },
  });
  if (!session) throw new UnauthorizedException();

  return {
    userId: user.id,
    sessionId: session.id,
    sessionVersion: user.sessionVersion,
    expiresAt: payload.exp,
  };
}

export function isSocketAuthFailure(error: unknown) {
  return (
    error instanceof UnauthorizedException ||
    (error instanceof Error &&
      ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(
        error.name,
      ))
  );
}

/**
 * Re-checks connected identities against the database so that revoked
 * sessions, deactivated users and expired tokens stop receiving events.
 */
export async function socketIdentityValidator(
  prisma: PrismaService,
  identities: SocketIdentity[],
  roles?: readonly UserRole[],
) {
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(identities.map((i) => i.userId))] } },
    select: userSelect,
  });
  const sessions = await prisma.userSession.findMany({
    where: {
      id: { in: [...new Set(identities.map((i) => i.sessionId))] },
      revokedAt: null,
      mfaSetupRequired: false,
    },
    select: { id: true, userId: true },
  });
  const usersById = new Map(users.map((user) => [user.id, user]));
  const sessionsById = new Map(sessions.map((s) => [s.id, s]));
  return (identity: SocketIdentity) => {
    const session = sessionsById.get(identity.sessionId);
    return (
      userAllowed(
        usersById.get(identity.userId),
        identity.sessionVersion,
        roles,
      ) &&
      !!session &&
      session.userId === identity.userId &&
      (identity.expiresAt === undefined ||
        identity.expiresAt > Math.floor(Date.now() / 1000))
    );
  };
}
