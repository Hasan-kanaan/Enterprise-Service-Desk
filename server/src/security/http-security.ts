import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
  ValidationPipe,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import { JwtService } from '@nestjs/jwt';
import { LimitPolicies } from '../limits/limit-policies';
import type { LimitRule } from '../limits/limit-store';
import { LimitsService } from '../limits/limits.service';
import { tooManyRequestsBody } from '../limits/too-many-requests';
import { redact } from '../observability/redact';
import {
  resumeRequest,
  routeOf,
  startRequest,
} from '../observability/request-logging';
import { securityConfig } from './security.config';
import {
  AiUnavailableException,
  AI_UNAVAILABLE_MESSAGE,
} from '../ai/ai-unavailable.exception';
import {
  DatabaseBusyException,
  isDatabaseOverloaded,
  SERVER_BUSY_MESSAGE,
  SERVER_BUSY_RETRY_SECONDS,
} from '../prisma/database-busy.exception';
import {
  isReadOnlyAccountError,
  READ_ONLY_ACCOUNT_MESSAGE,
} from '../prisma/transactions';
import { EmailCodeUndeliveredException } from '../auth/mfa/mfa-messages';
import { isDatabaseInputError } from '../common/input/database-input-errors';
import { InputFloorPipe } from '../common/input/input-floor.pipe';

export const COMPANY_KNOWLEDGE_REVISION_BODY_LIMIT = 4 * 1024 * 1024;
const COMPANY_KNOWLEDGE_REVISION_PATH =
  /^\/company-knowledge\/versions\/\d+\/revisions\/?$/i;

export function isCompanyKnowledgeRevisionJson(request: {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}): boolean {
  const contentType = request.headers['content-type'];
  return (
    request.method === 'POST' &&
    COMPANY_KNOWLEDGE_REVISION_PATH.test((request.url ?? '').split('?')[0]) &&
    typeof contentType === 'string' &&
    /^application\/json(?:\s*;|$)/i.test(contentType)
  );
}

@Catch()
export class SafeHttpErrors implements ExceptionFilter {
  private readonly logger = new Logger('HttpErrors');
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    if (error instanceof DatabaseBusyException) {
      response.setHeader('Retry-After', String(error.retryAfter));
      response.status(503).json(error.getResponse());
    } else if (isDatabaseOverloaded(error)) {
      const req = host.switchToHttp().getRequest<Request>();
      this.logger.warn({
        msg: `No database connection in time: ${req.method} ${routeOf(req)}`,
      });
      response.setHeader('Retry-After', String(SERVER_BUSY_RETRY_SECONDS));
      response.status(503).json({
        statusCode: 503,
        message: SERVER_BUSY_MESSAGE,
        retryAfter: SERVER_BUSY_RETRY_SECONDS,
      });
    } else if (isReadOnlyAccountError(error)) {
      response
        .status(409)
        .json({ statusCode: 409, message: READ_ONLY_ACCOUNT_MESSAGE });
    } else if (error instanceof EmailCodeUndeliveredException) {
      response.status(503).json(error.getResponse());
    } else if (error instanceof AiUnavailableException) {
      response
        .status(503)
        .json({ statusCode: 503, message: AI_UNAVAILABLE_MESSAGE });
    } else if (isDatabaseInputError(error)) {
      const req = host.switchToHttp().getRequest<Request>();
      const route = routeOf(req);
      this.logger.warn({
        msg: `Database refused request input: ${req.method} ${route}`,
        method: req.method,
        route,
        error: redact(error),
      });
      response.status(400).json({
        statusCode: 400,
        message: 'Invalid input',
        error: 'Bad Request',
      });
    } else if (status === 503) {
      response.status(503).json({
        statusCode: 503,
        message: 'Voice or AI service is temporarily unavailable.',
      });
    } else if (status >= 500) {
      const req = host.switchToHttp().getRequest<Request>();
      const route = routeOf(req);
      const errorType =
        error instanceof Error ? error.constructor.name : typeof error;
      this.logger.error(
        {
          msg: `Unhandled server request failure: ${req.method} ${route} (${errorType})`,
          method: req.method,
          route,
          error: redact(error),
        },
        error instanceof Error ? error.stack : undefined,
      );
      response
        .status(500)
        .json({ statusCode: 500, message: 'Internal server error' });
    } else if (
      status === 404 &&
      error instanceof Error &&
      error.message.startsWith('Cannot ')
    ) {
      response.status(404).json({ statusCode: 404, message: 'Not found' });
    } else {
      const body = (error as HttpException).getResponse();
      if (
        status === 429 &&
        typeof body === 'object' &&
        'retryAfter' in body &&
        Number.isSafeInteger(body.retryAfter)
      )
        response.setHeader('Retry-After', String(body.retryAfter));
      response
        .status(status)
        .json(
          typeof body === 'string'
            ? { statusCode: status, message: body }
            : body,
        );
    }
  }
}

