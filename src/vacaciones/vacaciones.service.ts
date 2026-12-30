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
import {
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import {
  enviarAUnoPorUno,
  mailsDeColaborador,
  mailsPorColaborador,
} from '../common/collaborator-emails';
import { ResendService } from '../common/resend.service';
import {
  ClientFunctionalAnalystEntity,
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectEntity,
  UserRole,
  VacationEntity,
} from '../database/entities';
import {
  DIAS_AVISO_PREVIO,
  diasEntre,
  esFechaValida,
  hoyEnArgentina,
  sePisan,
  sumarDias,
} from './vacaciones.fechas';
import {
  asuntoDelAviso,
  htmlDelAviso,
  type TipoDeAviso,
} from './vacaciones.template';

export interface NuevaVacacionDto {
  desde?: unknown;
  hasta?: unknown;
  nota?: unknown;
  /** Ids de colaboradores a los que avisar. Sin esto, a su equipo. */
  avisarA?: unknown;
}

export interface VacacionDto {
  id: string;
  colaboradorId: string;
  colaboradorNombre: string;
  desde: string;
  hasta: string;
  nota: string | null;
  mia: boolean;
}

/** Alguien del equipo, tal como se le muestra a quien carga sus vacaciones. */
export interface CompaneroDto {
  id: string;
  nombre: string;
  profileImageUrl: string | null;
  /** Los proyectos activos que comparten. */
  proyectos: string[];
  /** Si tiene un email cargado: sin él no le llega el aviso. */
  tieneEmail: boolean;
}

/** Vacaciones de alguien del equipo que está de vacaciones o sale en los próximos días. */
export interface AvisoDeVacacionDto {
  id: string;
  colaboradorId: string;
  colaboradorNombre: string;
  profileImageUrl: string | null;
  desde: string;
  hasta: string;
}

export interface Requester {
  uid: string;
  roles: UserRole[];
}

interface Companero {
  colaborador: CollaboratorEntity;
  /** Los proyectos activos que comparte con quien se toma vacaciones. */
  proyectos: string[];
}

const NOTA_MAX = 500;
/** Un período más largo que esto casi seguro es un error de tipeo en el año. */
const DIAS_MAX = 90;

// Vacaciones de los colaboradores. Cada uno carga las suyas, y a su equipo (las personas con las
// que comparte algún proyecto activo, igual que la tarjeta "Mi equipo" del frontend) le llega un
// email al cargarlas, otro una semana antes de que empiecen y otro si las cancela.
//
// Los emails salen solo desde producción, como los de cumpleaños: QA tiene una copia de los
// colaboradores con sus mails reales. Se decide con VACATION_EMAILS_ENABLED ('true'/'false') o, si
// no está, con la rama que despliega Render (RENDER_GIT_BRANCH === 'main').
@Injectable()
export class VacacionesService {
  private readonly logger = new Logger(VacacionesService.name);
  private running = false;
  /** Los avisos que salen después de responder, para poder esperarlos en los tests. */
  private readonly enviosEnCurso = new Set<Promise<unknown>>();

  constructor(
    @InjectRepository(VacationEntity)
    private readonly vacationRepository: Repository<VacationEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly collaboratorRepository: Repository<CollaboratorEntity>,
    @InjectRepository(ProjectCollaboratorEntity)
    private readonly assignmentRepository: Repository<ProjectCollaboratorEntity>,
    @InjectRepository(ClientFunctionalAnalystEntity)
    private readonly analystRepository: Repository<ClientFunctionalAnalystEntity>,
    @InjectRepository(ProjectEntity)
    private readonly projectRepository: Repository<ProjectEntity>,
    private readonly resendService: ResendService,
    private readonly configService: ConfigService,
  ) {}

  emailsHabilitados(): boolean {
    const flag = this.configService.get<string>('VACATION_EMAILS_ENABLED');
    if (flag !== undefined && flag !== '') return flag.toLowerCase() === 'true';
    return this.configService.get<string>('RENDER_GIT_BRANCH') === 'main';
  }

  async esperarEnvios(): Promise<void> {
    await Promise.all([...this.enviosEnCurso]);
  }

  /**
   * Las propias de este año en adelante (para ver cuántos días se tomó) y las que siguen vigentes
   * de su equipo. Admin y contable ven las vigentes de todos.
   */
  async listar(
    requester: Requester,
    now: Date = new Date(),
  ): Promise<VacacionDto[]> {
    const hoy = hoyEnArgentina(now);
    const yo = await this.collaboratorRepository.findOneBy({
      userId: requester.uid,
    });
    const veTodas =
      requester.roles.includes(UserRole.ADMIN) ||
      requester.roles.includes(UserRole.CONTABLE);

    const deOtros = veTodas
      ? await this.vacationRepository.find({
          where: { hasta: MoreThanOrEqual(hoy) },
        })
      : yo
        ? await this.vigentesDe(
            (await this.equipoDe(yo.id)).map((c) => c.colaborador.id),
            hoy,
          )
        : [];
    const mias = yo
      ? await this.vacationRepository.find({
          where: {
            collaboratorId: yo.id,
            hasta: MoreThanOrEqual(`${hoy.slice(0, 4)}-01-01`),
          },
        })
      : [];

    const todas = new Map<string, VacationEntity>();
    [...mias, ...deOtros].forEach((v) => todas.set(v.id, v));
    const nombres = await this.nombresDe([
      ...new Set([...todas.values()].map((v) => v.collaboratorId)),
    ]);

    return [...todas.values()]
      .sort(
        (a, b) =>
          a.desde.localeCompare(b.desde) || a.hasta.localeCompare(b.hasta),
      )
      .map((v) =>
        this.aDto(
          v,
          nombres.get(v.collaboratorId) ?? '',
          v.collaboratorId === yo?.id,
        ),
      );
  }

  /**
   * Las vacaciones de un mes (yyyy-MM) para el calendario de horas: las propias y las de su equipo,
   * también las que ya pasaron. Igual para todos los roles: es el calendario de cada uno.
   */
  async delCalendario(uid: string, mes: unknown): Promise<VacacionDto[]> {
    if (typeof mes !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
      throw new BadRequestException(
        'El mes tiene que tener el formato yyyy-MM.',
      );
    }
    const yo = await this.collaboratorRepository.findOneBy({ userId: uid });
    if (!yo) return [];
    const inicio = `${mes}-01`;
    const [anio, numero] = mes.split('-').map(Number);
    const siguiente =
      numero === 12
        ? `${anio + 1}-01-01`
        : `${anio}-${String(numero + 1).padStart(2, '0')}-01`;
    const fin = sumarDias(siguiente, -1);

    const ids = [
      yo.id,
      ...(await this.equipoDe(yo.id)).map((c) => c.colaborador.id),
    ];
    const vacaciones = await this.vacationRepository.find({
      where: {
        collaboratorId: In(ids),
        desde: LessThanOrEqual(fin),
        hasta: MoreThanOrEqual(inicio),
      },
    });
    const nombres = await this.nombresDe([
      ...new Set(vacaciones.map((v) => v.collaboratorId)),
    ]);
    return vacaciones
      .sort((a, b) => a.desde.localeCompare(b.desde))
      .map((v) =>
        this.aDto(
          v,
          nombres.get(v.collaboratorId) ?? '',
          v.collaboratorId === yo.id,
        ),
      );
  }

  /** A quiénes se les avisaría si quien pregunta carga vacaciones: los mismos que reciben el email. */
  async miEquipo(uid: string): Promise<CompaneroDto[]> {
    const yo = await this.collaboratorRepository.findOneBy({ userId: uid });
    if (!yo) return [];
    return (await this.equipoDe(yo.id)).map(({ colaborador, proyectos }) => ({
      id: colaborador.id,
      nombre: colaborador.name,
      profileImageUrl: colaborador.profileImageUrl,
      proyectos,
      tieneEmail: mailsDeColaborador(colaborador).length > 0,
    }));
  }

  /**
   * Para el aviso de Registrar horas: quiénes de su equipo están de vacaciones hoy o salen dentro
   * de DIAS_AVISO_PREVIO días (los mismos 7 del recordatorio por email). Igual para todos los roles:
   * admin también ve solo su equipo. Primero los que ya están de vacaciones.
   */
  async proximasDelEquipo(
    uid: string,
    now: Date = new Date(),
  ): Promise<AvisoDeVacacionDto[]> {
    const yo = await this.collaboratorRepository.findOneBy({ userId: uid });
    if (!yo) return [];
    const equipo = await this.equipoDe(yo.id);
    if (equipo.length === 0) return [];
    const hoy = hoyEnArgentina(now);
    const vacaciones = await this.vacationRepository.find({
      where: {
        collaboratorId: In(equipo.map((c) => c.colaborador.id)),
        desde: LessThanOrEqual(sumarDias(hoy, DIAS_AVISO_PREVIO)),
        hasta: MoreThanOrEqual(hoy),
      },
    });
    const porId = new Map(equipo.map((c) => [c.colaborador.id, c.colaborador]));
    return vacaciones
      .sort(
        (a, b) =>
          a.desde.localeCompare(b.desde) || a.hasta.localeCompare(b.hasta),
      )
      .map((v) => {
        const persona = porId.get(v.collaboratorId);
        return {
          id: v.id,
          colaboradorId: v.collaboratorId,
          colaboradorNombre: persona?.name ?? '',
          profileImageUrl: persona?.profileImageUrl ?? null,
          desde: v.desde,
          hasta: v.hasta,
        };
      });
  }

  /** Carga vacaciones propias y le avisa al equipo. Devuelve a quiénes se les avisa. */
  async crear(
    uid: string,
    body: NuevaVacacionDto,
    now: Date = new Date(),
  ): Promise<{ vacacion: VacacionDto; avisados: string[] }> {
    const yo = await this.colaboradorDe(uid);
    const hoy = hoyEnArgentina(now);
    const { desde, hasta, nota } = this.validar(body, hoy);
    const avisarA = await this.validarAvisarA(body.avisarA, yo.id);

    const existentes = await this.vacationRepository.find({
      where: { collaboratorId: yo.id, hasta: MoreThanOrEqual(desde) },
    });
    const pisada = existentes.find((v) => sePisan(v, { desde, hasta }));
    if (pisada) {
      throw new BadRequestException(
        `Ya tenés vacaciones cargadas del ${pisada.desde} al ${pisada.hasta} que se pisan con estas.`,
      );
    }

    // Si empiezan dentro de una semana o menos, el aviso de la carga ya hace de recordatorio.
    const avisoPrevioAt =
      diasEntre(hoy, desde) <= DIAS_AVISO_PREVIO ? now : null;
    const vacacion = await this.vacationRepository.save(
      this.vacationRepository.create({
        collaboratorId: yo.id,
        desde,
        hasta,
        nota,
        avisarA,
        avisoPrevioAt,
      }),
    );

    const destinatarios = await this.destinatariosDe(yo, vacacion);
    this.enSegundoPlano(this.avisar('carga', yo, vacacion, destinatarios, hoy));
    return {
      vacacion: this.aDto(vacacion, yo.name, true),
      avisados: destinatarios.map((c) => c.colaborador.name),
    };
  }

  /**
   * Borra vacaciones que todavía no empezaron (las propias; admin, las de cualquiera). Si el equipo
   * ya sabía, le avisa que se cancelaron.
   */
  async eliminar(
    requester: Requester,
    id: string,
    now: Date = new Date(),
  ): Promise<void> {
    const vacacion = await this.vacationRepository.findOneBy({ id });
    if (!vacacion)
      throw new NotFoundException('No se encontraron esas vacaciones.');

    const yo = await this.collaboratorRepository.findOneBy({
      userId: requester.uid,
    });
    const esAdmin = requester.roles.includes(UserRole.ADMIN);
    if (vacacion.collaboratorId !== yo?.id && !esAdmin) {
      throw new ForbiddenException('Solo podés borrar tus propias vacaciones.');
    }
    const hoy = hoyEnArgentina(now);
    if (vacacion.desde <= hoy && !esAdmin) {
      throw new BadRequestException(
        'Estas vacaciones ya empezaron: no se pueden borrar.',
      );
    }

    await this.vacationRepository.delete({ id });

    if (vacacion.hasta >= hoy) {
      const duenio = await this.collaboratorRepository.findOneBy({
        id: vacacion.collaboratorId,
      });
      if (duenio)
        this.enSegundoPlano(
          this.avisar(
            'cancelacion',
            duenio,
            vacacion,
            await this.destinatariosDe(duenio, vacacion),
            hoy,
          ),
        );
    }
  }

  // Todos los días a las 9 de Argentina, el recordatorio al equipo de las vacaciones que empiezan en
  // una semana. Toma también las que empiezan antes y no tuvieron aviso (por ejemplo, si el server
  // estuvo caído ese día), siempre que no hayan empezado.
  @Cron('0 9 * * *', {
    name: 'vacaciones-recordatorio',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  async mandarRecordatorios(now: Date = new Date()): Promise<{ sent: number }> {
    if (!this.emailsHabilitados() || this.running) return { sent: 0 };
    this.running = true;
    try {
      const hoy = hoyEnArgentina(now);
      const proximas = await this.vacationRepository.find({
        where: {
          avisoPrevioAt: IsNull(),
          desde: LessThanOrEqual(sumarDias(hoy, DIAS_AVISO_PREVIO)),
          hasta: MoreThanOrEqual(hoy),
        },
      });

      let sent = 0;
      for (const vacacion of proximas) {
        if (vacacion.desde < hoy) continue;
        if (!(await this.reservarRecordatorio(vacacion.id, now))) continue;
        const colaborador = await this.collaboratorRepository.findOneBy({
          id: vacacion.collaboratorId,
        });
        const salio = colaborador?.active
          ? await this.avisar(
              'recordatorio',
              colaborador,
              vacacion,
              await this.destinatariosDe(colaborador, vacacion),
              hoy,
            )
          : false;
        if (salio) sent += 1;
        // Si no salió, se libera para reintentar mañana (si todavía no empezaron).
        else if (colaborador?.active)
          await this.vacationRepository.update(
            { id: vacacion.id },
            { avisoPrevioAt: null },
          );
      }
      return { sent };
    } catch (error) {
      this.logger.error(
        `No se pudieron mandar los recordatorios de vacaciones: ${(error as Error).message}`,
      );
      return { sent: 0 };
    } finally {
      this.running = false;
    }
  }

  /**
   * El equipo de un colaborador: quienes comparten con él algún proyecto activo (como PM o
   * integrante) y los analistas funcionales de los clientes de esos proyectos. Si él es analista
   * funcional de un cliente, cuentan los proyectos activos de ese cliente. Espejo de
   * components/MiEquipo.tsx en el frontend. Sin él mismo, sin inactivos ni usuarios de clientes.
   */
  async equipoDe(colaboradorId: string): Promise<Companero[]> {
    const [asignaciones, comoAnalista] = await Promise.all([
      this.assignmentRepository.find({
        where: { collaboratorId: colaboradorId },
      }),
      this.analystRepository.find({ where: { collaboratorId: colaboradorId } }),
    ]);
    const condiciones = [
      ...(asignaciones.length
        ? [
            {
              id: In([...new Set(asignaciones.map((a) => a.projectId))]),
              active: true,
            },
          ]
        : []),
      ...(comoAnalista.length
        ? [{ clientId: In(comoAnalista.map((a) => a.clientId)), active: true }]
        : []),
    ];
    if (condiciones.length === 0) return [];
    const proyectos = await this.projectRepository.find({ where: condiciones });
    if (proyectos.length === 0) return [];

    const clientes = [
      ...new Set(
        proyectos.map((p) => p.clientId).filter((id): id is string => !!id),
      ),
    ];
    const [miembros, analistas] = await Promise.all([
      this.assignmentRepository.find({
        where: { projectId: In(proyectos.map((p) => p.id)) },
      }),
      clientes.length
        ? this.analystRepository.find({ where: { clientId: In(clientes) } })
        : Promise.resolve([]),
    ]);

    const proyectosPorPersona = new Map<string, Set<string>>();
    const sumar = (persona: string, proyecto: ProjectEntity) => {
      if (!proyectosPorPersona.has(persona))
        proyectosPorPersona.set(persona, new Set());
      proyectosPorPersona.get(persona)!.add(proyecto.name);
    };
    for (const m of miembros) {
      const proyecto = proyectos.find((p) => p.id === m.projectId);
      if (proyecto) sumar(m.collaboratorId, proyecto);
    }
    for (const a of analistas) {
      proyectos
        .filter((p) => p.clientId === a.clientId)
        .forEach((p) => sumar(a.collaboratorId, p));
    }
    proyectosPorPersona.delete(colaboradorId);
    if (proyectosPorPersona.size === 0) return [];

    const colaboradores = await this.collaboratorRepository.find({
      where: { id: In([...proyectosPorPersona.keys()]) },
    });
    return colaboradores
      .filter((c) => c.active && !c.roles.includes(UserRole.CLIENT))
      .sort((a, b) =>
        a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }),
      )
      .map((c) => ({
        colaborador: c,
        proyectos: [...proyectosPorPersona.get(c.id)!].sort((a, b) =>
          a.localeCompare(b, 'es'),
        ),
      }));
  }

  // Un email por compañero (así nadie ve los mails personales de los demás), con los proyectos
  // que comparte con quien se va.
  private async avisar(
    tipo: TipoDeAviso,
    colaborador: CollaboratorEntity,
    vacacion: VacationEntity,
    equipo: Companero[],
    hoy: string,
  ): Promise<boolean> {
    if (!this.emailsHabilitados()) return false;
    if (equipo.length === 0) {
      this.logger.log(
        `Vacaciones de ${colaborador.name}: no comparte proyectos activos con nadie; no se avisa.`,
      );
      return false;
    }
    let alguno = false;
    try {
      for (const companero of equipo) {
        const grupos = mailsPorColaborador([companero.colaborador]);
        if (grupos.length === 0) continue;
        const datos = {
          nombre: colaborador.name,
          desde: vacacion.desde,
          hasta: vacacion.hasta,
          nota: vacacion.nota,
          proyectosEnComun: companero.proyectos,
          hoy,
        };
        const salio = await enviarAUnoPorUno(this.resendService, grupos, {
          subject: asuntoDelAviso(tipo, datos),
          html: htmlDelAviso(tipo, datos),
        });
        if (salio) alguno = true;
      }
    } catch (error) {
      this.logger.error(
        `No se pudo avisar de las vacaciones de ${colaborador.name}: ${(error as Error).message}`,
      );
    }
    return alguno;
  }

  // La marca es el lock, como en los otros avisos: si el cron corre dos veces a la vez, solo uno
  // la toma.
  private async reservarRecordatorio(id: string, now: Date): Promise<boolean> {
    const resultado = await this.vacationRepository.update(
      { id, avisoPrevioAt: IsNull() },
      { avisoPrevioAt: now },
    );
    return (resultado.affected ?? 0) > 0;
  }

  private enSegundoPlano(envio: Promise<unknown>): void {
    const seguro = envio.catch((error: Error) =>
      this.logger.error(`Aviso de vacaciones: ${error.message}`),
    );
    this.enviosEnCurso.add(seguro);
    void seguro.finally(() => this.enviosEnCurso.delete(seguro));
  }

  private validar(
    body: NuevaVacacionDto,
    hoy: string,
  ): { desde: string; hasta: string; nota: string | null } {
    const { desde, hasta } = body;
    if (!esFechaValida(desde) || !esFechaValida(hasta)) {
      throw new BadRequestException(
        'Las fechas tienen que tener el formato yyyy-MM-dd.',
      );
    }
    if (hasta < desde)
      throw new BadRequestException(
        'La fecha de fin no puede ser anterior a la de inicio.',
      );
    if (desde < hoy)
      throw new BadRequestException(
        'Solo se pueden cargar vacaciones que empiecen hoy o más adelante.',
      );
    if (diasEntre(desde, hasta) + 1 > DIAS_MAX) {
      throw new BadRequestException(
        `Un período de vacaciones no puede tener más de ${DIAS_MAX} días.`,
      );
    }
    if (
      body.nota !== undefined &&
      body.nota !== null &&
      typeof body.nota !== 'string'
    ) {
      throw new BadRequestException('La nota tiene que ser texto.');
    }
    const nota = typeof body.nota === 'string' ? body.nota.trim() : '';
    if (nota.length > NOTA_MAX)
      throw new BadRequestException(
        `La nota puede tener hasta ${NOTA_MAX} caracteres.`,
      );
    return { desde, hasta, nota: nota || null };
  }

  /**
   * A quiénes se les avisa de unas vacaciones: los que eligió al cargarlas o, si no eligió (las
   * cargadas antes de poder elegir), su equipo. Siempre los mismos para la carga, el recordatorio y
   * la cancelación. Los proyectos en común salen del equipo; alguien agregado a mano no tiene.
   */
  private async destinatariosDe(
    colaborador: CollaboratorEntity,
    vacacion: VacationEntity,
  ): Promise<Companero[]> {
    const equipo = await this.equipoDe(colaborador.id);
    if (vacacion.avisarA === null || vacacion.avisarA === undefined) {
      return equipo;
    }
    const ids = vacacion.avisarA.filter((id) => id !== colaborador.id);
    if (ids.length === 0) return [];
    const proyectos = new Map(
      equipo.map((c) => [c.colaborador.id, c.proyectos]),
    );
    const elegidos = await this.collaboratorRepository.find({
      where: { id: In(ids) },
    });
    return elegidos
      .filter((c) => c.active && !c.roles.includes(UserRole.CLIENT))
      .sort((a, b) =>
        a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }),
      )
      .map((c) => ({ colaborador: c, proyectos: proyectos.get(c.id) ?? [] }));
  }

  private async validarAvisarA(
    valor: unknown,
    yo: string,
  ): Promise<string[] | null> {
    if (valor === undefined || valor === null) return null;
    if (
      !Array.isArray(valor) ||
      valor.length > 200 ||
      !valor.every((id) => typeof id === 'string')
    ) {
      throw new BadRequestException(
        'A quiénes avisar tiene que ser una lista de colaboradores.',
      );
    }
    const ids = [...new Set(valor as string[])].filter((id) => id !== yo);
    if (ids.length === 0) return [];
    const encontrados = await this.collaboratorRepository.find({
      where: { id: In(ids) },
    });
    const validos = new Set(
      encontrados
        .filter((c) => c.active && !c.roles.includes(UserRole.CLIENT))
        .map((c) => c.id),
    );
    if (ids.some((id) => !validos.has(id))) {
      throw new BadRequestException(
        'Alguna de las personas a avisar no es un colaborador activo.',
      );
    }
    return ids;
  }

  private async colaboradorDe(uid: string): Promise<CollaboratorEntity> {
    const yo = await this.collaboratorRepository.findOneBy({ userId: uid });
    if (!yo)
      throw new BadRequestException(
        'Tu usuario no tiene ficha de colaborador: no puede cargar vacaciones.',
      );
    return yo;
  }

  private async vigentesDe(
    colaboradores: string[],
    hoy: string,
  ): Promise<VacationEntity[]> {
    if (colaboradores.length === 0) return [];
    return this.vacationRepository.find({
      where: { collaboratorId: In(colaboradores), hasta: MoreThanOrEqual(hoy) },
    });
  }

  private async nombresDe(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const colaboradores = await this.collaboratorRepository.find({
      where: { id: In(ids) },
    });
    return new Map(colaboradores.map((c) => [c.id, c.name]));
  }

  private aDto(v: VacationEntity, nombre: string, mia: boolean): VacacionDto {
    return {
      id: v.id,
      colaboradorId: v.collaboratorId,
      colaboradorNombre: nombre,
      desde: v.desde,
      hasta: v.hasta,
      nota: v.nota,
      mia,
    };
  }
}
