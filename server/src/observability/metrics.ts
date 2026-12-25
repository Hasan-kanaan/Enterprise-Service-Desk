import type { NextFunction, Request, Response } from 'express';
import { createServer } from 'node:http';
import {
  collectDefaultMetrics,
  Gauge,
  Histogram,
  Registry,
} from '@prometheus-io/client';
import type { OpenRequests } from './open-requests';

const DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

export function metricsPort(env: NodeJS.ProcessEnv = process.env) {
  const value = env.METRICS_PORT?.trim();
  if (!value) return null;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('METRICS_PORT must be a port number');
  return port;
}

function knownRoute(req: Request) {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' ? `${req.baseUrl ?? ''}${path}` : 'unknown';
}

export class Metrics {
  readonly registry = new Registry();
  private readonly duration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Time to answer a request',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: DURATION_BUCKETS,
    registers: [this.registry],
  });

  constructor(requests: OpenRequests) {
    collectDefaultMetrics({ register: this.registry });
    new Gauge({
      name: 'http_requests_open',
      help: 'Requests being answered right now',
      registers: [this.registry],
      collect() {
        this.set(requests.count);
      },
    });
    new Gauge({
      name: 'live_connections_open',
      help: 'Open WebSocket connections for live updates',
      registers: [this.registry],
      collect() {
        this.set(requests.liveConnections);
      },
    });
  }

  readonly measure = (req: Request, res: Response, next: NextFunction) => {
    const stop = this.duration.startTimer();
    res.once('finish', () => {
      const route = knownRoute(req);
      if (route.startsWith('/health')) return;
      stop({ method: req.method, route, status: String(res.statusCode) });
    });
    next();
  };

  serve(port: number) {
    const server = createServer((request, response) => {
      if (request.method !== 'GET' || request.url !== '/metrics') {
        response.writeHead(404).end();
        return;
      }
      void this.registry
        .metrics()
        .then((text) =>
          response
            .writeHead(200, { 'Content-Type': this.registry.contentType })
            .end(text),
        )
        .catch(() => response.writeHead(500).end());
    });
    server.listen(port);
    return server;
  }
}
