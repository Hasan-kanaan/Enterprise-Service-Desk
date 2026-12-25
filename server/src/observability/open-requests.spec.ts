import { createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { stopGracefully } from './graceful-stop';
import { Metrics, metricsPort } from './metrics';
import { OpenRequests } from './open-requests';

describe('stopping and measuring a server', () => {
  let server: Server;
  let requests: OpenRequests;
  let port: number;
  let answer: () => void;
  let arrived: Promise<void>;

  const ask = () =>
    new Promise<number | string>((done) => {
      get({ port, agent: false }, (response) => {
        response.resume();
        done(response.statusCode ?? 0);
      }).on('error', (error: NodeJS.ErrnoException) =>
        done(error.code ?? 'error'),
      );
    });

  beforeEach(async () => {
    let seen!: () => void;
    arrived = new Promise((done) => {
      seen = done;
    });
    server = createServer((_request, response) => {
      answer = () => response.end('done');
      seen();
    });
    requests = new OpenRequests(server);
    await new Promise<void>((done) => server.listen(0, done));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it('answers the open request, refuses new ones and only then closes the app', async () => {
    const open = ask();
    await arrived;
    const close = jest.fn(() => Promise.resolve());
    const stopping = stopGracefully({ close }, requests);
    expect(await ask()).toBe('ECONNREFUSED');
    expect(close).not.toHaveBeenCalled();
    answer();
    expect(await open).toBe(200);
    await stopping;
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not wait forever for a request or for the app', async () => {
    void ask();
    await arrived;
    const close = jest.fn(() => new Promise<void>(() => undefined));
    await stopGracefully({ close }, requests, { finishMs: 20, closeMs: 20 });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('reports open requests and never uses a raw address as a label', async () => {
    const metrics = new Metrics(requests);
    let finish!: () => void;
    const response = {
      statusCode: 404,
      once: (_event: string, handler: () => void) => {
        finish = handler;
      },
    };
    metrics.measure(
      { method: 'GET', path: '/secret/1234' } as never,
      response as never,
      jest.fn(),
    );
    finish();
    void ask();
    await arrived;
    const text = await metrics.registry.metrics();
    expect(text).toContain('http_requests_open 1');
    expect(text).toContain(
      'http_request_duration_seconds_count{method="GET",route="unknown",status="404"} 1',
    );
    expect(text).not.toContain('/secret');
  });

  it('stays off without METRICS_PORT and refuses a bad one', () => {
    expect(metricsPort({})).toBeNull();
    expect(metricsPort({ METRICS_PORT: '9464' })).toBe(9464);
    expect(() => metricsPort({ METRICS_PORT: 'abc' })).toThrow('METRICS_PORT');
  });
});
