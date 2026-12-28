import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  ProjectTicketEntity,
  TicketCriteriaEntity,
  TicketDependencyEntity,
  TicketLabelEntity,
  type Criterio,
} from '../database/entities';
import { ActividadService, type Movimiento } from './actividad.service';
import {
  criteriosValidos,
  etiquetasValidas,
  formaCiclo,
  sinTablas,
  LARGO_ETIQUETA,
  MAXIMO_ETIQUETAS,
} from './extras';
import { TicketeraService, type Acceso, type Autor } from './ticketera.service';

export interface TareaRelacionada {
  id: string;
  codigo: string;
  titulo: string;
  terminada: boolean;
}

export interface Extras {
  etiquetas: string[];
  criterios: Criterio[];
  bloqueadaPor: TareaRelacionada[];
  bloquea: TareaRelacionada[];
  actividad: Movimiento[];
}

/** Etiquetas, criterios de aceptación y dependencias. Los puede tocar quien ve la tarea. */
@Injectable()
export class ExtrasService {
  constructor(
    @InjectRepository(ProjectTicketEntity)
    private readonly tickets: Repository<ProjectTicketEntity>,
    @InjectRepository(TicketDependencyEntity)
    private readonly dependencias: Repository<TicketDependencyEntity>,
    @InjectRepository(TicketLabelEntity)
    private readonly etiquetas: Repository<TicketLabelEntity>,
    @InjectRepository(TicketCriteriaEntity)
    private readonly criterios: Repository<TicketCriteriaEntity>,
    private readonly ticketera: TicketeraService,
    private readonly actividad: ActividadService,
  ) {}

  async deLaTarea(id: string, autor: Autor): Promise<Extras> {
    const { t, a } = await this.cargar(id, autor);
    const [etiquetas, criterios, bloqueadaPor, bloquea, actividad] =
      await Promise.all([
        this.leer(() => this.etiquetas.findBy({ ticketId: t.id }), []),
        this.leer(() => this.criterios.findOneBy({ ticketId: t.id }), null),
        this.leer(() => this.dependencias.findBy({ ticketId: t.id }), []),
        this.leer(() => this.dependencias.findBy({ blockedById: t.id }), []),
        this.actividad.deLaTarea(t.id),
      ]);
    return {
      etiquetas: etiquetas.map((e) => e.label).sort(),
      criterios: criterios?.items ?? [],
      bloqueadaPor: await this.relacionadas(
        bloqueadaPor.map((d) => d.blockedById),
        a,
      ),
      bloquea: await this.relacionadas(
        bloquea.map((d) => d.ticketId),
        a,
      ),
      actividad,
    };
  }

  /** Las etiquetas de un proyecto: cuáles hay y cuáles tiene cada tarea. */
  async delProyecto(
    projectId: string,
    autor: Autor,
  ): Promise<{ todas: string[]; porTarea: Record<string, string[]> }> {
    const a = await this.ticketera.acceso(autor);
    this.verProyecto(projectId, a);
    const filas = await this.leer(
      () =>
        this.etiquetas
          .createQueryBuilder('e')
          .innerJoin(ProjectTicketEntity, 't', 't.id = e.ticket_id')
          .where('t.project_id = :projectId', { projectId })
          .getMany(),
      [],
    );
    const porTarea: Record<string, string[]> = {};
    for (const f of filas) (porTarea[f.ticketId] ??= []).push(f.label);
    return { todas: [...new Set(filas.map((f) => f.label))].sort(), porTarea };
  }

  async actividadDelProyecto(
    projectId: string,
    desde: string,
    hasta: string,
    autor: Autor,
  ): Promise<Movimiento[]> {
    const a = await this.ticketera.acceso(autor);
    this.verProyecto(projectId, a);
    const fecha = /^\d{4}-\d{2}-\d{2}$/;
    if (!fecha.test(desde ?? '') || !fecha.test(hasta ?? '')) {
      throw new BadRequestException('Las fechas van como AAAA-MM-DD.');
    }
    return this.actividad.delProyecto(projectId, desde, hasta);
  }

  async guardarEtiquetas(id: string, valor: unknown, autor: Autor) {
    const { t } = await this.cargar(id, autor);
    const lista = etiquetasValidas(valor);
    if (!lista) {
      throw new BadRequestException(
        `Hasta ${MAXIMO_ETIQUETAS} etiquetas de ${LARGO_ETIQUETA} caracteres.`,
      );
    }
    await this.escribir(() =>
      this.etiquetas.manager.transaction(async (m) => {
        await m.delete(TicketLabelEntity, { ticketId: t.id });
        if (lista.length)
          await m.insert(
            TicketLabelEntity,
            lista.map((label) => ({ ticketId: t.id, label })),
          );
      }),
    );
    return lista;
  }

