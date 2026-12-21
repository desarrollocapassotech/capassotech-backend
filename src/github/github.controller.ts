import {
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Post,
  Req,
  ServiceUnavailableException,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { firmaValida } from './github';
import { GithubService } from './github.service';

/**
 * Webhook de GitHub (sin login: lo autentica la firma con GITHUB_WEBHOOK_SECRET). Se configura en
 * la organización o en cada repo: URL <backend>/github/webhook, content type application/json,
 * eventos "Pushes" y "Pull requests".
 */
@Controller('github')
export class GithubController {
  constructor(private readonly github: GithubService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-github-event') tipo: string | undefined,
    @Headers('x-hub-signature-256') firma: string | undefined,
  ) {
    const secreto = process.env.GITHUB_WEBHOOK_SECRET ?? '';
    if (!secreto)
      throw new ServiceUnavailableException('Falta GITHUB_WEBHOOK_SECRET.');
    if (!req.rawBody || !firmaValida(secreto, req.rawBody, firma)) {
      throw new ForbiddenException('Firma inválida.');
    }
    return this.github.recibir(tipo, req.body);
  }
}
