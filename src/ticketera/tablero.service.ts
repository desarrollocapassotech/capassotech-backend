import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { EntityManager, In, Not, Repository } from 'typeorm';
import {
  ProjectBoardColumnEntity,
  ProjectEntity,
  ProjectSprintEntity,
  ProjectTicketEntity,
  type CategoriaColumna,
  type EstadoTicket,
} from '../database/entities';
import {
  COLUMNAS_POR_DEFECTO,
  DIAS_SPRINT,
  LARGO_MAXIMO_COLUMNA,
  LARGO_MAXIMO_OBJETIVO,
  LARGO_MAXIMO_SPRINT,
  MAXIMO_COLUMNAS,
  categoriaDeEstado,
  esCategoria,
  fechaValida,
  fechasDeSprint,
  nombreDeSprint,
  nombreValido,
  posicionValida,
  sumarDias,
} from './ticketera';
import { ActividadService } from './actividad.service';

export interface Columna {
  id: string;
  projectId: string;
  nombre: string;
  categoria: CategoriaColumna;
  posicion: number;
}

export interface Sprint {
  id: string;
  projectId: string;
  nombre: string;
  objetivo: string;
  estado: ProjectSprintEntity['state'];
  inicio: string | null;
  fin: string | null;
  posicion: number;
  completadoEl: Date | null;
}

export interface DatosColumna {
  nombre?: unknown;
  categoria?: unknown;
  posicion?: unknown;
}

export interface DatosSprint {
  nombre?: unknown;
  objetivo?: unknown;
  inicio?: unknown;
  fin?: unknown;
  posicion?: unknown;
}

/** Dice si quien pide puede ver un proyecto (lo resuelve TicketeraService). */
export type PuedeVer = (projectId: string) => boolean;

const hoy = () => new Date().toISOString().slice(0, 10);

/**
 * Columnas del tablero de cada proyecto (se crean, renombran, reordenan y borran) y sprints con
 * backlog, como en Jira. La columna de una tarea define su estado: `status` es la categoría de
 * la columna (pendiente, en curso o terminada).
 */
@Injectable()
export class TableroService {
  constructor(
    @InjectRepository(ProjectBoardColumnEntity)
    private readonly columnasRepo: Repository<ProjectBoardColumnEntity>,
    @InjectRepository(ProjectSprintEntity)
    private readonly sprintsRepo: Repository<ProjectSprintEntity>,
    @InjectRepository(ProjectTicketEntity)
    private readonly tickets: Repository<ProjectTicketEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    private readonly actividad: ActividadService,
  ) {}

  // ---------- Columnas ----------

  /** Las columnas del tablero, en orden. Si el proyecto no tiene, le crea las de siempre. */
  async columnas(projectId: string, puedeVer: PuedeVer): Promise<Columna[]> {
    this.verProyecto(projectId, puedeVer);
    await this.asegurarColumnas(projectId);
    return (await this.columnasDe(projectId)).map(columna);
  }

