import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import {
  CollaboratorEntity,
  ProjectBoardColumnEntity,
  ProjectSprintEntity,
  ProjectTicketEntity,
  TicketActivityEntity,
  type CampoActividad,
} from '../database/entities';
import { NOMBRE_ESTADO } from './ticketera';
import { sinTablas } from './extras';

/** Lo que se compara para saber qué cambió. */
export type Foto = Pick<
  ProjectTicketEntity,
  'status' | 'columnId' | 'assigneeId' | 'sprintId'
>;

export interface Movimiento {
  ticketId: string;
  codigo: string;
  titulo: string;
  campo: CampoActividad;
  antes: string;
  despues: string;
  quien: string;
  fecha: Date;
}

const MAXIMO_MOVIMIENTOS = 500;

/** Historial de estado, responsable y sprint de las tareas. */
@Injectable()
export class ActividadService {
  private readonly logger = new Logger(ActividadService.name);

  constructor(
    @InjectRepository(TicketActivityEntity)
    private readonly actividad: Repository<TicketActivityEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    @InjectRepository(ProjectBoardColumnEntity)
    private readonly columnas: Repository<ProjectBoardColumnEntity>,
    @InjectRepository(ProjectSprintEntity)
    private readonly sprints: Repository<ProjectSprintEntity>,
  ) {}

  creada(ticketId: string, quien: string) {
    return this.anotar(ticketId, quien, [['creada', '', '']]);
  }

  /** Anota lo que cambió entre antes y después. Nunca hace fallar el guardado de la tarea. */
  async cambios(ticketId: string, antes: Foto, despues: Foto, quien: string) {
    try {
      const filas: Array<[CampoActividad, string, string]> = [];
      if (
        antes.columnId !== despues.columnId ||
        antes.status !== despues.status
      ) {
        filas.push([
          'estado',
          await this.nombreEstado(antes),
          await this.nombreEstado(despues),
        ]);
      }
      if (antes.assigneeId !== despues.assigneeId) {
        filas.push([
          'responsable',
          await this.nombrePersona(antes.assigneeId),
          await this.nombrePersona(despues.assigneeId),
        ]);
      }
      if (antes.sprintId !== despues.sprintId) {
        filas.push([
          'sprint',
          await this.nombreSprint(antes.sprintId),
          await this.nombreSprint(despues.sprintId),
        ]);
      }
      await this.anotar(ticketId, quien, filas);
    } catch (e) {
      this.avisarError(e);
    }
  }

  /** Lo que pasó en un proyecto entre dos días (incluidos), lo más nuevo primero. */
  async delProyecto(
    projectId: string,
    desde: string,
    hasta: string,
  ): Promise<Movimiento[]> {
    const inicio = new Date(`${desde}T00:00:00-03:00`);
    const fin = new Date(`${hasta}T00:00:00-03:00`);
    fin.setUTCDate(fin.getUTCDate() + 1);
    try {
      return await this.consulta()
        .where('t.project_id = :projectId', { projectId })
        .andWhere('a.created_at >= :inicio AND a.created_at < :fin', {
          inicio,
          fin,
        })
        .getRawMany<Movimiento>();
    } catch (e) {
      if (sinTablas(e)) return [];
      throw e;
    }
  }

  async deLaTarea(ticketId: string): Promise<Movimiento[]> {
    try {
      return await this.consulta()
        .where('a.ticket_id = :ticketId', { ticketId })
        .getRawMany<Movimiento>();
    } catch (e) {
      if (sinTablas(e)) return [];
      throw e;
    }
  }

  private consulta() {
    return this.actividad
      .createQueryBuilder('a')
      .innerJoin(ProjectTicketEntity, 't', 't.id = a.ticket_id')
      .select('a.ticket_id', 'ticketId')
      .addSelect('t.codigo', 'codigo')
      .addSelect('t.title', 'titulo')
      .addSelect('a.field', 'campo')
      .addSelect('a.before_value', 'antes')
      .addSelect('a.after_value', 'despues')
      .addSelect('a.user_name', 'quien')
      .addSelect('a.created_at', 'fecha')
      .orderBy('a.created_at', 'DESC')
      .limit(MAXIMO_MOVIMIENTOS);
  }

  private async anotar(
    ticketId: string,
    quien: string,
    filas: Array<[CampoActividad, string, string]>,
  ) {
    if (filas.length === 0) return;
    try {
      await this.actividad.insert(
        filas.map(([field, beforeValue, afterValue]) => ({
          id: randomUUID(),
          ticketId,
          field,
          beforeValue,
          afterValue,
          userName: quien,
        })),
      );
    } catch (e) {
      this.avisarError(e);
    }
  }

  private avisarError(e: unknown) {
    this.logger.warn(`No se pudo anotar la actividad: ${(e as Error).message}`);
  }

  private async nombreEstado(f: Foto) {
    const col = f.columnId
      ? await this.columnas.findOneBy({ id: f.columnId })
      : null;
    return col?.name ?? NOMBRE_ESTADO[f.status];
  }

  private async nombrePersona(id: string | null) {
    if (!id) return 'sin asignar';
    return (await this.colaboradores.findOneBy({ id }))?.name ?? 'alguien';
  }

  private async nombreSprint(id: string | null) {
    if (!id) return 'backlog';
    return (await this.sprints.findOneBy({ id }))?.name ?? 'un sprint';
  }
}
