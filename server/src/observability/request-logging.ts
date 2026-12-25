import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { runWithContext, type RequestContext } from './request-context';

const CONTEXT = Symbol('requestContext');
type WithContext = Request & { [CONTEXT]?: RequestContext };
const INCOMING_ID = /^[A-Za-z0-9._-]{8,64}$/;
/** Requests slower than this are logged as warnings. */
export const SLOW_REQUEST_MS = 2000;
const logger = new Logger('HTTP');

/** Route shape without IDs or tokens, e.g. /tickets/:id/messages. */
export function routeOf(req: Request) {
  const pattern = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof pattern === 'string') return `${req.baseUrl ?? ''}${pattern}`;
  return (
    req.path
      .split('/')
      .map((part) =>
        /^\d+$/.test(part) || /[0-9a-f-]{16,}/i.test(part) || part.length > 40
          ? ':param'
          : part,
      )
      .join('/') || '/'
  );
}

/**
 * First middleware: gives the request an ID (kept from X-Request-Id when the
 * caller sent a sane one), returns it as a header, and writes one access log
 * line when the response finishes.
 */
export function startRequest(req: Request, res: Response, next: NextFunction) {
  const incoming = req.get('X-Request-Id');
  const context: RequestContext = {
    requestId: incoming && INCOMING_ID.test(incoming) ? incoming : randomUUID(),
    ipAddress: req.ip ?? req.socket.remoteAddress,
  };
  (req as WithContext)[CONTEXT] = context;
  res.setHeader('X-Request-Id', context.requestId);
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Math.round(
      Number(process.hrtime.bigint() - started) / 1e6,
    );
    const route = routeOf(req);
    if (route.startsWith('/health') && res.statusCode < 500) return;
    const entry = {
      msg: `${req.method} ${route} ${res.statusCode} in ${durationMs} ms`,
      method: req.method,
      route,
      status: res.statusCode,
      durationMs,
      ...(durationMs >= SLOW_REQUEST_MS ? { slow: true } : {}),
    };
    // The response finishes outside the request's async context: run the
    // log line inside it so it carries the request and user IDs.
    runWithContext(context, () => {
      if (res.statusCode >= 500) logger.error(entry);
      else if (durationMs >= SLOW_REQUEST_MS) logger.warn(entry);
      else logger.log(entry);
    });
  });
  runWithContext(context, next);
}

/**
 * Body parsing loses the async context (stream callbacks run outside it), so
 * the last middleware before the routes enters it again.
 */
export function resumeRequest(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  const context = (req as WithContext)[CONTEXT];
  if (context) runWithContext(context, next);
  else next();
}
