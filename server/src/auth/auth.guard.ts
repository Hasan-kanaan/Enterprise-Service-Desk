import {
  CanActivate,
  ForbiddenException,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { jwtConstants } from './auth.constants';
import { setContextActor } from '../observability/request-context';
import { MFA_SETUP_REQUIRED_MESSAGE } from './mfa/mfa-messages';

export type AuthenticatedRequest = Request & {
  user?: {
    sub: number;
    sid: string;
    displayName: string;
    jobTitle?: string | null;
    phoneNumber?: string | null;
    regionId?: number | null;
    email: string;
    role: import('../../generated/prisma/client').UserRole;
    status: string;
    sessionVersion: number;
    passwordChangeRequired: boolean;
    mfaSetupRequired: boolean;
  };
};

/** What a session that must set up two-step sign-in may still reach. */
const MFA_SETUP_ROUTES = new Set([
  'GET /users/profile',
  'GET /auth/mfa',
  'POST /auth/mfa/setup',
  'POST /auth/mfa/setup/email-code',
  'POST /auth/mfa/setup/confirm',
]);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = request.headers.authorization;

    if (!authHeader || typeof authHeader !== 'string') {
      throw new UnauthorizedException('Missing authorization header');
    }

    const [type, token] = authHeader.split(' ');

    if (type !== 'Bearer' || !token) {
      throw new UnauthorizedException('Invalid authorization header format');
    }

    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: number;
        sid?: string;
        sessionVersion?: number;
      }>(token, {
        secret: jwtConstants.secret,
      });

      if (
        !Number.isInteger(payload.sub) ||
        payload.sub < 1 ||
        typeof payload.sid !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          payload.sid,
        ) ||
        !Number.isInteger(payload.sessionVersion)
      )
        throw new UnauthorizedException();
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          displayName: true,
          jobTitle: true,
          phoneNumber: true,
          regionId: true,
          email: true,
          role: true,
          status: true,
          activatedAt: true,
          sessionVersion: true,
          passwordChangeRequired: true,
        },
      });
      if (
        !user ||
        user.status !== 'ACTIVE' ||
        !user.activatedAt ||
        user.sessionVersion !== (payload.sessionVersion ?? 0)
      )
        throw new UnauthorizedException();
      const session = await this.prisma.userSession.findFirst({
        where: { id: payload.sid, userId: user.id, revokedAt: null },
      });
      if (!session) throw new UnauthorizedException();
      request.user = {
        sid: session.id,
        sub: user.id,
        displayName: user.displayName,
        jobTitle: user.jobTitle,
        phoneNumber: user.phoneNumber,
        regionId: user.regionId,
        email: user.email,
        role: user.role,
        status: user.status,
        sessionVersion: user.sessionVersion,
        passwordChangeRequired: user.passwordChangeRequired,
        mfaSetupRequired: session.mfaSetupRequired,
      };
      setContextActor({
        id: user.id,
        displayName: user.displayName,
        role: user.role,
        sessionId: session.id,
      });
      const path = request.path?.toLowerCase().replace(/\/+$/, '');
      if (
        user.passwordChangeRequired &&
        !(
          (request.method === 'POST' && path === '/auth/password') ||
          (request.method === 'GET' && path === '/users/profile')
        )
      )
        throw new ForbiddenException('Change your password before continuing');
      if (
        session.mfaSetupRequired &&
        !MFA_SETUP_ROUTES.has(`${request.method} ${path}`)
      )
        throw new ForbiddenException(MFA_SETUP_REQUIRED_MESSAGE);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      if (error instanceof UnauthorizedException) throw error;
      if (
        error instanceof Error &&
        ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(
          error.name,
        )
      )
        throw new UnauthorizedException('Invalid or expired token');
      throw error;
    }
  }
}
