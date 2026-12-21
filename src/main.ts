import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  // rawBody: el webhook de GitHub verifica la firma sobre el cuerpo tal cual llegó.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.enableCors({ origin: true });
  // Los documentos de texto de la sección Documentos pueden pasar los 100 KB que acepta por
  // defecto (tablas largas, especificaciones). El tope real lo pone documentos.ts.
  app.useBodyParser('json', { limit: '2mb' });
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
