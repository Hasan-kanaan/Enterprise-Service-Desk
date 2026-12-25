import { Logger, type INestApplication } from '@nestjs/common';
import type { OpenRequests } from './open-requests';

export const FINISH_REQUESTS_MS = 10_000;
export const CLOSE_APP_MS = 10_000;

const logger = new Logger('Shutdown');

export async function stopGracefully(
  app: Pick<INestApplication, 'close'>,
  requests: OpenRequests,
  limits = { finishMs: FINISH_REQUESTS_MS, closeMs: CLOSE_APP_MS },
) {
  logger.log(`Stopping: ${requests.count} open requests get to finish`);
  if (!(await requests.finish(limits.finishMs)))
    logger.warn(`Stopping with ${requests.count} requests still open`);
  let timer: NodeJS.Timeout | undefined;
  const closed = await Promise.race([
    app.close().then(() => true),
    new Promise<false>((done) => {
      timer = setTimeout(() => done(false), limits.closeMs);
    }),
  ]);
  clearTimeout(timer);
  if (closed) logger.log('Stopped');
  else logger.warn('Stopped without closing everything in time');
}

export function stopOnTerminate(
  app: Pick<INestApplication, 'close'>,
  requests: OpenRequests,
) {
  process.once('SIGTERM', () => {
    void stopGracefully(app, requests)
      .catch((error: unknown) => {
        logger.error('Shutdown failed', error);
        process.exitCode = 1;
      })
      .finally(() => process.exit());
  });
}
