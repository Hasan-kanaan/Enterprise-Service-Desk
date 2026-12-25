import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AuthGuard } from './auth/auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { ROLES_KEY } from './auth/roles.decorator';

/**
 * Every HTTP route needs a sign-in (AuthGuard), unless it is listed here on
 * purpose. A route that uses @Roles must also run RolesGuard, or the roles
 * are silently ignored. Reads Nest's own metadata, so it sees exactly what
 * Nest will enforce.
 */
const PUBLIC_ROUTES: Record<string, string> = {
  'GET /': 'Plain liveness text',
  'GET /health/live': 'Load balancer probe; reveals nothing',
  'GET /health/ready': 'Load balancer probe; reveals nothing',
  'POST /auth/login': 'Signing in',
  'POST /auth/login/mfa': 'Second sign-in step, authorized by its challenge',
  'POST /auth/refresh': 'Authorized by the refresh cookie',
  'POST /auth/logout': 'Authorized by the refresh cookie',
  'GET /auth/setup/status': 'Whether first-time setup is still open',
  'POST /auth/setup': 'First-time setup, authorized by INITIAL_SETUP_SECRET',
  'POST /auth/link-check': 'Says only whether an emailed token still works',
  'POST /auth/activate': 'Authorized by the emailed token',
  'POST /auth/reset-password': 'Authorized by the emailed token',
  'POST /auth/forgot-password': 'Sends a reset email; same answer for anyone',
  'POST /auth/resend-activation': 'Sends an activation email; same answer',
  'POST /notifications/unsubscribe': 'Authorized by the signed email token',
  'GET /privacy': 'The public privacy notice, linked from sign-in',
};

function files(dir: string, suffix: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, suffix);
    return path.endsWith(suffix) ? [path] : [];
  });
}

type Route = {
  key: string;
  file: string;
  guards: unknown[];
  roles: unknown;
};

function routes(): Route[] {
  const found: Route[] = [];
  for (const file of files(__dirname, '.controller.ts')) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const exported = require(file) as Record<string, unknown>;
    for (const value of Object.values(exported)) {
      if (typeof value !== 'function') continue;
      const controller = value as new (...args: never[]) => unknown;
      const prefix = Reflect.getMetadata(PATH_METADATA, controller) as
        string | string[] | undefined;
      if (prefix === undefined) continue;
      const classGuards =
        (Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[]) ?? [];
      const classRoles = Reflect.getMetadata(ROLES_KEY, controller) as unknown;
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as
          string | string[] | undefined;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (path === undefined || method === undefined) continue;
        const full = `/${[prefix, path].flat().join('/')}`
          .replace(/\/+/g, '/')
          .replace(/(.)\/$/, '$1');
        found.push({
          key: `${RequestMethod[method]} ${full}`,
          file: relative(__dirname, file),
          guards: [
            ...classGuards,
            ...((Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[]) ??
              []),
          ],
          roles:
            (Reflect.getMetadata(ROLES_KEY, handler) as unknown) ?? classRoles,
        });
      }
    }
  }
  return found;
}

describe('route guards', () => {
  const all = routes();

  it('finds the application routes', () => {
    expect(all.length).toBeGreaterThan(150);
  });

  it('requires a sign-in on every route that is not deliberately public', () => {
    const unguarded = all
      .filter((route) => !route.guards.includes(AuthGuard))
      .map((route) => route.key)
      .filter((key) => !(key in PUBLIC_ROUTES));
    expect(unguarded).toEqual([]);
  });

  it('keeps the public list honest: every entry is a real, unguarded route', () => {
    const unguarded = new Set(
      all
        .filter((route) => !route.guards.includes(AuthGuard))
        .map((route) => route.key),
    );
    expect(
      Object.keys(PUBLIC_ROUTES).filter((key) => !unguarded.has(key)),
    ).toEqual([]);
  });

  it('runs RolesGuard wherever @Roles is used', () => {
    const ignored = all
      .filter((route) => route.roles && !route.guards.includes(RolesGuard))
      .map((route) => `${route.key} (${route.file})`);
    expect(ignored).toEqual([]);
  });
});

describe('socket gateways', () => {
  const gateways = files(__dirname, '.gateway.ts');

  it('finds the gateways', () => {
    expect(gateways.length).toBeGreaterThanOrEqual(3);
  });

  it.each(gateways.map((file) => [relative(__dirname, file), file]))(
    '%s checks the sign-in token before any connection',
    (_name, file) => {
      const source = readFileSync(file, 'utf8');
      expect(source).toMatch(/\.use\(/);
      expect(source).toMatch(/authenticateSocketToken\(/);
    },
  );

  it('authorizes every ticket socket event', () => {
    const source = readFileSync(
      join(__dirname, 'tickets/live/ticket-live.gateway.ts'),
      'utf8',
    );
    const events = [...source.matchAll(/@SubscribeMessage\('([^']+)'\)/g)].map(
      (match) => match[1],
    );
    expect(events.sort()).toEqual([
      'ticket:editing',
      'ticket:join',
      'ticket:leave',
      'ticket:typing',
    ]);
    const body = (event: string) => {
      const start = source.indexOf(`@SubscribeMessage('${event}')`);
      const next = source.indexOf('@SubscribeMessage(', start + 1);
      return source.slice(start, next < 0 ? undefined : next);
    };
    // Joining checks read access; typing needs work access; leaving only
    // removes the socket and changes nothing.
    expect(body('ticket:join')).toContain('this.access(');
    expect(body('ticket:typing')).toContain('this.presence.isWorking(');
  });
});
