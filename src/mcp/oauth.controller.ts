import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { Limitador } from './mcp';
import { ALCANCE, ErrorOAuth, OAuthService } from './oauth.service';

type Usuario = AuthenticatedRequest['user'];

/** URL pública del backend: BACKEND_PUBLIC_URL, o la del pedido (Render pasa x-forwarded-proto). */
export function urlBase(req: Request): string {
  const env = process.env.BACKEND_PUBLIC_URL;
  if (env) return env.replace(/\/+$/, '');
  const proto =
    String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      .trim() || req.protocol;
  const host =
    String(req.headers['x-forwarded-host'] ?? '')
      .split(',')[0]
      .trim() || req.headers.host;
  return `${proto}://${host}`;
}

/** Pedidos públicos del OAuth por IP: registro de apps, permiso y tokens. */
const limites = {
  registro: new Limitador(10, 60 * 60 * 1000),
  permiso: new Limitador(30, 60 * 1000),
  token: new Limitador(60, 60 * 1000),
};

function ipDe(req: Request): string {
  return (
    String(req.headers['x-forwarded-for'] ?? '')
      .split(',')[0]
      .trim() ||
    req.ip ||
    'sin-ip'
  );
}

/** Corta con 429 si la IP pasó el límite; devuelve true si cortó. */
function frenar(limite: Limitador, req: Request, res: Response): boolean {
  const espera = limite.permitir(ipDe(req));
  if (espera === true) return false;
  res
    .status(429)
    .setHeader('Retry-After', String(espera))
    .json({ error: 'slow_down', error_description: 'Demasiados pedidos.' });
  return true;
}

function responderError(res: Response, e: unknown) {
  if (e instanceof ErrorOAuth) {
    res
      .status(e.status)
      .setHeader('Cache-Control', 'no-store')
      .json({ error: e.codigo, error_description: e.message });
    return;
  }
  throw e;
}

/**
 * Lo público del OAuth del MCP: metadatos (.well-known), registro de apps, pedido de permiso y
 * tokens. Claude Code y claude.ai lo recorren solos al conectar `<backend>/mcp`.
 */
@Controller()
export class OAuthController {
  constructor(private readonly oauth: OAuthService) {}

  @Get([
    '.well-known/oauth-protected-resource',
    '.well-known/oauth-protected-resource/mcp',
  ])
  recurso(@Req() req: Request) {
    const base = urlBase(req);
    return {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ['header'],
      scopes_supported: [ALCANCE],
      resource_name: 'Tracker CapassoTech',
    };
  }

  @Get([
    '.well-known/oauth-authorization-server',
    '.well-known/oauth-authorization-server/mcp',
    '.well-known/openid-configuration',
  ])
  servidor(@Req() req: Request) {
    const base = urlBase(req);
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [
        'none',
        'client_secret_post',
        'client_secret_basic',
      ],
      scopes_supported: [ALCANCE],
    };
  }

  @Post('oauth/register')
  async registrar(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (frenar(limites.registro, req, res)) return;
    try {
      res.status(201).json(await this.oauth.registrar(body ?? {}));
    } catch (e) {
      responderError(res, e);
    }
  }

  @Get('oauth/authorize')
  async autorizar(
    @Query() q: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (frenar(limites.permiso, req, res)) return;
    try {
      res.redirect(302, await this.oauth.pedirPermiso(q));
    } catch (e) {
      if (!(e instanceof ErrorOAuth)) throw e;
      // App o dirección de vuelta inválidas: no se redirige, se muestra el error.
      res
        .status(400)
        .type('text/plain; charset=utf-8')
        .send(`No se pudo conectar Claude con el tracker: ${e.message}`);
    }
  }

  @Post('oauth/token')
  @HttpCode(200)
  async token(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') basic: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (frenar(limites.token, req, res)) return;
    try {
      const tokens = await this.oauth.token(body ?? {}, basic);
      res.setHeader('Cache-Control', 'no-store');
      res.json(tokens);
    } catch (e) {
      responderError(res, e);
    }
  }
}

/**
 * Lo que usa el tracker (con la sesión de siempre): la pantalla de permiso y la lista de
 * conexiones con Claude, para revocarlas.
 */
@UseGuards(FirebaseAuthGuard)
@Controller('mcp-conexiones')
export class ConexionesController {
  constructor(private readonly oauth: OAuthService) {}

  /** Las del propio usuario (cualquiera con sesión). */
  @Get('mias')
  mias(@CurrentUser() u: Usuario) {
    return this.oauth.mias(u);
  }

  /** Solo admin: todas las conexiones activas. */
  @Get()
  listar(@CurrentUser() u: Usuario) {
    return this.oauth.listar(u);
  }

  @Get('solicitud/:id')
  solicitud(@Param('id') id: string, @CurrentUser() u: Usuario) {
    return this.oauth.solicitud(id, u);
  }

  @Post('solicitud/:id/aprobar')
  @HttpCode(200)
  aprobar(@Param('id') id: string, @CurrentUser() u: Usuario) {
    return this.oauth.aprobar(id, u);
  }

  @Post('solicitud/:id/rechazar')
  @HttpCode(200)
  rechazar(@Param('id') id: string) {
    return this.oauth.rechazar(id);
  }

  @Post(':id/revocar')
  @HttpCode(204)
  async revocar(@Param('id') id: string, @CurrentUser() u: Usuario) {
    await this.oauth.revocar(id, u);
  }
}
