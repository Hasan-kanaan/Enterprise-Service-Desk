import { mailLogger } from './mail.provider';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  HttpException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { RateLimiter } from '../security/rate-limiter';
import { positiveInteger } from '../security/security.config';
import { initialSetupSecret } from '../security/security.config';
import { AccountSecurityService } from './account-security.service';
import { MfaService } from './mfa/mfa.service';
import { assertPassword } from './password';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { SetupDto } from './dto/setup.dto';
import { CreateAccountDto } from './dto/create-account.dto';
import { UserRole } from '../users/user-role.enum';

const dummyPasswordHash = bcrypt.hashSync(
  'unused-login-timing-placeholder',
  10,
);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly loginLimiter = new RateLimiter(
    positiveInteger(process.env, 'RATE_LIMIT_MAX_KEYS', 10000),
  );
  private readonly loginPolicy = {
    limit: positiveInteger(process.env, 'RATE_LIMIT_LOGIN_ACCOUNT_MAX', 10),
    windowMs: positiveInteger(
      process.env,
      'RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_MS',
      600000,
    ),
  };

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly accountSecurity: AccountSecurityService,
    private readonly mfa: MfaService,
  ) {}

  async getSetupStatus() {
    const hasSuperAdmin = await this.usersService.hasActivatedSuperAdmin();

    return { available: !hasSuperAdmin };
  }

  async setup(dto: SetupDto) {
    const expected = createHash('sha256').update(initialSetupSecret()).digest();
    const supplied = createHash('sha256')
      .update(dto.setupSecret ?? '')
      .digest();
    if (!timingSafeEqual(expected, supplied))
      throw new ForbiddenException('Invalid setup credentials');
    return this.accountSecurity.bootstrap(dto);
  }

  async createAccount(callerRole: UserRole, dto: CreateAccountDto) {
    const allowedRoles =
      callerRole === UserRole.SUPER_ADMIN
        ? [UserRole.ADMIN, UserRole.MANAGER, UserRole.AGENT, UserRole.EMPLOYEE]
        : callerRole === UserRole.ADMIN
          ? [UserRole.EMPLOYEE, UserRole.AGENT, UserRole.MANAGER]
          : [];

    if (!allowedRoles.includes(dto.role)) {
      throw new ForbiddenException(
        'You do not have permission to create this role',
      );
    }

    const email = dto.email.trim().toLowerCase();

    const user = await this.usersService.create({
      displayName: dto.displayName,
      jobTitle: dto.jobTitle,
      email,
      phoneNumber: dto.phoneNumber,
      role: dto.role,
    });

    let delivery: 'SENT' | 'FAILED' | 'NOT_SENT';
    try {
      delivery = await this.accountSecurity.issue(
        user.id,
        'ACCOUNT_ACTIVATION',
      );
    } catch {
      mailLogger.warn('Provisioned account invitation could not be issued');
      delivery = 'FAILED';
    }
    return {
      message: 'Account created pending activation',
      delivery,
      user,
    };
  }

  async login(dto: LoginDto, userAgent?: string) {
    assertPassword(dto.password, 1);
    const email = dto.email?.trim().toLowerCase();
    const password = dto.password;

    if (!email || !password) {
      throw new BadRequestException('Email and password are required');
    }

    const key = createHash('sha256').update(email).digest('hex');
    const retryAfter = this.loginLimiter.consume(key, this.loginPolicy);
    if (retryAfter)
      throw new HttpException(
        {
          statusCode: 429,
          message: 'Too many login attempts. Try again later.',
          retryAfter,
        },
        429,
      );
    const user = await this.usersService.findByEmail(email);

    const passwordMatches = await bcrypt.compare(
      password,
      user?.password ?? dummyPasswordHash,
    );

    if (
      !user ||
      user.status !== 'ACTIVE' ||
      !user.activatedAt ||
      !user.password ||
      !passwordMatches
    ) {
      const reason = !user
        ? 'unknown account'
        : user.status !== 'ACTIVE'
          ? 'account deactivated'
          : !user.activatedAt || !user.password
            ? 'account not activated'
            : 'wrong password';
      // Recording it must never change the answer the caller gets.
      try {
        await this.usersService.recordFailedSignIn(user, reason);
      } catch (error: unknown) {
        this.logger.warn({ msg: 'Could not record failed sign-in', error });
      }
      throw new UnauthorizedException('Invalid credentials');
    }

    try {
      // With an authenticator, no session yet: the code step comes first.
      if (await this.mfa.enabledFor(user.id)) {
        const challenge = await this.mfa.createChallenge(user);
        this.loginLimiter.reset(key);
        return challenge;
      }
      const result = await this.issueTokens(user, undefined, userAgent, {
        setupRequired: await this.mfa.required(user),
      });
      this.loginLimiter.reset(key);
      return result;
    } catch (error) {
      if (error instanceof UnauthorizedException)
        throw new UnauthorizedException('Invalid credentials');
      throw error;
    }
  }

  /** The code step of signing in: only now is a session created. */
  async completeMfaLogin(challenge: string, code: string, userAgent?: string) {
    const { user, recoveryCodesLeft } = await this.mfa.completeChallenge(
      challenge,
      code,
    );
    const result = await this.issueTokens(
      { ...user, role: user.role as UserRole },
      undefined,
      userAgent,
      { verifiedAt: new Date() },
    );
    return recoveryCodesLeft === undefined
      ? result
      : { ...result, recoveryCodesLeft };
  }

  async refresh(refreshToken: string) {
    if (!refreshToken?.trim()) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokenHash = this.hashRefreshToken(refreshToken);
    const storedToken = await this.usersService.findRefreshToken(tokenHash);

    if (
      !storedToken ||
      storedToken.revokedAt !== null ||
      storedToken.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (
      storedToken.user.status !== 'ACTIVE' ||
      !storedToken.user.activatedAt ||
      !storedToken.user.password
    )
      throw new UnauthorizedException('Invalid or expired refresh token');
    return this.issueTokens(storedToken.user, tokenHash);
  }

  async logout(refreshToken: string) {
    if (!refreshToken?.trim()) {
      throw new BadRequestException('Refresh token is required');
    }

    await this.usersService.revokeRefreshToken(
      this.hashRefreshToken(refreshToken),
    );

    return { message: 'Logged out successfully' };
  }

  private async issueTokens(
    user: {
      id: number;
      displayName: string;
      jobTitle?: string | null;
      email: string;
      role: UserRole;
      sessionVersion: number;
    },
    consumedHash?: string,
    userAgent?: string,
    mfa: { setupRequired?: boolean; verifiedAt?: Date } = {},
  ) {
    const refreshToken = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const current = await this.usersService.issueSession(
      user.id,
      user.sessionVersion,
      this.hashRefreshToken(refreshToken),
      expiresAt,
      consumedHash,
      userAgent ? deviceDescription(userAgent) : undefined,
      mfa,
    );
    const accessToken = this.jwtService.sign({
      sub: current.id,
      sid: current.sid,
      sessionVersion: current.sessionVersion,
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        displayName: user.displayName,
        jobTitle: user.jobTitle,
        email: user.email,
        role: user.role,
        passwordChangeRequired: current.passwordChangeRequired,
        mfaSetupRequired: current.mfaSetupRequired,
      },
    };
  }

  private hashRefreshToken(refreshToken: string) {
    return createHash('sha256').update(refreshToken).digest('hex');
  }
}

function deviceDescription(raw: string) {
  const ua = raw.slice(0, 512);
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'unknown platform';
  return `${browser} on ${os}`;
}
