import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Repository } from 'typeorm';
import {
  CollaboratorEntity,
  McpClientEntity,
  McpConnectionEntity,
} from '../database/entities';
import { TicketeraService, type Autor } from '../ticketera/ticketera.service';
import {
  DURACION,
  destinoDe,
  hashDe,
  nombreDeApp,
  nuevoId,
  nuevoSecreto,
  pkceValido,
  redireccionValida,
  urlDeVuelta,
} from './mcp';

/** Error de OAuth con su código estándar (RFC 6749), para responder `{ error, error_description }`. */
export class ErrorOAuth extends Error {
  constructor(
    public readonly codigo: string,
    mensaje: string,
    public readonly status = 400,
  ) {
    super(mensaje);
  }
}

export interface Tokens {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export interface Conexion {
  id: string;
  app: string;
  origen: 'claude_code' | 'claude_ai';
  usuario: string | null;
  foto: string | null;
  creada: Date;
  ultimoUso: Date | null;
}

export const ALCANCE = 'tareas';

/**
 * OAuth 2.1 del MCP: registro dinámico de apps, permiso que la persona aprueba en el tracker (con
 * su sesión de siempre), canje del código con PKCE y tokens. Cada conexión guarda a qué usuario
 * representa; el MCP aplica los mismos permisos que Tareas.
 */
@Injectable()
export class OAuthService {
  private readonly logger = new Logger(OAuthService.name);

  constructor(
    @InjectRepository(McpClientEntity)
    private readonly apps: Repository<McpClientEntity>,
    @InjectRepository(McpConnectionEntity)
    private readonly conexiones: Repository<McpConnectionEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    private readonly ticketera: TicketeraService,
    private readonly config: ConfigService,
  ) {}

  urlFrontend() {
    return (
      this.config.get<string>('FRONTEND_PUBLIC_URL') ||
      'https://tracker.capasso.tech'
    ).replace(/\/+$/, '');
  }

  // ---------- Registro de apps (RFC 7591) ----------

