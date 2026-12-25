import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';

export class OpenRequests {
  private requests = 0;
  private live = 0;
  private waiting: (() => void)[] = [];

  constructor(private readonly server: Server) {
    server.on('request', (_request, response) => {
      this.requests++;
      response.once('close', () => {
        this.requests--;
        if (!this.requests) for (const done of this.waiting.splice(0)) done();
      });
    });
    server.on('upgrade', (_request, socket: Duplex) => {
      this.live++;
      socket.once('close', () => this.live--);
    });
  }

  get count() {
    return this.requests;
  }

  get liveConnections() {
    return this.live;
  }

  async finish(limitMs: number) {
    this.server.close();
    this.server.closeIdleConnections();
    if (!this.requests) return true;
    let timer: NodeJS.Timeout | undefined;
    const finished = new Promise<true>((done) =>
      this.waiting.push(() => done(true)),
    );
    const tooLate = new Promise<false>((done) => {
      timer = setTimeout(() => done(false), limitMs);
    });
    try {
      return await Promise.race([finished, tooLate]);
    } finally {
      clearTimeout(timer);
    }
  }
}
