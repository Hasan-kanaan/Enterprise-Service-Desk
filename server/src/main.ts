import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { checkAiModels } from './ai/ai-models';
import { AppModule } from './app.module';
import { configureHttpSecurity } from './security/http-security';
import { initialSetupSecret } from './security/security.config';
import { mfaKey } from './auth/mfa/mfa-crypto';
import { createLogger } from './observability/json-logger';
import { stopOnTerminate } from './observability/graceful-stop';
import { Metrics, metricsPort } from './observability/metrics';
import { OpenRequests } from './observability/open-requests';

const KEEP_ALIVE_MS = 65_000;

async function bootstrap() {
  initialSetupSecret();
  mfaKey();
  checkAiModels();
  const port = metricsPort();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: createLogger(),
  });
  const server = app.getHttpServer();
  const requests = new OpenRequests(server);
  if (port) {
    const metrics = new Metrics(requests);
    app.use(metrics.measure);
    metrics.serve(port);
  }
  configureHttpSecurity(app);
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  stopOnTerminate(app, requests);

  await app.listen(process.env.PORT ?? 8000);
}
void bootstrap();