  /**
   * Le crea al proyecto las columnas por defecto si no tiene ninguna y ubica las tareas que todavía
   * no tienen columna (las de antes, o las que llegaron de otro proyecto) según su estado.
   */
  async asegurarColumnas(projectId: string, m?: EntityManager): Promise<void> {
    const correr = async (em: EntityManager) => {
      await em.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `tablero:${projectId}`,
      ]);
      const repo = em.getRepository(ProjectBoardColumnEntity);
      if ((await repo.countBy({ projectId })) === 0) {
        await repo.insert(
          COLUMNAS_POR_DEFECTO.map((c, i) => ({
            id: randomUUID(),
            projectId,
            name: c.nombre,
            category: c.categoria,
            position: i,
          })),
        );
      }
      // Sin columna: la primera de su categoría (las "en revisión" de antes, a En revisión).
      await em.query(
        `UPDATE tracker.project_tickets t
            SET column_id = (
              SELECT c.id FROM tracker.project_board_columns c
               WHERE c.project_id = t.project_id
               ORDER BY (c.category = CASE t.status WHEN 'en_revision' THEN 'en_curso' ELSE t.status END) DESC,
                        (t.status = 'en_revision' AND c.name = 'En revisión') DESC,
                        c.position
               LIMIT 1)
          WHERE t.project_id = $1 AND t.column_id IS NULL`,
        [projectId],
      );
    };
    if (m) await correr(m);
    else await this.tickets.manager.transaction(correr);
  }

  async crearColumna(
    projectId: unknown,
    datos: DatosColumna,
    puedeVer: PuedeVer,
  ): Promise<Columna> {
    if (typeof projectId !== 'string' || !projectId)
      throw new BadRequestException('Elegí el proyecto.');
    this.verProyecto(projectId, puedeVer);
    await this.asegurarColumnas(projectId);
    const actuales = await this.columnasDe(projectId);
    if (actuales.length >= MAXIMO_COLUMNAS) {
      throw new BadRequestException(
        `El tablero puede tener hasta ${MAXIMO_COLUMNAS} columnas.`,
      );
    }
    const nombre = this.nombreColumna(datos.nombre);
    this.sinRepetir(actuales, nombre);
    const c = new ProjectBoardColumnEntity();
    c.id = randomUUID();
    c.projectId = projectId;
    c.name = nombre;
    c.category =
      datos.categoria === undefined
        ? 'en_curso'
        : this.categoria(datos.categoria);
    c.position = actuales.length
      ? Math.floor(Math.max(...actuales.map((x) => Number(x.position)))) + 1
      : 0;
    await this.columnasRepo.insert(c);
    return columna(c);
  }

  async editarColumna(
    id: string,
    datos: DatosColumna,
    puedeVer: PuedeVer,
  ): Promise<Columna> {
    const c = await this.cargarColumna(id, puedeVer);
    if (datos.nombre !== undefined) {
      const nombre = this.nombreColumna(datos.nombre);
      this.sinRepetir(
        (await this.columnasDe(c.projectId)).filter((x) => x.id !== c.id),
        nombre,
      );
      c.name = nombre;
    }
    const categoriaAntes = c.category;
    if (datos.categoria !== undefined)
      c.category = this.categoria(datos.categoria);
    if (datos.posicion !== undefined) {
      const p = posicionValida(datos.posicion);
      if (p === null)
        throw new BadRequestException('La posición no es válida.');
      c.position = p;
    }
    await this.tickets.manager.transaction(async (m) => {
      await m.getRepository(ProjectBoardColumnEntity).save(c);
      if (c.category !== categoriaAntes) {
        // Las tareas de la columna pasan a la categoría nueva (por ejemplo, a terminadas).
        await m
          .getRepository(ProjectTicketEntity)
          .update({ columnId: c.id }, { status: c.category });
      }
    });
    return columna(c);
  }

  /**
   * Borra una columna. Sus tareas pasan a `moverA` (otra columna del mismo tablero), que es
   * obligatoria si tiene alguna. No se puede borrar la única columna.
   */
  async eliminarColumna(
    id: string,
    moverA: string | undefined,
    puedeVer: PuedeVer,
  ): Promise<void> {
    const c = await this.cargarColumna(id, puedeVer);
    const otras = (await this.columnasDe(c.projectId)).filter(
      (x) => x.id !== c.id,
    );
    if (otras.length === 0)
      throw new BadRequestException(
        'El tablero tiene que tener al menos una columna.',
      );
    const cuantas = await this.tickets.countBy({ columnId: c.id });
    const destino = moverA ? otras.find((x) => x.id === moverA) : undefined;
    if (moverA && !destino)
      throw new BadRequestException('Elegí otra columna de este tablero.');
    if (cuantas > 0 && !destino) {
      throw new BadRequestException(
        'La columna tiene tareas: elegí a qué columna pasan.',
      );
    }
    await this.tickets.manager.transaction(async (m) => {
      if (destino && cuantas > 0) {
        const base = await this.finDeColumna(destino.id, m);
        // Al final de la otra columna, en el mismo orden que tenían.
        await m.query(
          `UPDATE tracker.project_tickets t
              SET column_id = $2, status = $3, position = $4 + o.n
             FROM (SELECT id, row_number() OVER (ORDER BY position, created_at) AS n
                     FROM tracker.project_tickets WHERE column_id = $1) o
            WHERE t.id = o.id`,
          [c.id, destino.id, destino.category, base],
        );
      }
      await m.getRepository(ProjectBoardColumnEntity).delete({ id: c.id });
    });
  }

  /** La columna donde va una tarea: la pedida (si es de ese proyecto) o la primera de la categoría. */
  async columnaPara(
    projectId: string,
    pedido: { columnId?: unknown; status?: EstadoTicket },
  ): Promise<ProjectBoardColumnEntity> {
    await this.asegurarColumnas(projectId);
    const cols = await this.columnasDe(projectId);
    if (pedido.columnId !== undefined && pedido.columnId !== null) {
      const c = cols.find((x) => x.id === pedido.columnId);
      if (!c)
        throw new BadRequestException('La columna no es de este tablero.');
      return c;
    }
    const categoria = categoriaDeEstado(pedido.status ?? 'por_hacer');
    return cols.find((x) => x.category === categoria) ?? cols[0];
  }

  /** Posición para dejar una tarea al final de la columna. */
  async finDeColumna(columnId: string, m?: EntityManager): Promise<number> {
    const raw = await (m ?? this.tickets.manager)
      .getRepository(ProjectTicketEntity)
      .createQueryBuilder('t')
      .select('MAX(t.position)', 'max')
      .where('t.column_id = :columnId', { columnId })
      .getRawOne<{ max: number | string | null }>();
    const max = raw?.max == null ? null : Number(raw.max);
    return max === null || !Number.isFinite(max) ? 0 : Math.floor(max) + 1;
  }

  /** Lugar para dejar una tarea al final del backlog o de un sprint. */
  async finDeLista(
    projectId: string,
    sprintId: string | null,
    m?: EntityManager,
  ): Promise<number> {
    const qb = (m ?? this.tickets.manager)
      .getRepository(ProjectTicketEntity)
      .createQueryBuilder('t')
      .select('MAX(t.rank)', 'max')
      .where('t.project_id = :projectId', { projectId });
    if (sprintId) qb.andWhere('t.sprint_id = :sprintId', { sprintId });
    else qb.andWhere('t.sprint_id IS NULL');
    const raw = await qb.getRawOne<{ max: number | string | null }>();
    const max = raw?.max == null ? null : Number(raw.max);
    return max === null || !Number.isFinite(max) ? 0 : Math.floor(max) + 1;
  }

  // ---------- Sprints ----------

  async sprints(projectId: string, puedeVer: PuedeVer): Promise<Sprint[]> {
    this.verProyecto(projectId, puedeVer);
    const lista = await this.sprintsRepo.find({
      where: { projectId },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
    return lista.map(sprint);
  }

  async crearSprint(
    projectId: unknown,
    datos: DatosSprint,
    puedeVer: PuedeVer,
  ): Promise<Sprint> {
    if (typeof projectId !== 'string' || !projectId)
      throw new BadRequestException('Elegí el proyecto.');
    this.verProyecto(projectId, puedeVer);
    const p = await this.proyectos.findOneBy({ id: projectId });
    if (!p) throw new BadRequestException('El proyecto no existe.');
    const existentes = await this.sprintsRepo.find({ where: { projectId } });
    const s = new ProjectSprintEntity();
    s.id = randomUUID();
    s.projectId = projectId;
    s.name =
      datos.nombre === undefined || datos.nombre === ''
        ? nombreDeSprint(p.ticketKey ?? null, existentes.length + 1)
        : this.nombreSprint(datos.nombre);
    s.goal = this.objetivo(datos.objetivo);
    s.state = 'planificado';
    s.startDate = this.fecha(datos.inicio) ?? null;
    s.endDate = this.fecha(datos.fin) ?? null;
    this.fechasBien(s);
    s.position = existentes.length
      ? Math.floor(Math.max(...existentes.map((x) => Number(x.position)))) + 1
      : 0;
    s.completedAt = null;
    await this.sprintsRepo.insert(s);
    return sprint(s);
  }

  async editarSprint(
    id: string,
    datos: DatosSprint,
    puedeVer: PuedeVer,
  ): Promise<Sprint> {
    const s = await this.cargarSprint(id, puedeVer);
    if (s.state === 'cerrado')
      throw new BadRequestException('El sprint ya se completó.');
    this.aplicar(s, datos);
    await this.sprintsRepo.save(s);
    return sprint(s);
  }

  /** Empieza un sprint planificado. Solo puede haber uno activo por proyecto. */
  async iniciarSprint(
    id: string,
    datos: DatosSprint,
    puedeVer: PuedeVer,
  ): Promise<Sprint> {
    const s = await this.cargarSprint(id, puedeVer);
    if (s.state !== 'planificado')
      throw new BadRequestException('Ese sprint ya empezó.');
    const activo = await this.sprintsRepo.findOneBy({
      projectId: s.projectId,
      state: 'activo',
    });
    if (activo) {
      throw new ConflictException(
        `Ya hay un sprint en curso (${activo.name}). Completalo antes de empezar otro.`,
      );
    }
    this.aplicar(s, datos);
    s.startDate = s.startDate ?? hoy();
    s.endDate = s.endDate ?? sumarDias(s.startDate, DIAS_SPRINT);
    this.fechasBien(s);
    s.state = 'activo';
    try {
      await this.sprintsRepo.save(s);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ConflictException(
          'Ya hay un sprint en curso. Completalo antes de empezar otro.',
        );
      }
      throw e;
    }
    return sprint(s);
  }

  /**
   * Completa el sprint en curso. Las tareas terminadas quedan en él; las demás pasan a `moverA`
   * (un sprint planificado del mismo proyecto) o, si no se elige, al backlog.
   */
  async completarSprint(
    id: string,
    moverA: unknown,
    puedeVer: PuedeVer,
    puedeCompletar: PuedeVer,
    quien = 'Alguien',
  ): Promise<{ sprint: Sprint; terminadas: number; movidas: number }> {
    const s = await this.cargarSprint(id, puedeVer);
    if (!puedeCompletar(s.projectId))
      throw new ForbiddenException(
        'Solo el admin, QA o el PM del proyecto pueden completar el sprint.',
      );
    if (s.state !== 'activo')
      throw new BadRequestException('Ese sprint no está en curso.');
    let destino: ProjectSprintEntity | null = null;
    if (moverA !== undefined && moverA !== null && moverA !== '') {
      if (typeof moverA !== 'string')
        throw new BadRequestException('El sprint de destino no es válido.');
      destino = await this.sprintsRepo.findOneBy({
        id: moverA,
        projectId: s.projectId,
        state: 'planificado',
      });
      if (!destino)
        throw new BadRequestException(
          'Elegí un sprint planificado de este proyecto.',
        );
    }
    let terminadas = 0;
    let movidas = 0;
    const cambiadas: ProjectTicketEntity[] = [];
    await this.tickets.manager.transaction(async (m) => {
      const repo = m.getRepository(ProjectTicketEntity);
      terminadas = await repo.countBy({ sprintId: s.id, status: 'hecho' });
      const pendientes = await repo.find({
        where: { sprintId: s.id, status: Not('hecho') },
        order: { rank: 'ASC' },
      });
      movidas = pendientes.length;
      cambiadas.push(...pendientes);
      let lugar = await this.finDeLista(s.projectId, destino?.id ?? null, m);
      for (const t of pendientes) {
        await repo.update(
          { id: t.id },
          { sprintId: destino?.id ?? null, rank: lugar++ },
        );
      }
      s.state = 'cerrado';
      s.completedAt = new Date();
      await m.getRepository(ProjectSprintEntity).save(s);
    });
    for (const t of cambiadas) {
      await this.actividad.cambios(
        t.id,
        t,
        { ...t, sprintId: destino?.id ?? null },
        quien,
      );
    }
    return { sprint: sprint(s), terminadas, movidas };
  }

  /** Borra un sprint que todavía no empezó: sus tareas vuelven al backlog. */
  async eliminarSprint(id: string, puedeVer: PuedeVer): Promise<void> {
    const s = await this.cargarSprint(id, puedeVer);
    if (s.state !== 'planificado') {
      throw new BadRequestException(
        'Solo se puede borrar un sprint que no empezó. El que está en curso se completa.',
      );
    }
    await this.tickets.manager.transaction(async (m) => {
      const repo = m.getRepository(ProjectTicketEntity);
      const suyas = await repo.find({
        where: { sprintId: s.id },
        order: { rank: 'ASC' },
      });
      let lugar = await this.finDeLista(s.projectId, null, m);
      for (const t of suyas) {
        await repo.update({ id: t.id }, { sprintId: null, rank: lugar++ });
      }
      await m.getRepository(ProjectSprintEntity).delete({ id: s.id });
    });
  }

  /** Sprint al que se puede mandar una tarea: del mismo proyecto y no completado. */
  async sprintPara(
    projectId: string,
    sprintId: unknown,
  ): Promise<string | null> {
    if (sprintId === null || sprintId === '') return null;
    if (typeof sprintId !== 'string')
      throw new BadRequestException('El sprint no es válido.');
    const s = await this.sprintsRepo.findOneBy({ id: sprintId, projectId });
    if (!s) throw new BadRequestException('El sprint no es de este proyecto.');
    if (s.state === 'cerrado')
      throw new BadRequestException('Ese sprint ya se completó.');
    return s.id;
  }

  /** Nombres de las columnas, para las respuestas de tareas. */
  async nombresDeColumnas(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const cols = await this.columnasRepo.find({
      where: { id: In(ids) },
      select: { id: true, name: true },
    });
    return new Map(cols.map((c) => [c.id, c.name]));
  }

  // ---------- Ayudas ----------

  private columnasDe(projectId: string) {
    return this.columnasRepo.find({
      where: { projectId },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
  }

  private verProyecto(projectId: string, puedeVer: PuedeVer) {
    if (!projectId || !puedeVer(projectId))
      throw new NotFoundException('Tablero no encontrado.');
  }

  private async cargarColumna(id: string, puedeVer: PuedeVer) {
    const c = await this.columnasRepo.findOneBy({ id });
    if (!c || !puedeVer(c.projectId))
      throw new NotFoundException('Columna no encontrada.');
    return c;
  }

  private async cargarSprint(id: string, puedeVer: PuedeVer) {
    const s = await this.sprintsRepo.findOneBy({ id });
    if (!s || !puedeVer(s.projectId))
      throw new NotFoundException('Sprint no encontrado.');
    return s;
  }

  private aplicar(s: ProjectSprintEntity, datos: DatosSprint) {
    if (datos.nombre !== undefined) s.name = this.nombreSprint(datos.nombre);
    if (datos.objetivo !== undefined) s.goal = this.objetivo(datos.objetivo);
    const inicio = this.fecha(datos.inicio);
    if (inicio !== undefined) s.startDate = inicio;
    const fin = this.fecha(datos.fin);
    if (fin !== undefined) s.endDate = fin;
    if (datos.posicion !== undefined) {
      const p = posicionValida(datos.posicion);
      if (p === null)
        throw new BadRequestException('La posición no es válida.');
      s.position = p;
    }
    this.fechasBien(s);
  }

  private fechasBien(s: ProjectSprintEntity) {
    const error = fechasDeSprint(s.startDate, s.endDate);
    if (error) throw new BadRequestException(error);
  }

  private nombreColumna(valor: unknown) {
    const n = nombreValido(valor, LARGO_MAXIMO_COLUMNA);
    if (!n)
      throw new BadRequestException(
        `El nombre de la columna es obligatorio (hasta ${LARGO_MAXIMO_COLUMNA} caracteres).`,
      );
    return n;
  }

  private sinRepetir(columnas: ProjectBoardColumnEntity[], nombre: string) {
    const igual = (x: string) =>
      x.localeCompare(nombre, 'es', { sensitivity: 'base' }) === 0;
    if (columnas.some((c) => igual(c.name)))
      throw new BadRequestException('Ya hay una columna con ese nombre.');
  }

  private nombreSprint(valor: unknown) {
    const n = nombreValido(valor, LARGO_MAXIMO_SPRINT);
    if (!n)
      throw new BadRequestException(
        `El nombre del sprint es obligatorio (hasta ${LARGO_MAXIMO_SPRINT} caracteres).`,
      );
    return n;
  }

  private objetivo(valor: unknown) {
    if (valor === undefined || valor === null) return '';
    if (typeof valor !== 'string' || valor.length > LARGO_MAXIMO_OBJETIVO) {
      throw new BadRequestException(
        `El objetivo puede tener hasta ${LARGO_MAXIMO_OBJETIVO} caracteres.`,
      );
    }
    return valor.trim();
  }

  private categoria(valor: unknown): CategoriaColumna {
    if (!esCategoria(valor))
      throw new BadRequestException('El tipo de columna no es válido.');
    return valor;
  }

  private fecha(valor: unknown): string | null | undefined {
    const r = fechaValida(valor);
    if (r === undefined) return undefined;
    if ('error' in r) throw new BadRequestException(r.error);
    return r.fecha;
  }
}

const columna = (c: ProjectBoardColumnEntity): Columna => ({
  id: c.id,
  projectId: c.projectId,
  nombre: c.name,
  categoria: c.category,
  posicion: Number(c.position),
});

const sprint = (s: ProjectSprintEntity): Sprint => ({
  id: s.id,
  projectId: s.projectId,
  nombre: s.name,
  objetivo: s.goal,
  estado: s.state,
  inicio: s.startDate,
  fin: s.endDate,
  posicion: Number(s.position),
  completadoEl: s.completedAt,
});
