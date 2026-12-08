import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureHttpSecurity } from './security/http-security';
import { initialSetupSecret } from './security/security.config';
import { createLogger } from './observability/json-logger';

async function bootstrap() {
  initialSetupSecret();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: createLogger(),
  });
  configureHttpSecurity(app);

  await app.listen(process.env.PORT ?? 8000);
}
void bootstrap();