  async guardarCriterios(id: string, valor: unknown, autor: Autor) {
    const { t } = await this.cargar(id, autor);
    const items = criteriosValidos(valor);
    if (!items) {
      throw new BadRequestException('La lista de criterios no es válida.');
    }
    await this.escribir(() => this.criterios.save({ ticketId: t.id, items }));
    return items;
  }

  /** `otra` es el código o el id de la tarea; `tipo` dice quién bloquea a quién. */
  async bloquear(
    id: string,
    otra: unknown,
    tipo: unknown,
    autor: Autor,
  ): Promise<void> {
    const { t, a } = await this.cargar(id, autor);
    const o = await this.buscar(otra, a);
    if (tipo !== 'bloqueada_por' && tipo !== 'bloquea') {
      throw new BadRequestException('Tipo: bloqueada_por o bloquea.');
    }
    const [bloqueada, bloqueante] = tipo === 'bloqueada_por' ? [t, o] : [o, t];
    if (bloqueada.id === bloqueante.id) {
      throw new BadRequestException('Una tarea no se bloquea a sí misma.');
    }
    await this.escribir(async () => {
      const ciclo = await formaCiclo(bloqueada.id, bloqueante.id, async (ids) =>
        (await this.dependencias.findBy({ ticketId: In(ids) })).map(
          (d) => d.blockedById,
        ),
      );
      if (ciclo) {
        throw new BadRequestException(
          `${bloqueante.codigo} ya depende de ${bloqueada.codigo}: quedarían esperándose.`,
        );
      }
      await this.dependencias.upsert(
        {
          ticketId: bloqueada.id,
          blockedById: bloqueante.id,
          createdByName: a.nombre,
        },
        ['ticketId', 'blockedById'],
      );
    });
  }

  /** Saca la dependencia entre las dos, en el sentido que esté. */
  async desbloquear(id: string, otra: unknown, autor: Autor): Promise<void> {
    const { t, a } = await this.cargar(id, autor);
    const o = await this.buscar(otra, a);
    await this.escribir(async () => {
      await this.dependencias.delete({ ticketId: t.id, blockedById: o.id });
      await this.dependencias.delete({ ticketId: o.id, blockedById: t.id });
    });
  }

  private async cargar(id: string, autor: Autor) {
    const a = await this.ticketera.acceso(autor);
    const t = await this.tickets.findOneBy({ id });
    if (!t || !this.ticketera.puedeVer(a, t.projectId))
      throw new NotFoundException('Tarea no encontrada.');
    return { t, a };
  }

  private async buscar(valor: unknown, a: Acceso) {
    const v = typeof valor === 'string' ? valor.trim() : '';
    const t = v
      ? await this.tickets.findOne({
          where: [{ id: v }, { codigo: v.toUpperCase() }],
        })
      : null;
    if (!t || !this.ticketera.puedeVer(a, t.projectId))
      throw new NotFoundException(`Tarea no encontrada: ${v}`);
    return t;
  }

  private async relacionadas(
    ids: string[],
    a: Acceso,
  ): Promise<TareaRelacionada[]> {
    if (ids.length === 0) return [];
    const lista = await this.tickets.findBy({ id: In(ids) });
    return lista
      .filter((t) => this.ticketera.puedeVer(a, t.projectId))
      .map((t) => ({
        id: t.id,
        codigo: t.codigo,
        titulo: t.title,
        terminada: t.status === 'hecho',
      }));
  }

  private verProyecto(projectId: string, a: Acceso) {
    if (!projectId || !this.ticketera.puedeVer(a, projectId))
      throw new NotFoundException('Proyecto no encontrado.');
  }

  private async leer<T>(consulta: () => Promise<T>, vacio: T): Promise<T> {
    try {
      return await consulta();
    } catch (e) {
      if (sinTablas(e)) return vacio;
      throw e;
    }
  }

  private async escribir(cambio: () => Promise<unknown>) {
    try {
      await cambio();
    } catch (e) {
      if (sinTablas(e)) {
        throw new BadRequestException(
          'Todavía no se puede guardar: falta correr la migración de la base.',
        );
      }
      throw e;
    }
  }
}
