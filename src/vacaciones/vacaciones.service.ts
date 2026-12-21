import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, IsNull, MoreThanOrEqual, Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service';
import {
  enviarAUnoPorUno,
  mailsPorColaborador,
} from '../common/collaborator-emails';
import { ResendService } from '../common/resend.service';
import {
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectEntity,
  UserRole,
  VacacionesEntity,
} from '../database/entities';
import { todayInArgentina } from '../birthday-reminders/birthday-reminders.dates';
import {
  DIAS_AVISO_PREVIO,
  diasEntre,
  esFechaValida,
  seSuperponen,
  sumarDias,
} from './vacaciones';
import { asuntoAviso, htmlAviso, type TipoAviso } from './vacaciones.template';

export interface Usuario {
  uid: string;
  email: string;
}

export interface DatosVacaciones {
  desde?: unknown;
  hasta?: unknown;
  nota?: unknown;
  /** Solo admin: para cargarle vacaciones a otro colaborador. */
  collaboratorId?: unknown;
}

export interface Vacaciones {
  id: string;
  collaboratorId: string;
  nombre: string;
  desde: string;
  hasta: string;
  nota: string | null;
  createdAt: Date;
  /** Las puede borrar quien pregunta: son suyas o es admin. */
  puedeEliminar: boolean;
}

export interface ResultadoCarga {
  vacaciones: Vacaciones;
  /** A cuántos compañeros les salió el aviso. */
  avisados: number;
}

const MAX_NOTA = 500;
const MAX_DIAS = 90;

// Vacaciones de los colaboradores. Cada uno carga las suyas; admin, las de cualquiera.
//
// Al cargarlas (y al cancelarlas, si no terminaron) se le avisa por mail a su equipo: los
// colaboradores activos que comparten con la persona algún proyecto activo (PM o integrante).
// Además, un cron diario manda el recordatorio una semana antes del inicio. Si se cargan con
// 7 días o menos de anticipación, el aviso de la carga hace de recordatorio y no se manda otro.
//
// Los mails salen solo desde producción, igual que los cumpleaños: QA tiene una copia de la base
// de producción y les escribiría a las mismas personas. Se decide con VACACIONES_AVISOS_ENABLED
// ('true'/'false') o, si no está, con la rama que despliega Render (RENDER_GIT_BRANCH === 'main').
@Injectable()
export class VacacionesService {
  private readonly logger = new Logger(VacacionesService.name);
  private corriendo = false;

  constructor(
    @InjectRepository(VacacionesEntity)
    private readonly vacaciones: Repository<VacacionesEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    @InjectRepository(ProjectCollaboratorEntity)
    private readonly asignaciones: Repository<ProjectCollaboratorEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    private readonly auth: AuthService,
    private readonly resend: ResendService,
    private readonly config: ConfigService,
  ) {}

  avisosActivos(): boolean {
    const flag = this.config.get<string>('VACACIONES_AVISOS_ENABLED');
    if (flag !== undefined && flag !== '') return flag.toLowerCase() === 'true';
    return this.config.get<string>('RENDER_GIT_BRANCH') === 'main';
  }

  /** Las vacaciones propias, de la más nueva a la más vieja. */
  async mias(u: Usuario): Promise<Vacaciones[]> {
    const yo = await this.colaboradorDe(u);
    if (!yo) return [];
    const lista = await this.vacaciones.find({
      where: { collaboratorId: yo.id },
      order: { desde: 'DESC' },
    });
    return lista.map((v) => this.vista(v, yo.name, true));
  }

