import { createServer, type Socket } from 'node:net';
import { clearServiceCheckCache, smtpCheck } from './service-checks';

/** A tiny SMTP server: greets (or not), answers EHLO and QUIT. */
function fakeSmtp(mode: 'normal' | 'silent' | 'refuse-auth') {
  const sockets = new Set<Socket>();
  const received: string[] = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    if (mode === 'silent') return;
    socket.write('220 fake.test ESMTP\r\n');
    let buffer = '';
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        received.push(line.split(' ')[0].toUpperCase());
        const command = line.toUpperCase();
        if (command.startsWith('EHLO'))
          socket.write('250-fake.test\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (command.startsWith('AUTH'))
          socket.write(
            mode === 'refuse-auth'
              ? '535 5.7.8 Authentication credentials invalid\r\n'
              : '235 2.7.0 Accepted\r\n',
          );
        else if (command.startsWith('QUIT')) {
          socket.write('221 Bye\r\n');
          socket.end();
        } else socket.write('502 Not implemented\r\n');
      }
    });
  });
  return {
    received,
    start: () =>
      new Promise<number>((resolve) =>
        server.listen(0, '127.0.0.1', () =>
          resolve((server.address() as { port: number }).port),
        ),
      ),
    stop: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const env = (port: number, extra: Record<string, string> = {}) =>
  ({
    NODE_ENV: 'test',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(port),
    ...extra,
  }) as NodeJS.ProcessEnv;

describe('smtpCheck', () => {
  beforeEach(() => clearServiceCheckCache());

  it('is not run when SMTP is not set up', async () => {
    await expect(smtpCheck({})).resolves.toMatchObject({
      configured: false,
    });
  });

  it('reports reachable after the greeting and EHLO, without sending mail', async () => {
    const smtp = fakeSmtp('normal');
    const port = await smtp.start();
    try {
      const check = await smtpCheck(env(port));
      expect(check).toMatchObject({ configured: true, reachable: true });
      expect(check.latencyMs).toEqual(expect.any(Number));
      expect(smtp.received).toContain('EHLO');
      expect(smtp.received).not.toContain('MAIL');
      expect(smtp.received).not.toContain('DATA');
    } finally {
      await smtp.stop();
    }
  });

  it('signs in when credentials are set, and says when that is refused', async () => {
    const smtp = fakeSmtp('refuse-auth');
    const port = await smtp.start();
    try {
      const check = await smtpCheck(
        env(port, { SMTP_USER: 'desk', SMTP_PASSWORD: 'wrong-password' }),
      );
      expect(check.reachable).toBe(false);
      expect(check.detail).toBe(
        `127.0.0.1:${port}: The mail server refused the sign-in`,
      );
      expect(check.detail).not.toContain('wrong-password');
    } finally {
      await smtp.stop();
    }
  });

  it('gives up on a server that never greets', async () => {
    const smtp = fakeSmtp('silent');
    const port = await smtp.start();
    try {
      const check = await smtpCheck(env(port), 300);
      expect(check.reachable).toBe(false);
      expect(check.detail).toMatch(/No answer within|Connection failed/);
    } finally {
      await smtp.stop();
    }
  });

  it('reports a closed port as a failed connection', async () => {
    const smtp = fakeSmtp('normal');
    const port = await smtp.start();
    await smtp.stop();
    const check = await smtpCheck(env(port), 2000);
    expect(check).toMatchObject({ configured: true, reachable: false });
    expect(check.detail).toBe(`127.0.0.1:${port}: Connection failed`);
  });

  it('caches the answer for a minute', async () => {
    const smtp = fakeSmtp('normal');
    const port = await smtp.start();
    try {
      await smtpCheck(env(port));
      const ehlos = smtp.received.filter((c) => c === 'EHLO').length;
      await smtpCheck(env(port));
      expect(smtp.received.filter((c) => c === 'EHLO').length).toBe(ehlos);
    } finally {
      await smtp.stop();
    }
  });
});
