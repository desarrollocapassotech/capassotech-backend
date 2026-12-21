import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  enviarAUnoPorUno,
  mailsPorColaborador,
} from '../common/collaborator-emails';
import { ResendService } from '../common/resend.service';
import {
  CollaboratorEntity,
  ProjectBoardColumnEntity,
  ProjectCollaboratorEntity,
  ProjectEntity,
  ProjectSprintEntity,
  ProjectTicketEntity,
} from '../database/entities';
import { hoyEnArgentina, sumarDias } from '../vacaciones/vacaciones.fechas';
import {
  asuntoFinDeSprint,
  htmlFinDeSprint,
  type DatosFinDeSprint,
} from './sprint-avisos.template';

// Aviso del fin de sprint: todos los días a las 9, a cada sprint en curso que termina mañana se le
// manda un email al equipo del proyecto (sus PM e integrantes activos) con lo que falta terminar.
// project_sprints.end_reminder_for guarda para qué fecha de fin ya se avisó: no se repite, y si se
// cambia la fecha de fin, vuelve a avisar para la nueva.
//
// Solo en producción: SPRINT_REMINDERS_ENABLED ('true'/'false') o, si no está, la rama que
// despliega Render (RENDER_GIT_BRANCH === 'main').
@Injectable()
export class SprintAvisosService {
  private readonly logger = new Logger(SprintAvisosService.name);
  private running = false;

  constructor(
    @InjectRepository(ProjectSprintEntity)
    private readonly sprints: Repository<ProjectSprintEntity>,
    @InjectRepository(ProjectTicketEntity)
    private readonly tickets: Repository<ProjectTicketEntity>,
    @InjectRepository(ProjectBoardColumnEntity)
    private readonly columnas: Repository<ProjectBoardColumnEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    @InjectRepository(ProjectCollaboratorEntity)
    private readonly asignaciones: Repository<ProjectCollaboratorEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    private readonly resend: ResendService,
    private readonly config: ConfigService,
  ) {}

  isEnabled(): boolean {
    const flag = this.config.get<string>('SPRINT_REMINDERS_ENABLED');
    if (flag !== undefined && flag !== '') return flag.toLowerCase() === 'true';
    return this.config.get<string>('RENDER_GIT_BRANCH') === 'main';
  }

  @Cron('0 9 * * *', {
    name: 'sprint-end-reminders',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  async avisar(hoy: string = hoyEnArgentina()): Promise<{ sent: number }> {
    if (!this.isEnabled() || this.running) return { sent: 0 };
    this.running = true;
    let sent = 0;
    try {
      const manana = sumarDias(hoy, 1);
      const terminan = await this.sprints.find({
        where: { state: 'activo', endDate: manana },
      });
      for (const sprint of terminan) {
        // Se reserva el aviso antes de mandarlo; si no sale, se libera.
        const reservado = await this.sprints.manager.query<unknown[]>(
          `UPDATE tracker.project_sprints SET end_reminder_for = end_date
            WHERE id = $1 AND end_reminder_for IS DISTINCT FROM end_date
          RETURNING id`,
          [sprint.id],
        );
        if (!this.filas(reservado)) continue;
        let salio = false;
        try {
          salio = await this.avisarSprint(sprint);
        } catch (error) {
          this.logger.error(
            `No se pudo avisar el fin del sprint ${sprint.id}: ${(error as Error).message}`,
          );
        }
        if (salio) sent += 1;
        else
          await this.sprints.update(
            { id: sprint.id },
            { endReminderFor: null },
          );
      }
      return { sent };
    } catch (error) {
      this.logger.error(
        `No se pudieron revisar los sprints: ${(error as Error).message}`,
      );
      return { sent };
    } finally {
      this.running = false;
    }
  }

  /** Arma y manda el aviso de un sprint. Devuelve si salió al menos un email. */
  async avisarSprint(sprint: ProjectSprintEntity): Promise<boolean> {
    const proyecto = await this.proyectos.findOneBy({ id: sprint.projectId });
    if (!proyecto?.active || !sprint.endDate) return false;
    const equipo = await this.equipo(proyecto.id);
    if (!equipo.length) return false;
    const datos = await this.datos(sprint, proyecto);
    return enviarAUnoPorUno(this.resend, mailsPorColaborador(equipo), {
      subject: asuntoFinDeSprint(datos),
      html: htmlFinDeSprint(datos),
    });
  }

  async datos(
    sprint: ProjectSprintEntity,
    proyecto: ProjectEntity,
  ): Promise<DatosFinDeSprint> {
    const suyas = await this.tickets.find({
      where: { sprintId: sprint.id },
      order: { rank: 'ASC' },
    });
    const abiertas = suyas.filter((t) => t.status !== 'hecho');
    const idsColumnas = [
      ...new Set(
        abiertas.map((t) => t.columnId).filter((x): x is string => !!x),
      ),
    ];
    const idsResponsables = [
      ...new Set(
        abiertas.map((t) => t.assigneeId).filter((x): x is string => !!x),
      ),
    ];
    const [columnas, responsables] = await Promise.all([
      idsColumnas.length
        ? this.columnas.findBy({ id: In(idsColumnas) })
        : Promise.resolve([]),
      idsResponsables.length
        ? this.colaboradores.findBy({ id: In(idsResponsables) })
        : Promise.resolve([]),
    ]);
    const columna = new Map(columnas.map((c) => [c.id, c.name]));
    const persona = new Map(responsables.map((c) => [c.id, c.name]));
    return {
      sprint: sprint.name,
      proyecto: proyecto.name,
      fin: sprint.endDate as string,
      objetivo: sprint.goal,
      terminadas: suyas.length - abiertas.length,
      abiertas: abiertas.map((t) => ({
        codigo: t.codigo,
        titulo: t.title,
        estado: (t.columnId && columna.get(t.columnId)) || 'Sin estado',
        responsable: t.assigneeId ? (persona.get(t.assigneeId) ?? null) : null,
      })),
      url: `${this.urlFrontend()}/tareas?proyecto=${encodeURIComponent(proyecto.id)}`,
    };
  }

  /** PM e integrantes activos del proyecto. */
  private async equipo(projectId: string): Promise<CollaboratorEntity[]> {
    const asignados = await this.asignaciones.findBy({ projectId });
    const ids = [...new Set(asignados.map((a) => a.collaboratorId))];
    if (!ids.length) return [];
    return this.colaboradores.findBy({ id: In(ids), active: true });
  }

  private filas(resultado: unknown): number {
    // Postgres devuelve [filas, cantidad] para UPDATE ... RETURNING con TypeORM.
    if (Array.isArray(resultado) && Array.isArray(resultado[0]))
      return (resultado[0] as unknown[]).length;
    return Array.isArray(resultado) ? resultado.length : 0;
  }

  private urlFrontend(): string {
    return (
      this.config.get<string>('FRONTEND_PUBLIC_URL') ||
      'https://tracker.capasso.tech'
    ).replace(/\/+$/, '');
  }
}