  /**
   * Las vacaciones que no terminaron de los compañeros de equipo (admin y contable: de todos), de la
   * más próxima a la más lejana. No incluye las propias.
   */
  async delEquipo(u: Usuario, ahora = new Date()): Promise<Vacaciones[]> {
    const [roles, yo] = await Promise.all([
      this.roles(u),
      this.colaboradorDe(u),
    ]);
    const todos =
      roles.includes(UserRole.ADMIN) || roles.includes(UserRole.CONTABLE);
    const ids = todos
      ? null
      : yo
        ? (await this.equipo(yo.id)).companeros.map((c) => c.id)
        : [];
    if (ids && ids.length === 0) return [];

    const hoy = todayInArgentina(ahora);
    const lista = await this.vacaciones.find({
      where: {
        hasta: MoreThanOrEqual(hoy),
        ...(ids ? { collaboratorId: In(ids) } : {}),
      },
      order: { desde: 'ASC' },
    });
    const otras = lista.filter((v) => v.collaboratorId !== yo?.id);
    const nombres = await this.nombres(otras.map((v) => v.collaboratorId));
    const esAdmin = roles.includes(UserRole.ADMIN);
    return otras.map((v) =>
      this.vista(v, nombres.get(v.collaboratorId) ?? 'Colaborador', esAdmin),
    );
  }

  async crear(
    u: Usuario,
    datos: DatosVacaciones,
    ahora = new Date(),
  ): Promise<ResultadoCarga> {
    const { desde, hasta, nota } = this.validar(datos);
    const roles = await this.roles(u);
    const colaborador = await this.destinatario(u, roles, datos.collaboratorId);

    const existentes = await this.vacaciones.find({
      where: { collaboratorId: colaborador.id },
    });
    const choca = existentes.find((v) => seSuperponen(v, { desde, hasta }));
    if (choca) {
      throw new BadRequestException(
        `Ya hay vacaciones cargadas que se superponen (del ${choca.desde.split('-').reverse().join('/')} al ${choca.hasta.split('-').reverse().join('/')}).`,
      );
    }

    // Si faltan 7 días o menos, el aviso de la carga ya es el recordatorio.
    const hoy = todayInArgentina(ahora);
    const avisoPrevioAt =
      diasEntre(hoy, desde) <= DIAS_AVISO_PREVIO ? ahora : null;
    const guardadas = await this.vacaciones.save(
      this.vacaciones.create({
        collaboratorId: colaborador.id,
        desde,
        hasta,
        nota,
        creadoPorUid: u.uid,
        avisoPrevioAt,
      }),
    );

    // Unas vacaciones que ya pasaron (cargadas a modo de registro) no se avisan.
    const avisados =
      hasta >= hoy
        ? (await this.avisar('cargadas', guardadas, colaborador)).destinatarios
        : 0;
    return {
      vacaciones: this.vista(guardadas, colaborador.name, true),
      avisados,
    };
  }

  async eliminar(
    u: Usuario,
    id: string,
    ahora = new Date(),
  ): Promise<{ avisados: number }> {
    const v = await this.vacaciones.findOneBy({ id });
    if (!v) throw new NotFoundException('Esas vacaciones ya no existen.');
    const [roles, yo] = await Promise.all([
      this.roles(u),
      this.colaboradorDe(u),
    ]);
    if (v.collaboratorId !== yo?.id && !roles.includes(UserRole.ADMIN)) {
      throw new ForbiddenException('Solo podés borrar tus propias vacaciones.');
    }
    await this.vacaciones.delete({ id });

    // Solo se avisa si el equipo ya se había enterado y todavía no terminaron.
    const hoy = todayInArgentina(ahora);
    if (v.hasta < hoy) return { avisados: 0 };
    const colaborador = await this.colaboradores.findOneBy({
      id: v.collaboratorId,
    });
    if (!colaborador) return { avisados: 0 };
    return {
      avisados: (await this.avisar('canceladas', v, colaborador)).destinatarios,
    };
  }