  async registrar(body: Record<string, unknown>) {
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    const validas = uris.map(redireccionValida);
    if (uris.length === 0 || uris.length > 10 || validas.some((u) => !u)) {
      throw new ErrorOAuth(
        'invalid_redirect_uri',
        'redirect_uris: solo claude.ai o http en localhost.',
      );
    }
    const metodo =
      typeof body.token_endpoint_auth_method === 'string'
        ? body.token_endpoint_auth_method
        : 'none';
    if (
      !['none', 'client_secret_post', 'client_secret_basic'].includes(metodo)
    ) {
      throw new ErrorOAuth(
        'invalid_client_metadata',
        'token_endpoint_auth_method no soportado.',
      );
    }
    // Limpieza: apps registradas hace más de una semana que no tienen ninguna conexión activa.
    await this.apps.query(
      `DELETE FROM tracker.mcp_clients c
        WHERE c.created_at < now() - interval '7 days'
          AND NOT EXISTS (SELECT 1 FROM tracker.mcp_connections x
                           WHERE x.client_id = c.id AND x.status = 'activa')`,
    );
    const app = new McpClientEntity();
    app.id = nuevoId();
    app.name = nombreDeApp(body.client_name);
    app.redirectUris = validas as string[];
    const secreto = metodo === 'none' ? null : nuevoSecreto();
    app.secretHash = secreto ? hashDe(secreto) : null;
    await this.apps.insert(app);
    return {
      client_id: app.id,
      ...(secreto
        ? { client_secret: secreto, client_secret_expires_at: 0 }
        : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: app.name,
      redirect_uris: app.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: metodo,
      scope: ALCANCE,
    };
  }

  // ---------- Pedido de permiso ----------

  /**
   * Valida el pedido de la app y lo deja pendiente. Devuelve adónde mandar al navegador: la
   * pantalla del tracker donde la persona aprueba, o de vuelta a la app con el error.
   * Si la app o su redirección no son válidas, tira ErrorOAuth (no se redirige a ningún lado).
   */
  async pedirPermiso(q: Record<string, unknown>): Promise<string> {
    const clientId = typeof q.client_id === 'string' ? q.client_id : '';
    const app = clientId ? await this.apps.findOneBy({ id: clientId }) : null;
    if (!app)
      throw new ErrorOAuth(
        'invalid_client',
        'App desconocida. Volvé a conectar desde Claude.',
      );
    const redirect =
      typeof q.redirect_uri === 'string'
        ? q.redirect_uri
        : app.redirectUris.length === 1
          ? app.redirectUris[0]
          : '';
    // Doble chequeo: la registrada y que siga siendo un destino permitido (Claude o localhost).
    if (!app.redirectUris.includes(redirect) || !redireccionValida(redirect)) {
      throw new ErrorOAuth(
        'invalid_request',
        'La dirección de vuelta no es la registrada.',
      );
    }
    const state = typeof q.state === 'string' ? q.state.slice(0, 500) : null;
    const error = (codigo: string, desc: string) =>
      urlDeVuelta(redirect, { error: codigo, error_description: desc, state });
    if (q.response_type !== 'code') {
      return error('unsupported_response_type', 'Solo response_type=code.');
    }
    if (
      typeof q.code_challenge !== 'string' ||
      q.code_challenge_method !== 'S256'
    ) {
      return error('invalid_request', 'Falta PKCE (code_challenge con S256).');
    }
    // Limpieza de pedidos que nadie aprobó.
    await this.conexiones.delete({
      status: 'pendiente',
      createdAt: LessThan(new Date(Date.now() - 24 * 60 * 60 * 1000)),
    });
    const c = new McpConnectionEntity();
    c.id = nuevoId();
    c.clientId = app.id;
    c.clientName = app.name;
    c.redirectUri = redirect;
    c.codeChallenge = q.code_challenge.slice(0, 200);
    c.state = state;
    c.status = 'pendiente';
    await this.conexiones.insert(c);
    return `${this.urlFrontend()}/conectar-claude?solicitud=${encodeURIComponent(c.id)}`;
  }

  /** Para la pantalla de permiso del tracker: qué app pide y si el pedido sigue vigente. */
  async solicitud(id: string, autor: Autor) {
    const c = await this.pendiente(id);
    const a = await this.ticketera.acceso(autor);
    return {
      app: c.clientName,
      usuario: a.nombre,
      destino: destinoDe(c.redirectUri),
    };
  }

  /** La persona aprobó: la conexión queda a su nombre y la app recibe un código de un solo uso. */
  async aprobar(id: string, autor: Autor): Promise<{ redirect: string }> {
    const c = await this.pendiente(id);
    // Solo quien entra a Tareas puede conectar Claude (tira 403 si no).
    const a = await this.ticketera.acceso(autor);
    const codigo = nuevoSecreto();
    c.userUid = autor.uid;
    c.userEmail = autor.email;
    c.userName = a.nombre;
    c.codeHash = hashDe(codigo);
    c.codeExpiresAt = new Date(Date.now() + DURACION.codigoMs);
    c.approvedAt = new Date();
    await this.conexiones.save(c);
    return {
      redirect: urlDeVuelta(c.redirectUri, { code: codigo, state: c.state }),
    };
  }

  async rechazar(id: string): Promise<{ redirect: string }> {
    const c = await this.pendiente(id);
    await this.conexiones.delete({ id: c.id });
    return {
      redirect: urlDeVuelta(c.redirectUri, {
        error: 'access_denied',
        error_description: 'La persona no dio permiso.',
        state: c.state,
      }),
    };
  }

  private async pendiente(id: string) {
    const c = await this.conexiones.findOneBy({
      id,
      status: 'pendiente',
      codeHash: IsNull(),
    });
    if (!c || Date.now() - c.createdAt.getTime() > DURACION.solicitudMs) {
      throw new NotFoundException(
        'El pedido de conexión venció o ya se usó. Volvé a conectar desde Claude.',
      );
    }
    return c;
  }

  // ---------- Tokens ----------

  async token(body: Record<string, unknown>, basic?: string): Promise<Tokens> {
    const { clientId, secreto } = this.credenciales(body, basic);
    const app = clientId ? await this.apps.findOneBy({ id: clientId }) : null;
    if (!app) throw new ErrorOAuth('invalid_client', 'App desconocida.', 401);
    if (app.secretHash && (!secreto || hashDe(secreto) !== app.secretHash)) {
      throw new ErrorOAuth('invalid_client', 'Secreto inválido.', 401);
    }
    if (body.grant_type === 'authorization_code')
      return this.canjear(app, body);
    if (body.grant_type === 'refresh_token') return this.renovar(app, body);
    throw new ErrorOAuth('unsupported_grant_type', 'grant_type no soportado.');
  }

  private credenciales(body: Record<string, unknown>, basic?: string) {
    if (basic?.startsWith('Basic ')) {
      const [id, secreto] = Buffer.from(basic.slice(6), 'base64')
        .toString('utf8')
        .split(':')
        .map((x) => decodeURIComponent(x ?? ''));
      return { clientId: id, secreto };
    }
    return {
      clientId: typeof body.client_id === 'string' ? body.client_id : '',
      secreto:
        typeof body.client_secret === 'string' ? body.client_secret : undefined,
    };
  }

  private async canjear(app: McpClientEntity, body: Record<string, unknown>) {
    const codigo = typeof body.code === 'string' ? body.code : '';
    const c = codigo
      ? await this.conexiones.findOneBy({
          codeHash: hashDe(codigo),
          clientId: app.id,
        })
      : null;
    if (
      !c ||
      c.status !== 'pendiente' ||
      !c.codeExpiresAt ||
      c.codeExpiresAt.getTime() < Date.now() ||
      (body.redirect_uri !== undefined && body.redirect_uri !== c.redirectUri)
    ) {
      throw new ErrorOAuth('invalid_grant', 'Código inválido o vencido.');
    }
    if (!pkceValido(body.code_verifier, c.codeChallenge)) {
      throw new ErrorOAuth('invalid_grant', 'code_verifier no coincide.');
    }
    // De un solo uso: se borra el código al canjearlo.
    c.codeHash = null;
    c.codeExpiresAt = null;
    c.status = 'activa';
    return this.emitir(c);
  }

  private async renovar(app: McpClientEntity, body: Record<string, unknown>) {
    const refresh =
      typeof body.refresh_token === 'string' ? body.refresh_token : '';
    const c = refresh
      ? await this.conexiones.findOneBy({
          refreshHash: hashDe(refresh),
          clientId: app.id,
        })
      : null;
    if (!c || c.status !== 'activa' || this.sinUso(c)) {
      throw new ErrorOAuth(
        'invalid_grant',
        'La conexión venció o fue revocada. Volvé a conectar.',
      );
    }
    return this.emitir(c);
  }

  /** Nuevo token de acceso y de renovación (el anterior deja de servir). */
  private async emitir(c: McpConnectionEntity): Promise<Tokens> {
    const acceso = nuevoSecreto();
    const refresh = nuevoSecreto();
    c.accessHash = hashDe(acceso);
    c.accessExpiresAt = new Date(Date.now() + DURACION.accesoSeg * 1000);
    c.refreshHash = hashDe(refresh);
    c.lastUsedAt = new Date();
    await this.conexiones.save(c);
    return {
      access_token: acceso,
      token_type: 'Bearer',
      expires_in: DURACION.accesoSeg,
      refresh_token: refresh,
      scope: ALCANCE,
    };
  }

  private sinUso(c: McpConnectionEntity) {
    const ultimo = (c.lastUsedAt ?? c.approvedAt ?? c.createdAt).getTime();
    return Date.now() - ultimo > DURACION.sinUsoMs;
  }

  /**
   * El usuario de un token de acceso, o null si no sirve. Si la persona ya no está activa en el
   * tracker, la conexión se revoca.
   */
  async autorDelToken(token: string): Promise<Autor | null> {
    if (!token) return null;
    const c = await this.conexiones.findOneBy({ accessHash: hashDe(token) });
    if (
      !c ||
      c.status !== 'activa' ||
      !c.userUid ||
      !c.accessExpiresAt ||
      c.accessExpiresAt.getTime() < Date.now()
    ) {
      return null;
    }
    const colaborador = await this.colaboradores.findOne({
      where: { userId: c.userUid },
      select: { id: true, active: true },
    });
    if (colaborador && !colaborador.active) {
      await this.revocarConexion(c);
      return null;
    }
    // Último uso, a lo sumo una vez cada 10 minutos (para no escribir en cada llamada).
    if (!c.lastUsedAt || Date.now() - c.lastUsedAt.getTime() > 10 * 60 * 1000) {
      this.conexiones
        .update({ id: c.id }, { lastUsedAt: new Date() })
        .catch((e: unknown) =>
          this.logger.warn(`MCP: ${(e as Error).message}`),
        );
    }
    return { uid: c.userUid, email: c.userEmail ?? '' };
  }

  // ---------- Conexiones (pantalla del tracker) ----------

  /** Las conexiones activas del propio usuario (su perfil). */
  async mias(autor: Autor): Promise<Conexion[]> {
    const filas = await this.conexiones.find({
      where: { status: 'activa', userUid: autor.uid },
      order: { lastUsedAt: { direction: 'DESC', nulls: 'LAST' } },
      take: 50,
    });
    return filas.map((c) => ({
      id: c.id,
      app: c.clientName,
      origen: destinoDe(c.redirectUri).startsWith('Claude Code')
        ? 'claude_code'
        : 'claude_ai',
      usuario: c.userName,
      foto: null,
      creada: c.approvedAt ?? c.createdAt,
      ultimoUso: c.lastUsedAt,
    }));
  }

  /** Todas las conexiones activas, solo para el admin (tarjeta de solo lectura del panel). */
  async listar(autor: Autor): Promise<Conexion[]> {
    if (!(await this.esAdmin(autor))) {
      throw new ForbiddenException(
        'Solo el admin ve las conexiones con Claude.',
      );
    }
    const filas = await this.conexiones.find({
      where: { status: 'activa' },
      order: { lastUsedAt: { direction: 'DESC', nulls: 'LAST' } },
      take: 500,
    });
    const uids = [
      ...new Set(filas.map((c) => c.userUid).filter((x): x is string => !!x)),
    ];
    const personas = uids.length
      ? await this.colaboradores.find({
          where: { userId: In(uids) },
          select: { userId: true, name: true, profileImageUrl: true },
        })
      : [];
    const porUid = new Map(personas.map((p) => [p.userId, p]));
    return filas.map((c) => {
      const p = c.userUid ? porUid.get(c.userUid) : undefined;
      return {
        id: c.id,
        app: c.clientName,
        origen: destinoDe(c.redirectUri).startsWith('Claude Code')
          ? 'claude_code'
          : 'claude_ai',
        usuario: p?.name ?? c.userName,
        foto: p?.profileImageUrl ?? null,
        creada: c.approvedAt ?? c.createdAt,
        ultimoUso: c.lastUsedAt,
      };
    });
  }

  /** Revoca una conexión propia (o cualquiera, si es admin). Claude deja de poder usarla al toque. */
  async revocar(id: string, autor: Autor): Promise<void> {
    const c = await this.conexiones.findOneBy({ id, status: 'activa' });
    if (!c) throw new NotFoundException('Conexión no encontrada.');
    if (c.userUid !== autor.uid && !(await this.esAdmin(autor))) {
      throw new ForbiddenException('Solo podés revocar tus conexiones.');
    }
    await this.revocarConexion(c);
  }

  private async revocarConexion(c: McpConnectionEntity) {
    await this.conexiones.update(
      { id: c.id },
      {
        status: 'revocada',
        revokedAt: new Date(),
        accessHash: null,
        refreshHash: null,
        codeHash: null,
      },
    );
  }

  private async esAdmin(autor: Autor) {
    try {
      return (await this.ticketera.acceso(autor)).esAdmin;
    } catch {
      return false;
    }
  }
}