function signedInPerson(jwt: JwtService, req: Request) {
  const [type, token] = (req.get('Authorization') ?? '').split(' ');
  if (type !== 'Bearer' || !token) return null;
  try {
    const { sub } = jwt.verify<{ sub?: unknown }>(token);
    return typeof sub === 'number' ? sub : null;
  } catch {
    return null;
  }
}

function refreshCookie(req: Request) {
  return /(?:^|;\s*)refresh_token=([^;]+)/.exec(req.get('Cookie') ?? '')?.[1];
}

export function configureHttpSecurity(
  app: NestExpressApplication,
  env: NodeJS.ProcessEnv = process.env,
) {
  const config = securityConfig(env);
  app.set('trust proxy', config.trustProxy);
  app.use(startRequest);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          baseUri: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'none'"],
        },
      },
      xFrameOptions: { action: 'deny' },
      strictTransportSecurity: config.production
        ? { maxAge: 31536000, includeSubDomains: false }
        : false,
    }),
  );
  const deny = (res: Response) =>
    res
      .status(403)
      .json({ statusCode: 403, message: 'Request origin not allowed' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.vary('Origin');
    const origin = req.get('Origin');
    if (origin !== undefined && !config.origins.includes(origin)) {
      deny(res);
      return;
    }
    next();
  });
  app.enableCors({
    origin: config.origins,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    exposedHeaders: ['Retry-After', 'X-Request-Id'],
  });
  const limits = app.get(LimitsService);
  const policies = app.get(LimitPolicies);
  const jwt = app.get(JwtService, { strict: false });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const path = req.path.toLowerCase().replace(/\/+$/, '');
    const sensitive =
      req.method === 'POST' &&
      [
        '/auth/login',
        '/auth/login/mfa',
        '/auth/refresh',
        '/auth/logout',
        '/auth/setup',
        '/auth/forgot-password',
        '/auth/resend-activation',
        '/auth/activate',
        '/auth/reset-password',
      ].includes(path);
    if (sensitive && !req.get('Origin')) {
      const referer = req.get('Referer');
      let allowed = false;
      if (referer) {
        try {
          allowed = config.origins.includes(new URL(referer).origin);
        } catch {}
      } else {
        allowed = req.get('X-Requested-With') === 'service-desk';
      }
      if (!allowed) {
        deny(res);
        return;
      }
    }
    void refuseTooMany(req, res, path)
      .then((refused) => {
        if (!refused) next();
      })
      .catch(next);
  });
  const refuseTooMany = async (req: Request, res: Response, path: string) => {
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const person = signedInPerson(jwt, req);
    const rules: LimitRule[] = [
      person
        ? { ...policies.person, key: limits.key('person', person) }
        : { ...policies.visitor, key: limits.key('ip', ip) },
    ];
    if (req.method === 'POST')
      switch (path) {
        case '/auth/refresh':
          rules.push({
            ...policies.refresh,
            key: limits.key('refresh', refreshCookie(req) ?? ip),
          });
          break;
        case '/auth/activate':
        case '/auth/reset-password':
          rules.push({ ...policies.links, key: limits.key('links', ip) });
          break;
        case '/auth/login/mfa':
          rules.push({ ...policies.codes, key: limits.key('codes', ip) });
          break;
        case '/auth/forgot-password':
        case '/auth/resend-activation':
          rules.push({
            ...policies.emailsPerIp,
            key: limits.key('emails', ip),
          });
      }
    const wait = Math.max(...(await limits.take(rules)).waitsMs);
    if (wait <= 0) return false;
    const body = tooManyRequestsBody(wait);
    res.setHeader('Retry-After', body.retryAfter);
    res.status(429).json(body);
    return true;
  };
  app.useBodyParser('json', {
    limit: COMPANY_KNOWLEDGE_REVISION_BODY_LIMIT,
    inflate: false,
    type: isCompanyKnowledgeRevisionJson,
  });
  app.useBodyParser('json', { limit: config.bodyLimit, inflate: false });
  app.useBodyParser('urlencoded', {
    limit: config.bodyLimit,
    extended: false,
    parameterLimit: 100,
    inflate: false,
  });
  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      const type = (error as { type?: string })?.type;
      if (
        [
          'entity.too.large',
          'entity.parse.failed',
          'encoding.unsupported',
          'parameters.too.many',
          'charset.unsupported',
        ].includes(type ?? '')
      ) {
        const status =
          type === 'entity.too.large' || type === 'parameters.too.many'
            ? 413
            : type === 'entity.parse.failed'
              ? 400
              : 415;
        res.status(status).json({
          statusCode: status,
          message:
            status === 413 ? 'Request body too large' : 'Invalid request body',
        });
        return;
      }
      next(error);
    },
  );
  app.use(cookieParser());
  app.use(resumeRequest);
  app.useGlobalFilters(new SafeHttpErrors());
  app.useGlobalPipes(
    new InputFloorPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      validationError: { target: false, value: false },
    }),
  );
}