  /** Todos los días a las 9: recordatorio al equipo de las vacaciones que empiezan en una semana. */
  @Cron('0 9 * * *', {
    name: 'vacaciones-semana-previa',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  async avisarProximas(
    ahora: Date = new Date(),
  ): Promise<{ enviados: number }> {
    if (!this.avisosActivos() || this.corriendo) return { enviados: 0 };
    this.corriendo = true;
    try {
      const hoy = todayInArgentina(ahora);
      // Hasta 7 días: si el cron no corrió algún día (deploy, caída), sale al siguiente.
      const proximas = await this.vacaciones.find({
        where: {
          desde: Between(sumarDias(hoy, 1), sumarDias(hoy, DIAS_AVISO_PREVIO)),
          avisoPrevioAt: IsNull(),
        },
      });
      let enviados = 0;
      for (const v of proximas) {
        // Se reserva antes de mandar (el UPDATE condicional hace de lock si hay dos instancias).
        const reserva = await this.vacaciones.update(
          { id: v.id, avisoPrevioAt: IsNull() },
          { avisoPrevioAt: ahora },
        );
        if (!reserva.affected) continue;
        const colaborador = await this.colaboradores.findOneBy({
          id: v.collaboratorId,
        });
        const salio = colaborador?.active
          ? await (
              await this.avisar('semana-previa', v, colaborador)
            ).enviado
          : false;
        if (salio) enviados += 1;
        else if (colaborador?.active)
          await this.vacaciones.update({ id: v.id }, { avisoPrevioAt: null });
      }
      return { enviados };
    } catch (error) {
      this.logger.error(
        `No se pudieron revisar las vacaciones próximas: ${(error as Error).message}`,
      );
      return { enviados: 0 };
    } finally {
      this.corriendo = false;
    }
  }

  /**
   * Arma el aviso para cada compañero (un mail por persona, así nadie ve los mails personales de los
   * demás). Devuelve a cuántos se les manda y `enviado`, que se resuelve cuando terminaron de salir
   * (true si salió al menos uno). Al cargar o cancelar no se espera: con la pausa entre mails, un
   * equipo grande demoraría la respuesta varios segundos.
   */
  private async avisar(
    tipo: TipoAviso,
    v: VacacionesEntity,
    colaborador: CollaboratorEntity,
  ): Promise<{ destinatarios: number; enviado: Promise<boolean> }> {
    const nada = { destinatarios: 0, enviado: Promise.resolve(false) };
    if (!this.avisosActivos()) return nada;
    try {
      const { companeros, proyectos } = await this.equipo(colaborador.id);
      const grupos = mailsPorColaborador(companeros);
      if (grupos.length === 0) {
        this.logger.warn(
          `Vacaciones de ${colaborador.name}: no tiene compañeros de equipo con email; no se avisa.`,
        );
        return nada;
      }
      const datos = {
        nombre: colaborador.name,
        desde: v.desde,
        hasta: v.hasta,
        nota: v.nota,
        proyectos,
        enlace: `${this.urlFrontend()}/vacaciones`,
      };
      const enviado = enviarAUnoPorUno(this.resend, grupos, {
        subject: asuntoAviso(tipo, datos),
        html: htmlAviso(tipo, datos),
      }).catch((error: Error) => {
        this.logger.error(
          `No se pudo avisar de las vacaciones de ${colaborador.name}: ${error.message}`,
        );
        return false;
      });
      return { destinatarios: grupos.length, enviado };
    } catch (error) {
      this.logger.error(
        `No se pudo avisar de las vacaciones de ${colaborador.name}: ${(error as Error).message}`,
      );
      return nada;
    }
  }

  /**
   * El equipo de un colaborador: los otros colaboradores activos asignados (PM o integrante) a
   * alguno de sus proyectos activos, y los nombres de esos proyectos.
   */
  private async equipo(
    collaboratorId: string,
  ): Promise<{ companeros: CollaboratorEntity[]; proyectos: string[] }> {
    const propias = await this.asignaciones.find({ where: { collaboratorId } });
    const ids = [...new Set(propias.map((a) => a.projectId))];
    if (ids.length === 0) return { companeros: [], proyectos: [] };
    const activos = await this.proyectos.find({
      where: { id: In(ids), active: true },
    });
    if (activos.length === 0) return { companeros: [], proyectos: [] };

    const otras = await this.asignaciones.find({
      where: { projectId: In(activos.map((p) => p.id)) },
    });
    const companeroIds = [
      ...new Set(
        otras
          .map((a) => a.collaboratorId)
          .filter((id) => id !== collaboratorId),
      ),
    ];
    const companeros = companeroIds.length
      ? await this.colaboradores.find({
          where: { id: In(companeroIds), active: true },
          order: { name: 'ASC' },
        })
      : [];
    return {
      companeros,
      proyectos: activos
        .map((p) => p.name)
        .sort((a, b) => a.localeCompare(b, 'es')),
    };
  }

  private validar(datos: DatosVacaciones): {
    desde: string;
    hasta: string;
    nota: string | null;
  } {
    const { desde, hasta } = datos;
    if (!esFechaValida(desde) || !esFechaValida(hasta)) {
      throw new BadRequestException(
        'Indicá desde y hasta qué día son las vacaciones.',
      );
    }
    if (hasta < desde)
      throw new BadRequestException(
        'La fecha de fin no puede ser anterior a la de inicio.',
      );
    if (diasEntre(desde, hasta) + 1 > MAX_DIAS) {
      throw new BadRequestException(
        `Las vacaciones no pueden durar más de ${MAX_DIAS} días seguidos.`,
      );
    }
    const nota = typeof datos.nota === 'string' ? datos.nota.trim() : '';
    if (nota.length > MAX_NOTA)
      throw new BadRequestException(
        `La nota no puede tener más de ${MAX_NOTA} caracteres.`,
      );
    return { desde, hasta, nota: nota || null };
  }

  /** A quién se le cargan: a uno mismo o, si es admin y lo pide, a otro colaborador. */
  private async destinatario(
    u: Usuario,
    roles: UserRole[],
    collaboratorId: unknown,
  ): Promise<CollaboratorEntity> {
    const yo = await this.colaboradorDe(u);
    if (
      typeof collaboratorId === 'string' &&
      collaboratorId &&
      collaboratorId !== yo?.id
    ) {
      if (!roles.includes(UserRole.ADMIN)) {
        throw new ForbiddenException(
          'Solo un admin puede cargarle vacaciones a otra persona.',
        );
      }
      const otro = await this.colaboradores.findOneBy({ id: collaboratorId });
      if (!otro) throw new NotFoundException('No se encontró el colaborador.');
      return otro;
    }
    if (!yo)
      throw new BadRequestException(
        'Tu usuario no está asociado a un colaborador.',
      );
    return yo;
  }

  private async colaboradorDe(u: Usuario): Promise<CollaboratorEntity | null> {
    return this.colaboradores.findOneBy({ userId: u.uid });
  }

  private async roles(u: Usuario): Promise<UserRole[]> {
    return (await this.auth.getProfile(u.uid, u.email)).roles;
  }

  private async nombres(ids: string[]): Promise<Map<string, string>> {
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) return new Map();
    const lista = await this.colaboradores.find({ where: { id: In(unicos) } });
    return new Map(lista.map((c) => [c.id, c.name]));
  }

  private vista(
    v: VacacionesEntity,
    nombre: string,
    puedeEliminar: boolean,
  ): Vacaciones {
    return {
      id: v.id,
      collaboratorId: v.collaboratorId,
      nombre,
      desde: v.desde,
      hasta: v.hasta,
      nota: v.nota,
      createdAt: v.createdAt,
      puedeEliminar,
    };
  }

  private urlFrontend(): string {
    return (
      this.config.get<string>('FRONTEND_PUBLIC_URL') ||
      'https://tracker.capasso.tech'
    ).replace(/\/+$/, '');
  }
}
