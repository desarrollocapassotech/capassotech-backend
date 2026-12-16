import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors({ origin: true });
  // Los documentos de texto de la sección Documentos pueden pasar los 100 KB que acepta por
  // defecto (tablas largas, especificaciones). El tope real lo pone documentos.ts.
  app.useBodyParser('json', { limit: '2mb' });
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
