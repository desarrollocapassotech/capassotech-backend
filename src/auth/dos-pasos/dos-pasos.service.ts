import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import * as path from 'path';
import type { App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { Repository } from 'typeorm';
import {
  ClientEntity,
  CollaboratorEntity,
  UserTwoFactorEntity,
} from '../../database/entities';
import { Limitador } from '../../mcp/mcp';
import { FIREBASE_ADMIN } from '../firebase-admin.provider';
import { IdentityToolkitClient } from '../identity-toolkit.client';
import { Cifrador } from './cifrado';
import { CLAIM_DOS_PASOS_ACTIVA } from './claims';
import {
  enlaceOtpauth,
  hashCodigoRespaldo,
  nuevaClave,
  nuevosCodigosRespaldo,
  pareceCodigoRespaldo,
  verificarCodigo,
} from './totp';

export { CLAIM_DOS_PASOS_ACTIVA };

export interface SesionFirebase {
  idToken: string;
  refreshToken: string;
  expiresIn: string;
}

interface Desafio {
  uid: string;
  email: string;
  venceMs: number;
  n: string;
}

export interface EstadoDosPasos {
  activa: boolean;
  desde: string | null;
  codigosRestantes: number;
}

export type TipoCuenta = 'colaborador' | 'cliente';

const DURACION_DESAFIO_MS = 5 * 60 * 1000;
/** Postgres: la tabla todavía no existe (falta correr la migración). */
const TABLA_INEXISTENTE = '42P01';

@Injectable()
export class DosPasosService {
  private readonly logger = new Logger(DosPasosService.name);
  private readonly cifrador: Cifrador | null;
  /** Intentos de código por persona: en el login y al activar o desactivar. */
  private readonly intentos = new Limitador(6, 5 * 60 * 1000);

  constructor(
    @Inject(FIREBASE_ADMIN) private readonly firebaseApp: App,
    private readonly identityToolkit: IdentityToolkitClient,
    config: ConfigService,
    @InjectRepository(UserTwoFactorEntity)
    private readonly repo: Repository<UserTwoFactorEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    @InjectRepository(ClientEntity)
    private readonly clientes: Repository<ClientEntity>,
  ) {
    this.cifrador = this.crearCifrador(config);
  }

  /**
   * La clave del servidor: TWO_FACTOR_SECRET si está; si no, sale de la clave privada de la cuenta
   * de servicio de Firebase (que ya está en el servidor y nunca va a la base). Si se rota la cuenta
   * de servicio sin TWO_FACTOR_SECRET, hay que resetear el 2FA de quienes lo tengan.
   */
  private crearCifrador(config: ConfigService): Cifrador | null {
    const propia = config.get<string>('TWO_FACTOR_SECRET');
    if (propia) return new Cifrador(propia);
    try {
      const relativa =
        config.get<string>('FIREBASE_SERVICE_ACCOUNT_PATH') ??
        'firebase-service-account.json';
      const ruta = path.isAbsolute(relativa)
        ? relativa
        : path.join(process.cwd(), relativa);
      const cuenta = JSON.parse(readFileSync(ruta, 'utf8')) as {
        private_key?: string;
      };
      if (cuenta.private_key) return new Cifrador(cuenta.private_key);
    } catch {
      // sin cuenta de servicio legible: el 2FA queda apagado y el login sigue igual
    }
    this.logger.warn(
      'Verificación en dos pasos sin clave del servidor: no se puede activar.',
    );
    return null;
  }

  private get cifra(): Cifrador {
    if (!this.cifrador) {
      throw new ServiceUnavailableException(
        'La verificación en dos pasos no está disponible en este servidor.',
      );
    }
    return this.cifrador;
  }

  private frenar(uid: string) {
    const espera = this.intentos.permitir(uid);
    if (espera !== true) {
      throw new HttpException(
        {
          code: 'auth/too-many-requests',
          message: `Demasiados intentos. Probá de nuevo en ${Math.ceil(espera / 60)} min.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** La fila de la persona, o null. Sin la migración corrida también da null (login igual que antes). */
  private async fila(uid: string): Promise<UserTwoFactorEntity | null> {
    try {
      return await this.repo.findOneBy({ userId: uid });
    } catch (e) {
      if ((e as { code?: string })?.code === TABLA_INEXISTENTE) return null;
      throw e;
    }
  }

  async tieneActiva(uid: string): Promise<boolean> {
    const f = await this.fila(uid);
    return !!f?.enabledAt && !!f.secret;
  }

  async estado(uid: string): Promise<EstadoDosPasos> {
    const f = await this.fila(uid);
    if (!f?.enabledAt || !f.secret) {
      return { activa: false, desde: null, codigosRestantes: 0 };
    }
    return {
      activa: true,
      desde: f.enabledAt.toISOString(),
      codigosRestantes: f.backupCodes.length,
    };
  }

  /** Paso 1: clave nueva para el QR. Queda pendiente hasta confirmarla con un código. */
  async empezar(
    uid: string,
    email: string,
  ): Promise<{ clave: string; enlace: string }> {
    const cifra = this.cifra;
    const actual = await this.fila(uid);
    if (actual?.enabledAt)
      throw new BadRequestException(
        'Ya tenés la verificación en dos pasos activa.',
      );
    const clave = nuevaClave();
    await this.repo.save({
      userId: uid,
      secret: null,
      pendingSecret: cifra.cifrar(clave),
      enabledAt: null,
      backupCodes: [],
      lastUsedStep: null,
    });
    return { clave, enlace: enlaceOtpauth(clave, email || uid) };
  }

  /** Paso 2: el código de la app confirma la clave. Devuelve los códigos de respaldo y una sesión nueva. */
  async activar(
    uid: string,
    codigo: string,
  ): Promise<{ codigosRespaldo: string[]; sesion: SesionFirebase }> {
    const cifra = this.cifra;
    this.frenar(uid);
    const f = await this.fila(uid);
    if (!f?.pendingSecret || f.enabledAt) {
      throw new BadRequestException('Volvé a empezar la activación.');
    }
    const clave = cifra.descifrar(f.pendingSecret);
    const paso = verificarCodigo(clave, String(codigo ?? ''), null);
    if (paso === null)
      throw new BadRequestException({
        code: 'auth/2fa-invalid-code',
        message: 'Código incorrecto.',
      });

    const codigos = nuevosCodigosRespaldo();
    // Primero el claim: si falla, no queda activa a medias (sin claim el login directo a Firebase pasaría).
    await this.marcarClaim(uid, true);
    try {
      await this.repo.update(
        { userId: uid },
        {
          secret: f.pendingSecret,
          pendingSecret: null,
          enabledAt: new Date(),
          backupCodes: codigos.map(hashCodigoRespaldo),
          lastUsedStep: String(paso),
        },
      );
    } catch (e) {
      await this.marcarClaim(uid, false).catch(() => undefined);
      throw e;
    }
    // La sesión actual se abrió solo con contraseña: al renovarse quedaría afuera. Se da una nueva.
    const sesion = await this.sesionVerificada(uid);
    return { codigosRespaldo: codigos, sesion };
  }

  async desactivar(uid: string, codigo: string): Promise<void> {
    this.frenar(uid);
    const f = await this.filaActiva(uid);
    if (!(await this.consumirCodigo(f, codigo))) {
      throw new BadRequestException({
        code: 'auth/2fa-invalid-code',
        message: 'Código incorrecto.',
      });
    }
    await this.apagar(uid);
  }

  async nuevosCodigos(
    uid: string,
    codigo: string,
  ): Promise<{ codigosRespaldo: string[] }> {
    this.frenar(uid);
    const f = await this.filaActiva(uid);
    if (!(await this.consumirCodigo(f, codigo))) {
      throw new BadRequestException({
        code: 'auth/2fa-invalid-code',
        message: 'Código incorrecto.',
      });
    }
    const codigos = nuevosCodigosRespaldo();
    await this.repo.update(
      { userId: uid },
      { backupCodes: codigos.map(hashCodigoRespaldo) },
    );
    return { codigosRespaldo: codigos };
  }

  /** Login, contraseña bien: el paso intermedio firmado que se cambia por la sesión con el código. */
  desafio(uid: string, email: string): string {
    const datos: Desafio = {
      uid,
      email,
      venceMs: Date.now() + DURACION_DESAFIO_MS,
      n: randomBytes(8).toString('hex'),
    };
    return this.cifra.firmar(datos);
  }

  /** Login, segundo paso. Devuelve la sesión y a quién es. */
  async completarLogin(
    desafio: string,
    codigo: string,
  ): Promise<{ uid: string; email: string; sesion: SesionFirebase }> {
    const datos = this.cifra.leerFirmado<Desafio>(desafio);
    if (!datos?.uid) {
      throw new UnauthorizedException({
        code: 'auth/2fa-expired',
        message: 'Pasó mucho tiempo. Volvé a ingresar tu contraseña.',
      });
    }
    this.frenar(datos.uid);
    const f = await this.fila(datos.uid);
    if (!f?.enabledAt || !f.secret) {
      // Se la resetearon en el medio: que vuelva a entrar con la contraseña.
      throw new UnauthorizedException({
        code: 'auth/2fa-expired',
        message: 'Volvé a ingresar tu contraseña.',
      });
    }
    if (!(await this.consumirCodigo(f, codigo))) {
      throw new UnauthorizedException({
        code: 'auth/2fa-invalid-code',
        message: 'Código incorrecto.',
      });
    }
    const sesion = await this.sesionVerificada(datos.uid);
    return { uid: datos.uid, email: datos.email, sesion };
  }

  // --- Admin: ver y resetear el de otra persona (por ejemplo, si perdió el celular y los códigos) ---

  async uidDeCuenta(tipo: string, id: string): Promise<string> {
    const cuenta =
      tipo === 'colaborador'
        ? await this.colaboradores.findOneBy({ id })
        : tipo === 'cliente'
          ? await this.clientes.findOneBy({ id })
          : null;
    if (!cuenta) throw new NotFoundException('No se encontró la cuenta.');
    if (!cuenta.userId)
      throw new BadRequestException('Esta cuenta no tiene acceso al tracker.');
    return cuenta.userId;
  }

  async resetear(uid: string): Promise<void> {
    await this.apagar(uid);
  }

  // --- internos ---

  private async filaActiva(uid: string): Promise<UserTwoFactorEntity> {
    const f = await this.fila(uid);
    if (!f?.enabledAt || !f.secret)
      throw new BadRequestException(
        'No tenés la verificación en dos pasos activa.',
      );
    return f;
  }

  /**
   * Un código de la app (6 números) o uno de respaldo. Se marca como usado en la misma consulta que
   * lo valida, así dos pedidos al mismo tiempo no pueden usar el mismo código.
   */
  private async consumirCodigo(
    f: UserTwoFactorEntity,
    codigo: string,
  ): Promise<boolean> {
    const texto = String(codigo ?? '').trim();
    if (/^\d{6}$/.test(texto.replace(/\s/g, ''))) {
      const ultimo = f.lastUsedStep === null ? null : Number(f.lastUsedStep);
      const paso = verificarCodigo(
        this.cifra.descifrar(f.secret!),
        texto,
        ultimo,
      );
      if (paso === null) return false;
      const r = await this.repo
        .createQueryBuilder()
        .update(UserTwoFactorEntity)
        .set({ lastUsedStep: String(paso) })
        .where(
          'user_id = :uid AND (last_used_step IS NULL OR last_used_step < :paso)',
          { uid: f.userId, paso },
        )
        .execute();
      return (r.affected ?? 0) > 0;
    }
    if (pareceCodigoRespaldo(texto)) {
      const hash = hashCodigoRespaldo(texto);
      const r = await this.repo
        .createQueryBuilder()
        .update(UserTwoFactorEntity)
        .set({ backupCodes: () => 'array_remove(backup_codes, :hash)' })
        .where('user_id = :uid AND :hash = ANY(backup_codes)', {
          uid: f.userId,
          hash,
        })
        .execute();
      return (r.affected ?? 0) > 0;
    }
    return false;
  }

  private async apagar(uid: string): Promise<void> {
    await this.marcarClaim(uid, false);
    try {
      await this.repo.delete({ userId: uid });
    } catch (e) {
      if ((e as { code?: string })?.code !== TABLA_INEXISTENTE) throw e;
    }
  }

  private async marcarClaim(uid: string, activa: boolean): Promise<void> {
    const auth = getAuth(this.firebaseApp);
    const usuario = await auth.getUser(uid);
    const claims: Record<string, unknown> = { ...(usuario.customClaims ?? {}) };
    if (activa) claims[CLAIM_DOS_PASOS_ACTIVA] = true;
    else delete claims[CLAIM_DOS_PASOS_ACTIVA];
    await auth.setCustomUserClaims(uid, claims);
  }

  /** Una sesión de Firebase abierta con custom token: la marca de que pasó el código. */
  private async sesionVerificada(uid: string): Promise<SesionFirebase> {
    const token = await getAuth(this.firebaseApp).createCustomToken(uid, {
      dosPasos: true,
    });
    const r = await this.identityToolkit.signInWithCustomToken(token);
    return {
      idToken: r.idToken,
      refreshToken: r.refreshToken,
      expiresIn: r.expiresIn,
    };
  }
}
