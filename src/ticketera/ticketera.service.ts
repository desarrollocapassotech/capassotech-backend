import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import type { App } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { In, Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service';
import { FIREBASE_ADMIN } from '../auth/firebase-admin.provider';
import {
  enviarAUnoPorUno,
  mailsPorColaborador,
} from '../common/collaborator-emails';
import { ResendService } from '../common/resend.service';
import {
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectCollaboratorRole,
  ProjectEntity,
  ProjectTicketAttachmentEntity,
  ProjectTicketCommentEntity,
  ProjectTicketDocumentEntity,
  ProjectTicketEntity,
  UserRole,
  type EstadoTicket,
  type PrioridadTicket,
  type TipoTicket,
} from '../database/entities';
import {
  CARPETA_IMAGENES,
  TAMANIO_MAXIMO_IMAGEN,
  contenidoValido,
  sanearHtml,
  tipoDeImagen,
  tituloValido,
} from '../documentos/documentos';
import {
  CARPETA_ADJUNTOS,
  NOMBRE_ESTADO,
  NOMBRE_PRIORIDAD,
  TAMANIO_MAXIMO_ADJUNTO,
  TAMANIO_MAXIMO_COMENTARIO,
  CLAVE_VALIDA,
  categoriaDeEstado,
  codigoDe,
  esEstado,
  esPrioridad,
  esTipo,
  nivelDe,
  NOMBRE_TIPO,
  tipoDelPadre,
  extensionDe,
  fechaValida,
  interesados,
  nombreDeArchivo,
  normalizarCodigo,
  ponerMenciones,
  posicionValida,
  separarMenciones,
  tipoDeAdjunto,
} from './ticketera';
import {
  correoDeAsignacion,
  correoDeCambioDeEstado,
  correoDeComentario,
  textoPlano,
  type DatosAviso,
} from './ticketera.templates';
import { TableroService } from './tablero.service';
import { ActividadService } from './actividad.service';
import { GithubService } from '../github/github.service';
import type { DestinoPorPR } from '../github/github';
import { DocumentosService } from '../documentos/documentos.service';

/** Cuántos documentos se pueden vincular a una tarea. */
export const MAXIMO_DOCUMENTOS_POR_TAREA = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ven y trabajan los tickets de todos los proyectos. */
export const ROLES_TODOS = [
  UserRole.ADMIN,
  UserRole.ANALISTA_FUNCIONAL,
  UserRole.QA_TESTER,
];
/** Cargan horas: pueden buscar una tarea por su código aunque no entren a Tareas. */
export const ROLES_INTERNOS = Object.values(UserRole).filter(
  (r) => r !== UserRole.CLIENT,
);
/** Ven y trabajan los tickets de los proyectos donde están asignados. */
export const ROLES_MIEMBROS = [UserRole.COLABORADOR, UserRole.PROJECT_MANAGER];
/**
 * Líderes: arman épicas e historias de usuario (el resto crea las subtareas). También el PM de
 * cada proyecto, en el suyo. QA también (pedido de Elías, 12-2026). Igual que ROLES_LIDERES en
 * el front.
 */
export const ROLES_LIDERES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.PROJECT_MANAGER,
  UserRole.ANALISTA_FUNCIONAL,
  UserRole.QA_TESTER,
];

/**
 * Roles que pueden entrar a Tareas: todos los internos que trabajan en proyectos (abierta a todos
 * en 12-2026). Igual que ROLES_TICKETS en el front.
 */
export const ROLES_HABILITADOS: UserRole[] = [
  ...ROLES_TODOS,
  ...ROLES_MIEMBROS,
];

/**
 * Avisos por mail (asignación, comentario y cambio de estado). Prendidos el 23/12/2026 a pedido de
 * Elías; para apagarlos, pasar a false.
 */
export const AVISOS_POR_MAIL = true;

export interface Autor {
  uid: string;
  email: string;
}

export interface DatosTicket {
  projectId?: unknown;
  title?: unknown;
  descriptionHtml?: unknown;
  type?: unknown;
  status?: unknown;
  priority?: unknown;
  assigneeId?: unknown;
  dueDate?: unknown;
  /** Horas estimadas; null para sacarlas. */
  estimatedHours?: unknown;
  position?: unknown;
  /** Columna del tablero (define el estado). */
  columnId?: unknown;
  /** Sprint; null: al backlog. */
  sprintId?: unknown;
  /** Orden en el backlog o el sprint. */
  rank?: unknown;
  /** Épica de una historia, o historia de una subtarea; null para sacarla. */
  parentId?: unknown;
}

export interface ResumenTicket {
  id: string;
  codigo: string;
  numero: number;
  projectId: string;
  title: string;
  type: TipoTicket;
  /** Épica (de una historia) o historia (de una subtarea). */
  parentId: string | null;
  status: EstadoTicket;
  priority: PrioridadTicket;
  assigneeId: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  /** Horas estimadas (null: sin estimar). */
  estimatedHours: number | null;
  position: number;
  columnId: string | null;
  /** Nombre de la columna del tablero donde está (su estado). */
  columnName: string | null;
  sprintId: string | null;
  rank: number;
  /** Usuario que la creó (para mostrar su foto). */
  createdByUid: string;
  createdByName: string;
  updatedByName: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Horas cargadas con el código del ticket en su proyecto. */
  horas: number;
  comentarios: number;
  adjuntos: number;
}

export interface Comentario {
  id: string;
  bodyHtml: string;
  authorName: string;
  createdAt: Date;
  updatedAt: Date;
  editado: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
}

export interface Adjunto {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: Date;
  puedeEliminar: boolean;
}

/** Un documento de la sección Documentos vinculado a la tarea. */
export interface DocumentoDeTarea {
  /** Id del vínculo (para quitarlo). */
  id: string;
  documentId: string;
  title: string;
  projectId: string;
  linkedByName: string;
  createdAt: Date;
  /** Última edición del documento. */
  updatedAt: Date;
}

export interface DetalleTicket extends ResumenTicket {
  descriptionHtml: string;
  puedeEliminar: boolean;
  comentariosLista: Comentario[];
  adjuntosLista: Adjunto[];
  /** Solo los documentos vinculados que quien pide puede leer. */
  documentosLista: DocumentoDeTarea[];
  /** Vinculados que no puede leer (no se dice cuáles). */
  documentosOcultos: number;
  horasPorPersona: Array<{ nombre: string; horas: number }>;
  /** Commits y PR de GitHub que mencionan el código de la tarea. */
  github: Awaited<ReturnType<GithubService['deLaTarea']>>;
}

export interface Asignable {
  id: string;
  nombre: string;
  /** Está asignado al proyecto (aparece primero). */
  enProyecto: boolean;
}

export interface Acceso {
  uid: string;
  /** Para ver los documentos compartidos con su correo. */
  email: string;
  nombre: string;
  esAdmin: boolean;
  colaboradorId: string | null;
  /** null: todos los proyectos. */
  proyectos: Set<string> | null;
  /** QA: puede completar sprints, como el admin y el PM del proyecto. */
  esQa: boolean;
  /** Proyectos de los que es PM. */
  pmDe: Set<string>;
  /** Rol de líder (ROLES_LIDERES): arma épicas e historias en todos sus proyectos. */
  esLider: boolean;
}

@Injectable()
export class TicketeraService {
  private readonly logger = new Logger(TicketeraService.name);

  constructor(
    @InjectRepository(ProjectTicketEntity)
    private readonly tickets: Repository<ProjectTicketEntity>,
    @InjectRepository(ProjectTicketCommentEntity)
    private readonly comentarios: Repository<ProjectTicketCommentEntity>,
    @InjectRepository(ProjectTicketAttachmentEntity)
    private readonly adjuntos: Repository<ProjectTicketAttachmentEntity>,
    @InjectRepository(ProjectTicketDocumentEntity)
    private readonly vinculos: Repository<ProjectTicketDocumentEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    @InjectRepository(ProjectCollaboratorEntity)
    private readonly asignaciones: Repository<ProjectCollaboratorEntity>,
    private readonly auth: AuthService,
    private readonly correo: ResendService,
    private readonly config: ConfigService,
    @Inject(FIREBASE_ADMIN) private readonly firebaseApp: App,
    private readonly tablero: TableroService,
    private readonly github: GithubService,
    private readonly documentosSvc: DocumentosService,
    private readonly actividad: ActividadService,
  ) {}

  onModuleInit() {
    this.github.alCambiarPR((id, destino) => this.moverPorGithub(id, destino));
  }

  /**
   * La mueve porque cambió un PR que la menciona: a la columna "En revisión" (si el tablero la
   * tiene) o a la primera de terminadas. Una tarea terminada no vuelve atrás sola.
   */
  async moverPorGithub(id: string, destino: DestinoPorPR): Promise<void> {
    const t = await this.tickets.findOneBy({ id });
    if (!t || t.status === 'hecho') return;
    const columnas = await this.tablero.columnas(t.projectId, () => true);
    const col = columnas.find((c) =>
      destino === 'hecho'
        ? c.categoria === 'hecho'
        : c.nombre.localeCompare('En revisión', 'es', {
            sensitivity: 'base',
          }) === 0,
    );
    if (!col || col.id === t.columnId) return;
    const foto = { ...t };
    const antes = t.status;
    t.columnId = col.id;
    t.status = col.categoria;
    t.position = await this.tablero.finDeColumna(col.id);
    t.updatedByName = 'GitHub';
    await this.tickets.save(t);
    await this.actividad.cambios(t.id, foto, t, 'GitHub');
    if (t.status !== antes) {
      const github = { nombre: 'GitHub', colaboradorId: null } as Acceso;
      this.avisar(() => this.avisarCambioDeEstado(t, antes, github));
    }
  }

  // ---------- Lectura ----------

  /** Proyectos donde puede trabajar con tickets (null: todos). */
  async misProyectos(autor: Autor): Promise<{ todos: boolean; ids: string[] }> {
    const a = await this.acceso(autor);
    return {
      todos: a.proyectos === null,
      ids: a.proyectos ? [...a.proyectos] : [],
    };
  }

  async listar(autor: Autor, projectId?: string): Promise<ResumenTicket[]> {
    const a = await this.acceso(autor);
    let where: Record<string, unknown> = {};
    if (projectId) {
      if (a.proyectos && !a.proyectos.has(projectId)) return [];
      where = { projectId };
    } else if (a.proyectos) {
      if (a.proyectos.size === 0) return [];
      where = { projectId: In([...a.proyectos]) };
    }
    const buscar = () =>
      this.tickets.find({
        where,
        order: { position: 'ASC', createdAt: 'DESC' },
      });
    let lista = await buscar();
    // Tareas sin columna (de antes de las columnas propias): se ubican y se vuelven a leer.
    const sinColumna = [
      ...new Set(lista.filter((t) => !t.columnId).map((t) => t.projectId)),
    ];
    if (sinColumna.length > 0) {
      for (const id of sinColumna) await this.tablero.asegurarColumnas(id);
      lista = await buscar();
    }
    return this.resumenes(lista);
  }

  async detalle(id: string, autor: Autor): Promise<DetalleTicket> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    return this.armarDetalle(t, a);
  }

  /**
   * Para Registrar horas: con el código (VTO-12) completa proyecto, título y horas estimadas.
   * Lo usa cualquier usuario interno (el controller deja afuera a los clientes), entre o no a Tareas.
   */
  async porCodigo(codigo: string) {
    // Un código que no es del tracker (de Jira, o mal escrito) es normal mientras se escribe:
    // responde "no está" sin error, así la consola no se llena de 404.
    const normalizado = normalizarCodigo(codigo);
    if (!normalizado) return { found: false as const };
    const t = await this.tickets.findOneBy({ codigo: normalizado });
    if (!t) return { found: false as const };
    return {
      found: true as const,
      id: t.id,
      codigo: t.codigo,
      projectId: t.projectId,
      title: t.title,
      estimatedHours:
        t.estimatedHours == null ? null : Number(t.estimatedHours),
    };
  }

  /**
   * Para Registrar horas: un comentario breve armado con los commits de la tarea del día de la
   * carga (o los últimos). Lo pide cualquier usuario interno; sin tarea o sin commits, null.
   */
  async sugerenciaPorCodigo(
    codigo: string,
    fecha?: string,
  ): Promise<{ sugerencia: string | null }> {
    const normalizado = normalizarCodigo(codigo);
    if (!normalizado) return { sugerencia: null };
    const t = await this.tickets.findOne({
      where: { codigo: normalizado },
      select: { id: true },
    });
    if (!t) return { sugerencia: null };
    const dia = fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : undefined;
    return { sugerencia: await this.github.sugerenciaDeHoras(t.id, dia) };
  }

  /** A quién se le puede asignar un ticket de ese proyecto: colaboradores activos. */
  async asignables(projectId: string, autor: Autor): Promise<Asignable[]> {
    const a = await this.acceso(autor);
    if (!projectId || !this.puedeVer(a, projectId)) {
      throw new ForbiddenException('No trabajás en ese proyecto.');
    }
    const [activos, delProyecto] = await Promise.all([
      this.colaboradores.find({
        where: { active: true },
        select: { id: true, name: true },
      }),
      this.asignaciones.find({ where: { projectId } }),
    ]);
    const enProyecto = new Set(delProyecto.map((x) => x.collaboratorId));
    return activos
      .map((c) => ({
        id: c.id,
        nombre: c.name,
        enProyecto: enProyecto.has(c.id),
      }))
      .sort(
        (x, y) =>
          Number(y.enProyecto) - Number(x.enProyecto) ||
          x.nombre.localeCompare(y.nombre, 'es', { sensitivity: 'base' }),
      );
  }

  // ---------- Escritura ----------

  async crear(datos: DatosTicket, autor: Autor): Promise<DetalleTicket> {
    const a = await this.acceso(autor);
    const projectId = await this.proyectoValido(datos.projectId, a);
    const title = this.titulo(datos.title);
    const t = new ProjectTicketEntity();
    t.id = randomUUID();
    t.projectId = projectId;
    t.title = title;
    t.descriptionHtml = this.descripcion(datos.descriptionHtml);
    t.type = datos.type === undefined ? 'desarrollo' : this.tipo(datos.type);
    t.parentId = this.idDePadre(datos.parentId) ?? null;
    await this.validarJerarquia(t, a, { type: null, projectId });
    const col = await this.tablero.columnaPara(projectId, {
      columnId: datos.columnId,
      status:
        datos.status === undefined ? 'por_hacer' : this.estado(datos.status),
    });
    t.columnId = col.id;
    t.status = col.category;
    t.sprintId =
      datos.sprintId === undefined
        ? null
        : await this.tablero.sprintPara(projectId, datos.sprintId);
    t.rank = await this.tablero.finDeLista(projectId, t.sprintId);
    t.priority =
      datos.priority === undefined ? 'media' : this.prioridad(datos.priority);
    t.assigneeId = await this.responsable(datos.assigneeId ?? null);
    t.dueDate = this.fecha(datos.dueDate) ?? null;
    t.estimatedHours = this.estimadas(datos.estimatedHours) ?? null;
    t.position = await this.tablero.finDeColumna(col.id);
    t.createdByUid = a.uid;
    t.createdByName = a.nombre;
    t.updatedByName = null;
    await this.insertarConCodigo(t);
    await this.actividad.creada(t.id, a.nombre);
    const guardado = await this.cargar(t.id, a);
    if (guardado.assigneeId && guardado.assigneeId !== a.colaboradorId) {
      this.avisar(() => this.avisarAsignacion(guardado, a));
    }
    return this.armarDetalle(guardado, a);
  }

  /**
   * Le pone el código (<clave del proyecto>-<número>) y la guarda. El número sigue al mayor ya
   * usado con esa clave, en Tareas o en horas cargadas (las tareas de Jira): así una tarea nueva
   * nunca repite un código que ya tiene horas. Un candado por clave evita dos iguales a la vez.
   */
  private async insertarConCodigo(t: ProjectTicketEntity) {
    const p = await this.proyectos.findOneBy({ id: t.projectId });
    const clave = p?.ticketKey ?? null;
    if (!clave || !CLAVE_VALIDA.test(clave)) {
      throw new BadRequestException(
        'El proyecto no tiene clave de tareas (como VTO o FAK). Cargala en el proyecto y probá de nuevo.',
      );
    }
    await this.tickets.manager.transaction(async (m) => {
      await m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `ticketera:${clave}`,
      ]);
      const [fila] = await m.query<Array<{ maximo: number | null }>>(
        `SELECT GREATEST(
            (SELECT max(numero) FROM tracker.project_tickets WHERE codigo LIKE $1 || '-%'),
            (SELECT max((substring(upper(trim(task_id)) FROM '^' || $1 || '-([0-9]{1,9})$'))::int)
               FROM tracker.time_entries WHERE upper(trim(task_id)) LIKE $1 || '-%')
          )::int AS maximo`,
        [clave],
      );
      // Sigue al mayor ya usado, pero nunca antes del primer número del proyecto.
      t.numero = Math.max((Number(fila?.maximo) || 0) + 1, p?.ticketStart ?? 1);
      t.codigo = codigoDe(clave, t.numero);
      await m.getRepository(ProjectTicketEntity).insert(t);
    });
  }

  async editar(
    id: string,
    datos: DatosTicket,
    autor: Autor,
  ): Promise<DetalleTicket> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const antes = {
      status: t.status,
      assigneeId: t.assigneeId,
      columnId: t.columnId,
      sprintId: t.sprintId,
      type: t.type,
      projectId: t.projectId,
      parentId: t.parentId,
    };
    let cambio = false;

    if (datos.projectId !== undefined && datos.projectId !== t.projectId) {
      t.projectId = await this.proyectoValido(datos.projectId, a);
      // En el otro tablero: la primera columna de la misma categoría, y al backlog.
      t.columnId = null;
      t.sprintId = null;
      cambio = true;
    }
    if (datos.title !== undefined) {
      t.title = this.titulo(datos.title);
      cambio = true;
    }
    if (datos.descriptionHtml !== undefined) {
      t.descriptionHtml = this.descripcion(datos.descriptionHtml);
      cambio = true;
    }
    if (datos.type !== undefined) {
      t.type = this.tipo(datos.type);
      cambio = true;
    }
    const padre = this.idDePadre(datos.parentId);
    if (padre !== undefined) {
      t.parentId = padre;
      cambio = true;
    }
    if (
      t.type !== antes.type ||
      t.projectId !== antes.projectId ||
      t.parentId !== antes.parentId
    ) {
      await this.validarJerarquia(t, a, antes);
    }
    if (datos.priority !== undefined) {
      t.priority = this.prioridad(datos.priority);
      cambio = true;
    }
    if (datos.assigneeId !== undefined) {
      t.assigneeId = await this.responsable(datos.assigneeId);
      cambio = true;
    }
    const fecha = this.fecha(datos.dueDate);
    if (fecha !== undefined) {
      t.dueDate = fecha;
      cambio = true;
    }
    const estimadas = this.estimadas(datos.estimatedHours);
    if (estimadas !== undefined) {
      t.estimatedHours = estimadas;
      cambio = true;
    }
    // Columna: la pedida; si solo vino el estado, la primera de esa categoría (si cambió).
    const estadoPedido =
      datos.status === undefined ? undefined : this.estado(datos.status);
    if (
      datos.columnId !== undefined ||
      !t.columnId ||
      (estadoPedido !== undefined &&
        categoriaDeEstado(estadoPedido) !== categoriaDeEstado(t.status))
    ) {
      const col = await this.tablero.columnaPara(t.projectId, {
        columnId: datos.columnId,
        status: estadoPedido ?? t.status,
      });
      t.columnId = col.id;
      t.status = col.category;
    }
    if (t.columnId !== antes.columnId) cambio = true;
    if (datos.position !== undefined) {
      const posicion = posicionValida(datos.position);
      if (posicion === null)
        throw new BadRequestException('La posición no es válida.');
      t.position = posicion;
    } else if (t.columnId !== antes.columnId) {
      // Pasó a otra columna sin decir dónde: va al final.
      t.position = await this.tablero.finDeColumna(t.columnId);
    }
    if (datos.sprintId !== undefined) {
      t.sprintId = await this.tablero.sprintPara(t.projectId, datos.sprintId);
    }
    if (t.sprintId !== antes.sprintId) cambio = true;
    if (datos.rank !== undefined) {
      const lugar = posicionValida(datos.rank);
      if (lugar === null)
        throw new BadRequestException('El lugar en la lista no es válido.');
      t.rank = lugar;
    } else if (t.sprintId !== antes.sprintId) {
      t.rank = await this.tablero.finDeLista(t.projectId, t.sprintId);
    }
    if (cambio) t.updatedByName = a.nombre;
    await this.tickets.save(t);
    const guardado = await this.cargar(id, a);
    await this.actividad.cambios(t.id, antes, guardado, a.nombre);

    if (
      guardado.assigneeId &&
      guardado.assigneeId !== antes.assigneeId &&
      guardado.assigneeId !== a.colaboradorId
    ) {
      this.avisar(() => this.avisarAsignacion(guardado, a));
    }
    if (guardado.status !== antes.status) {
      this.avisar(() => this.avisarCambioDeEstado(guardado, antes.status, a));
    }
    return this.armarDetalle(guardado, a);
  }

  async eliminar(id: string, autor: Autor): Promise<void> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    if (!this.puedeEliminar(t, a)) {
      throw new ForbiddenException(
        'Solo un admin o quien creó la tarea la puede borrar.',
      );
    }
    const archivos = await this.adjuntos.find({ where: { ticketId: t.id } });
    await this.tickets.delete({ id: t.id });
    for (const archivo of archivos) {
      this.enSegundoPlano(this.borrarArchivo(archivo.storagePath));
    }
  }

  // ---------- Comentarios ----------

  async comentar(
    id: string,
    body: { bodyHtml?: unknown },
    autor: Autor,
  ): Promise<Comentario> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const c = new ProjectTicketCommentEntity();
    c.id = randomUUID();
    c.ticketId = t.id;
    const { html, mencionados } = await this.comentarioValido(body.bodyHtml);
    c.bodyHtml = html;
    c.authorUid = a.uid;
    c.authorName = a.nombre;
    const guardado = await this.comentarios.save(c);
    this.avisar(() => this.avisarComentario(t, guardado, a, mencionados));
    return this.comentario(guardado, a);
  }

  async editarComentario(
    id: string,
    comentarioId: string,
    body: { bodyHtml?: unknown },
    autor: Autor,
  ): Promise<Comentario> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const c = await this.comentarios.findOneBy({
      id: comentarioId,
      ticketId: t.id,
    });
    if (!c) throw new NotFoundException('Comentario no encontrado.');
    if (c.authorUid !== a.uid)
      throw new ForbiddenException('Solo quien lo escribió lo puede editar.');
    const antes = new Set(
      separarMenciones(c.bodyHtml).menciones.map((m) => m.id),
    );
    const { html, mencionados } = await this.comentarioValido(body.bodyHtml);
    c.bodyHtml = html;
    const guardado = await this.comentarios.save(c);
    // Al editar, solo avisa a quien se menciona por primera vez.
    const nuevos = mencionados.filter((x) => !antes.has(x));
    if (nuevos.length) {
      this.avisar(() => this.avisarMenciones(t, guardado, a, nuevos));
    }
    return this.comentario(guardado, a);
  }

  async borrarComentario(
    id: string,
    comentarioId: string,
    autor: Autor,
  ): Promise<void> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const c = await this.comentarios.findOneBy({
      id: comentarioId,
      ticketId: t.id,
    });
    if (!c) throw new NotFoundException('Comentario no encontrado.');
    if (c.authorUid !== a.uid && !a.esAdmin) {
      throw new ForbiddenException(
        'Solo quien lo escribió o un admin lo puede borrar.',
      );
    }
    await this.comentarios.delete({ id: c.id });
  }

  // ---------- Adjuntos ----------

  async adjuntar(
    id: string,
    archivo: { buffer: Buffer; size: number; originalname: string } | undefined,
    autor: Autor,
  ): Promise<Adjunto> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    if (!archivo?.buffer?.length)
      throw new BadRequestException('Falta el archivo.');
    if (archivo.size > TAMANIO_MAXIMO_ADJUNTO) {
      throw new BadRequestException('El archivo no puede pesar más de 10 MB.');
    }
    // multer entrega el nombre en latin1.
    const nombre = nombreDeArchivo(
      Buffer.from(archivo.originalname ?? '', 'latin1').toString('utf8'),
    );
    const extension = extensionDe(nombre);
    const tipo = tipoDeAdjunto(nombre);
    const path = `${CARPETA_ADJUNTOS}/${t.id}/${randomUUID()}${extension ? `.${extension}` : ''}`;
    // Sin token de descarga: el archivo no tiene URL pública, baja por el backend.
    await getStorage(this.firebaseApp)
      .bucket()
      .file(path)
      .save(archivo.buffer, { contentType: tipo });
    const adj = new ProjectTicketAttachmentEntity();
    adj.id = randomUUID();
    adj.ticketId = t.id;
    adj.storagePath = path;
    adj.fileName = nombre;
    adj.contentType = tipo;
    adj.sizeBytes = archivo.size;
    adj.uploadedByUid = a.uid;
    adj.uploadedByName = a.nombre;
    const guardado = await this.adjuntos.save(adj);
    return this.adjunto(guardado, t, a);
  }

  async archivo(id: string, adjuntoId: string, autor: Autor) {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const adj = await this.adjuntos.findOneBy({
      id: adjuntoId,
      ticketId: t.id,
    });
    if (!adj) throw new NotFoundException('Adjunto no encontrado.');
    const [buffer] = await getStorage(this.firebaseApp)
      .bucket()
      .file(adj.storagePath)
      .download();
    return { buffer, nombre: adj.fileName, tipo: adj.contentType };
  }

  async borrarAdjunto(
    id: string,
    adjuntoId: string,
    autor: Autor,
  ): Promise<void> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const adj = await this.adjuntos.findOneBy({
      id: adjuntoId,
      ticketId: t.id,
    });
    if (!adj) throw new NotFoundException('Adjunto no encontrado.');
    if (!this.puedeBorrarAdjunto(adj, a)) {
      throw new ForbiddenException(
        'Solo quien lo subió o un admin lo puede borrar.',
      );
    }
    await this.adjuntos.delete({ id: adj.id });
    this.enSegundoPlano(this.borrarArchivo(adj.storagePath));
  }

  // ---------- Documentos vinculados ----------

  /**
   * Vincula un documento de la sección Documentos. Lo puede hacer quien ve la tarea y además puede
   * leer el documento (si no lo ve, para él no existe). El documento no cambia ni se copia.
   */
  async vincularDocumento(
    id: string,
    body: { documentId?: unknown },
    autor: Autor,
  ): Promise<DocumentoDeTarea> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const documentId = body.documentId;
    if (typeof documentId !== 'string' || !UUID.test(documentId))
      throw new BadRequestException('Elegí un documento.');
    const legibles = await this.documentosSvc.legibles([documentId], a);
    const doc = legibles.get(documentId);
    if (!doc) throw new NotFoundException('No encontramos ese documento.');
    const existente = await this.vinculos.findOneBy({
      ticketId: t.id,
      documentId,
    });
    if (existente) return this.documentoDeTarea(existente, doc);
    const cantidad = await this.vinculos.countBy({ ticketId: t.id });
    if (cantidad >= MAXIMO_DOCUMENTOS_POR_TAREA) {
      throw new BadRequestException(
        `Una tarea puede tener hasta ${MAXIMO_DOCUMENTOS_POR_TAREA} documentos.`,
      );
    }
    const v = await this.vinculos.save(
      this.vinculos.create({
        id: randomUUID(),
        ticketId: t.id,
        documentId,
        linkedByUid: a.uid,
        linkedByName: a.nombre,
      }),
    );
    return this.documentoDeTarea(v, doc);
  }

  /** Saca el documento de la tarea (el documento sigue en Documentos). */
  async quitarDocumento(
    id: string,
    vinculoId: string,
    autor: Autor,
  ): Promise<void> {
    const a = await this.acceso(autor);
    const t = await this.cargar(id, a);
    const v = await this.vinculos.findOneBy({ id: vinculoId, ticketId: t.id });
    // Si no puede leer el documento, tampoco ve el vínculo.
    if (!v || !(await this.documentosSvc.legibles([v.documentId], a)).size)
      throw new NotFoundException('Ese documento no está en la tarea.');
    await this.vinculos.delete({ id: v.id });
  }

  /** Los documentos de la tarea que puede leer, y cuántos más hay que no. */
  private async documentosDe(
    t: ProjectTicketEntity,
    a: Acceso,
  ): Promise<{ lista: DocumentoDeTarea[]; ocultos: number }> {
    let vinculos: ProjectTicketDocumentEntity[] = [];
    try {
      vinculos = await this.vinculos.find({
        where: { ticketId: t.id },
        order: { createdAt: 'ASC' },
      });
    } catch (e) {
      // Sin la migración todavía: la tarea se ve igual, sin documentos.
      if ((e as { code?: string })?.code !== '42P01') throw e;
    }
    if (vinculos.length === 0) return { lista: [], ocultos: 0 };
    const legibles = await this.documentosSvc.legibles(
      vinculos.map((v) => v.documentId),
      a,
    );
    const lista: DocumentoDeTarea[] = [];
    for (const v of vinculos) {
      const doc = legibles.get(v.documentId);
      if (doc) lista.push(this.documentoDeTarea(v, doc));
    }
    return { lista, ocultos: vinculos.length - lista.length };
  }

  private documentoDeTarea(
    v: ProjectTicketDocumentEntity,
    doc: { title: string; projectId: string; updatedAt: Date },
  ): DocumentoDeTarea {
    return {
      id: v.id,
      documentId: v.documentId,
      title: doc.title,
      projectId: doc.projectId,
      linkedByName: v.linkedByName,
      createdAt: v.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /** Imagen para la descripción o un comentario: misma carpeta y reglas que Documentos. */
  async subirImagen(
    archivo: { buffer: Buffer; size: number } | undefined,
    autor: Autor,
  ): Promise<{ url: string }> {
    await this.acceso(autor);
    if (!archivo?.buffer?.length)
      throw new BadRequestException('Falta la imagen.');
    if (archivo.size > TAMANIO_MAXIMO_IMAGEN) {
      throw new BadRequestException('La imagen no puede pesar más de 5 MB.');
    }
    const tipo = tipoDeImagen(archivo.buffer);
    if (!tipo)
      throw new BadRequestException(
        'La imagen tiene que ser PNG, JPG, GIF o WebP.',
      );
    const url = await this.auth.uploadProfileImage(
      archivo.buffer,
      tipo.mime,
      `${CARPETA_IMAGENES}/${randomUUID()}.${tipo.extension}`,
    );
    return { url };
  }

  // ---------- Permisos ----------

  async acceso(autor: Autor): Promise<Acceso> {
    const perfil = await this.auth.getProfile(autor.uid, autor.email);
    const roles = perfil.roles;
    const colaborador = await this.colaboradores.findOneBy({
      userId: autor.uid,
    });
    const nombre = colaborador?.name || perfil.name || autor.email || 'Alguien';
    const asignaciones = colaborador
      ? await this.asignaciones.find({
          where: { collaboratorId: colaborador.id },
        })
      : [];
    const base = {
      uid: autor.uid,
      email: autor.email ?? '',
      nombre,
      esAdmin: roles.includes(UserRole.ADMIN),
      esQa: roles.includes(UserRole.QA_TESTER),
      esLider: roles.some((r) => ROLES_LIDERES.includes(r)),
      pmDe: new Set(
        asignaciones
          .filter((x) => x.role === ProjectCollaboratorRole.MANAGER)
          .map((x) => x.projectId),
      ),
      colaboradorId: colaborador?.id ?? null,
    };
    if (!roles.some((r) => ROLES_HABILITADOS.includes(r))) {
      throw new ForbiddenException('No tenés acceso a las tareas.');
    }
    if (roles.some((r) => ROLES_TODOS.includes(r)))
      return { ...base, proyectos: null };
    if (!roles.some((r) => ROLES_MIEMBROS.includes(r))) {
      throw new ForbiddenException('No tenés acceso a las tareas.');
    }
    const proyectos = new Set(asignaciones.map((x) => x.projectId));
    return { ...base, proyectos };
  }

  /** Completar un sprint: solo el admin, QA o el PM del proyecto. */
  puedeCompletarSprint(a: Acceso, projectId: string) {
    return a.esAdmin || a.esQa || a.pmDe.has(projectId);
  }

  /** Épicas e historias: los líderes y el PM del proyecto. */
  puedeArmarHistorias(a: Acceso, projectId: string) {
    return a.esLider || a.pmDe.has(projectId);
  }

  /** El id de la épica o historia que vino; null para sacarla, undefined si no vino. */
  private idDePadre(valor: unknown): string | null | undefined {
    if (valor === undefined) return undefined;
    if (valor === null || valor === '') return null;
    if (typeof valor !== 'string')
      throw new BadRequestException('La tarea de arriba no es válida.');
    return valor;
  }

  /**
   * Épica > historia > subtarea. Las épicas e historias las arman los líderes; la historia va en
   * una épica y la subtarea en una historia (o sueltas), del mismo proyecto. Una con hijas no
   * cambia de nivel ni de proyecto (quedarían mal colgadas).
   */
  private async validarJerarquia(
    t: ProjectTicketEntity,
    a: Acceso,
    antes: { type: TipoTicket | null; projectId: string },
  ) {
    const nombre = NOMBRE_TIPO[t.type].toLowerCase();
    if (
      nivelDe(t.type) < 2 &&
      t.type !== antes.type &&
      !this.puedeArmarHistorias(a, t.projectId)
    ) {
      throw new ForbiddenException(
        'Las épicas e historias de usuario las crean los líderes del proyecto.',
      );
    }
    if (antes.type !== null) {
      const hijas = await this.tickets.countBy({ parentId: t.id });
      if (hijas > 0 && nivelDe(t.type) !== nivelDe(antes.type)) {
        throw new BadRequestException(
          `Tiene ${antes.type === 'epica' ? 'historias' : 'subtareas'} adentro: no puede pasar a ${nombre}.`,
        );
      }
      if (hijas > 0 && t.projectId !== antes.projectId) {
        throw new BadRequestException(
          'Tiene tareas adentro: no se puede pasar a otro proyecto.',
        );
      }
    }
    if (!t.parentId) return;
    const esperado = tipoDelPadre(t.type);
    if (!esperado) {
      throw new BadRequestException('Una épica no va dentro de otra tarea.');
    }
    const padre = await this.tickets.findOneBy({ id: t.parentId });
    if (!padre || padre.id === t.id || !this.puedeVer(a, padre.projectId)) {
      throw new BadRequestException('No se encontró la tarea de arriba.');
    }
    if (padre.projectId !== t.projectId) {
      throw new BadRequestException(
        `La ${esperado === 'epica' ? 'épica' : 'historia'} es de otro proyecto.`,
      );
    }
    if (padre.type !== esperado) {
      throw new BadRequestException(
        esperado === 'epica'
          ? 'Una historia de usuario va dentro de una épica.'
          : `Una tarea de ${nombre} va dentro de una historia de usuario.`,
      );
    }
  }

  puedeVer(a: Acceso, projectId: string) {
    return a.proyectos === null || a.proyectos.has(projectId);
  }

  private puedeEliminar(t: ProjectTicketEntity, a: Acceso) {
    return a.esAdmin || t.createdByUid === a.uid;
  }

  private puedeBorrarAdjunto(adj: ProjectTicketAttachmentEntity, a: Acceso) {
    return a.esAdmin || adj.uploadedByUid === a.uid;
  }

  private async cargar(id: string, a: Acceso): Promise<ProjectTicketEntity> {
    const t = await this.tickets.findOneBy({ id });
    // Si no lo puede ver, para él no existe.
    if (!t || !this.puedeVer(a, t.projectId))
      throw new NotFoundException('Tarea no encontrada.');
    return t;
  }

  // ---------- Validaciones ----------

  private async proyectoValido(valor: unknown, a: Acceso): Promise<string> {
    if (typeof valor !== 'string' || !valor)
      throw new BadRequestException('Elegí el proyecto.');
    const p = await this.proyectos.findOneBy({ id: valor });
    if (!p) throw new BadRequestException('El proyecto no existe.');
    if (!this.puedeVer(a, p.id))
      throw new ForbiddenException('No trabajás en ese proyecto.');
    return p.id;
  }

  private titulo(valor: unknown) {
    const t = tituloValido(valor);
    if (!t)
      throw new BadRequestException(
        'El título es obligatorio (hasta 200 caracteres).',
      );
    return t;
  }

  private descripcion(valor: unknown) {
    const r = contenidoValido(valor);
    if ('error' in r)
      throw new BadRequestException(r.error.replace('documento', 'tarea'));
    return r.html;
  }

  /**
   * HTML del comentario, saneado. Las menciones (@persona) quedan con el nombre que tiene la
   * persona en la base; `mencionados` son los colaboradores que existen (para avisarles por mail).
   */
  private async comentarioValido(
    valor: unknown,
  ): Promise<{ html: string; mencionados: string[] }> {
    if (typeof valor !== 'string')
      throw new BadRequestException('Escribí el comentario.');
    if (valor.length > TAMANIO_MAXIMO_COMENTARIO * 2) {
      throw new BadRequestException('El comentario es demasiado largo.');
    }
    const separado = separarMenciones(valor);
    const ids = [...new Set(separado.menciones.map((m) => m.id))];
    const personas = ids.length
      ? await this.colaboradores.find({
          where: { id: In(ids) },
          select: { id: true, name: true },
        })
      : [];
    const html = ponerMenciones(
      sanearHtml(separado.html),
      separado.marca,
      separado.menciones,
      new Map(personas.map((p) => [p.id, p.name])),
    );
    if (!textoPlano(html) && !html.includes('<img')) {
      throw new BadRequestException('Escribí el comentario.');
    }
    if (html.length > TAMANIO_MAXIMO_COMENTARIO) {
      throw new BadRequestException('El comentario es demasiado largo.');
    }
    return { html, mencionados: personas.map((p) => p.id) };
  }

  private estado(valor: unknown): EstadoTicket {
    if (!esEstado(valor))
      throw new BadRequestException('El estado no es válido.');
    return valor;
  }

  private tipo(valor: unknown): TipoTicket {
    if (!esTipo(valor))
      throw new BadRequestException(
        'El tipo no es válido (épica, historia, desarrollo, bug, testing, reunión o análisis).',
      );
    return valor;
  }

  private prioridad(valor: unknown): PrioridadTicket {
    if (!esPrioridad(valor))
      throw new BadRequestException('La prioridad no es válida.');
    return valor;
  }

  private fecha(valor: unknown): string | null | undefined {
    const r = fechaValida(valor);
    if (r === undefined) return undefined;
    if ('error' in r) throw new BadRequestException(r.error);
    return r.fecha;
  }

  /** Horas estimadas: un número de 0 a 10000 (hasta 2 decimales), null para sacarlas. */
  private estimadas(valor: unknown): string | null | undefined {
    if (valor === undefined) return undefined;
    if (valor === null || valor === '') return null;
    const n =
      typeof valor === 'string' ? Number(valor.replace(',', '.')) : valor;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 10000) {
      throw new BadRequestException(
        'Las horas estimadas tienen que ser un número entre 0 y 10000.',
      );
    }
    return (Math.round(n * 100) / 100).toFixed(2);
  }

  private async responsable(valor: unknown): Promise<string | null> {
    if (valor === null || valor === '') return null;
    if (typeof valor !== 'string')
      throw new BadRequestException('El responsable no es válido.');
    const c = await this.colaboradores.findOneBy({ id: valor });
    if (!c) throw new BadRequestException('El responsable no existe.');
    return c.id;
  }

  // ---------- Armado de respuestas ----------

  private async resumenes(
    lista: ProjectTicketEntity[],
  ): Promise<ResumenTicket[]> {
    if (lista.length === 0) return [];
    const ids = lista.map((t) => t.id);
    const responsables = [
      ...new Set(
        lista.map((t) => t.assigneeId).filter((x): x is string => !!x),
      ),
    ];
    const columnas = [
      ...new Set(lista.map((t) => t.columnId).filter((x): x is string => !!x)),
    ];
    const [nombres, horas, comentarios, adjuntos, nombreColumna] =
      await Promise.all([
        responsables.length
          ? this.colaboradores.find({
              where: { id: In(responsables) },
              select: { id: true, name: true },
            })
          : Promise.resolve([] as CollaboratorEntity[]),
        this.horasDe(lista),
        this.contar(this.comentarios, ids),
        this.contar(this.adjuntos, ids),
        this.tablero.nombresDeColumnas(columnas),
      ]);
    const nombre = new Map(nombres.map((c) => [c.id, c.name]));
    return lista.map((t) => {
      const codigo = t.codigo;
      return {
        id: t.id,
        codigo,
        numero: t.numero,
        projectId: t.projectId,
        title: t.title,
        type: t.type,
        parentId: t.parentId,
        status: t.status,
        priority: t.priority,
        assigneeId: t.assigneeId,
        assigneeName: t.assigneeId ? (nombre.get(t.assigneeId) ?? null) : null,
        dueDate: t.dueDate,
        estimatedHours:
          t.estimatedHours == null ? null : Number(t.estimatedHours),
        position: Number(t.position),
        columnId: t.columnId,
        columnName: t.columnId ? (nombreColumna.get(t.columnId) ?? null) : null,
        sprintId: t.sprintId,
        rank: Number(t.rank),
        createdByUid: t.createdByUid,
        createdByName: t.createdByName,
        updatedByName: t.updatedByName,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        horas: horas.get(`${t.projectId}|${codigo}`) ?? 0,
        comentarios: comentarios.get(t.id) ?? 0,
        adjuntos: adjuntos.get(t.id) ?? 0,
      };
    });
  }

  /** Horas cargadas con el código de cada ticket, en el proyecto del ticket. */
  private async horasDe(
    lista: ProjectTicketEntity[],
  ): Promise<Map<string, number>> {
    const codigos = [...new Set(lista.map((t) => t.codigo))];
    const proyectos = [...new Set(lista.map((t) => t.projectId))];
    type Fila = { projectId: string; codigo: string; horas: number };
    const filas = await this.tickets.manager
      .query<Fila[]>(
        `SELECT project_id AS "projectId", upper(trim(task_id)) AS codigo, SUM(hours)::float AS horas
           FROM tracker.time_entries
          WHERE upper(trim(task_id)) = ANY($1) AND project_id = ANY($2)
          GROUP BY 1, 2`,
        [codigos, proyectos],
      )
      .catch((e: unknown) => {
        this.logger.warn(
          `No se pudieron sumar las horas de las tareas: ${(e as Error).message}`,
        );
        return [] as Array<{
          projectId: string;
          codigo: string;
          horas: number;
        }>;
      });
    return new Map(
      (
        filas as Array<{ projectId: string; codigo: string; horas: number }>
      ).map((f) => [
        `${f.projectId}|${f.codigo}`,
        Math.round(Number(f.horas) * 100) / 100,
      ]),
    );
  }

  private async contar(
    repo:
      | Repository<ProjectTicketCommentEntity>
      | Repository<ProjectTicketAttachmentEntity>,
    ids: string[],
  ): Promise<Map<string, number>> {
    const filas = await (repo as Repository<ProjectTicketCommentEntity>)
      .createQueryBuilder('x')
      .select('x.ticket_id', 'ticketId')
      .addSelect('COUNT(*)::int', 'cantidad')
      .where('x.ticket_id IN (:...ids)', { ids })
      .groupBy('x.ticket_id')
      .getRawMany<{ ticketId: string; cantidad: number }>();
    return new Map(filas.map((f) => [f.ticketId, Number(f.cantidad)]));
  }

  private async armarDetalle(
    t: ProjectTicketEntity,
    a: Acceso,
  ): Promise<DetalleTicket> {
    const [[resumen], comentarios, adjuntos, porPersona, github, documentos] =
      await Promise.all([
        this.resumenes([t]),
        this.comentarios.find({
          where: { ticketId: t.id },
          order: { createdAt: 'ASC' },
        }),
        this.adjuntos.find({
          where: { ticketId: t.id },
          order: { createdAt: 'ASC' },
        }),
        this.tickets.manager
          .query<Array<{ nombre: string; horas: number }>>(
            `SELECT collaborator_name AS nombre, SUM(hours)::float AS horas
             FROM tracker.time_entries
            WHERE upper(trim(task_id)) = $1 AND project_id = $2
            GROUP BY 1 ORDER BY 2 DESC`,
            [t.codigo, t.projectId],
          )
          .catch(() => [] as Array<{ nombre: string; horas: number }>),
        this.github.deLaTarea(t.id),
        this.documentosDe(t, a),
      ]);
    return {
      ...resumen,
      descriptionHtml: t.descriptionHtml,
      puedeEliminar: this.puedeEliminar(t, a),
      comentariosLista: comentarios.map((c) => this.comentario(c, a)),
      adjuntosLista: adjuntos.map((x) => this.adjunto(x, t, a)),
      documentosLista: documentos.lista,
      documentosOcultos: documentos.ocultos,
      github,
      horasPorPersona: (
        porPersona as Array<{ nombre: string; horas: number }>
      ).map((f) => ({
        nombre: f.nombre,
        horas: Math.round(Number(f.horas) * 100) / 100,
      })),
    };
  }

  private comentario(c: ProjectTicketCommentEntity, a: Acceso): Comentario {
    return {
      id: c.id,
      bodyHtml: c.bodyHtml,
      authorName: c.authorName,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      editado: c.updatedAt.getTime() - c.createdAt.getTime() > 1000,
      puedeEditar: c.authorUid === a.uid,
      puedeEliminar: c.authorUid === a.uid || a.esAdmin,
    };
  }

  private adjunto(
    x: ProjectTicketAttachmentEntity,
    _t: ProjectTicketEntity,
    a: Acceso,
  ): Adjunto {
    return {
      id: x.id,
      fileName: x.fileName,
      contentType: x.contentType,
      sizeBytes: x.sizeBytes,
      uploadedByName: x.uploadedByName,
      createdAt: x.createdAt,
      puedeEliminar: this.puedeBorrarAdjunto(x, a),
    };
  }

  // ---------- Avisos por mail ----------

  /** Manda un aviso en segundo plano, si los avisos por mail están prendidos. */
  private avisar(aviso: () => Promise<unknown>) {
    if (AVISOS_POR_MAIL) this.enSegundoPlano(aviso());
  }

  private enSegundoPlano(p: Promise<unknown>) {
    p.catch((e: unknown) =>
      this.logger.error(`Ticketera: ${(e as Error).message}`),
    );
  }

  private async borrarArchivo(path: string) {
    await getStorage(this.firebaseApp)
      .bucket()
      .file(path)
      .delete({ ignoreNotFound: true });
  }

  private urlFrontend() {
    return (
      this.config.get<string>('FRONTEND_PUBLIC_URL') ||
      'https://tracker.capasso.tech'
    ).replace(/\/+$/, '');
  }

  private async datosAviso(t: ProjectTicketEntity): Promise<DatosAviso> {
    const p = await this.proyectos.findOneBy({ id: t.projectId });
    return {
      codigo: t.codigo,
      titulo: t.title,
      proyecto: p?.name ?? 'su proyecto',
      enlace: `${this.urlFrontend()}/tareas/${t.id}`,
      tipo: t.type,
    };
  }

  /** Colaborador que creó el ticket (por su usuario). */
  private async idDelCreador(t: ProjectTicketEntity): Promise<string | null> {
    const c = await this.colaboradores.findOneBy({ userId: t.createdByUid });
    return c?.id ?? null;
  }

  private async mandar(ids: string[], subject: string, html: string) {
    if (ids.length === 0) return;
    const destinos = await this.colaboradores.find({
      where: { id: In(ids), active: true },
    });
    await enviarAUnoPorUno(this.correo, mailsPorColaborador(destinos), {
      subject,
      html,
    });
  }

  private async avisarAsignacion(t: ProjectTicketEntity, a: Acceso) {
    if (!t.assigneeId) return;
    const d = await this.datosAviso(t);
    await this.mandar(
      [t.assigneeId],
      `[${d.codigo}] Te asignaron: ${t.title}`,
      correoDeAsignacion({
        ...d,
        quien: a.nombre,
        estado: NOMBRE_ESTADO[t.status],
        prioridad: NOMBRE_PRIORIDAD[t.priority],
        vence: t.dueDate ? t.dueDate.split('-').reverse().join('/') : null,
      }),
    );
  }

  private async avisarCambioDeEstado(
    t: ProjectTicketEntity,
    antes: EstadoTicket,
    a: Acceso,
  ) {
    const ids = interesados(
      [t.assigneeId, await this.idDelCreador(t)],
      a.colaboradorId,
    );
    if (ids.length === 0) return;
    const d = await this.datosAviso(t);
    await this.mandar(
      ids,
      `[${d.codigo}] ${NOMBRE_ESTADO[t.status]}: ${t.title}`,
      correoDeCambioDeEstado({
        ...d,
        quien: a.nombre,
        antes: NOMBRE_ESTADO[antes],
        ahora: NOMBRE_ESTADO[t.status],
      }),
    );
  }

  /**
   * Un comentario nuevo: a los mencionados con @, un mail de "te mencionó"; al responsable y a
   * quien creó la tarea, el comentario (si no los mencionaron, para que no reciban dos). Nunca a
   * quien comentó.
   */
  private async avisarComentario(
    t: ProjectTicketEntity,
    c: ProjectTicketCommentEntity,
    a: Acceso,
    mencionados: string[],
  ) {
    const mencion = interesados(mencionados, a.colaboradorId);
    const resto = interesados(
      [t.assigneeId, await this.idDelCreador(t)],
      a.colaboradorId,
    ).filter((x) => !mencion.includes(x));
    if (mencion.length) await this.avisarMenciones(t, c, a, mencion);
    if (resto.length === 0) return;
    const d = await this.datosAviso(t);
    await this.mandar(
      resto,
      `[${d.codigo}] Nuevo comentario: ${t.title}`,
      correoDeComentario({
        ...d,
        quien: a.nombre,
        texto: textoPlano(c.bodyHtml),
      }),
    );
  }

  /** A quienes mencionaron con @ en un comentario (menos quien lo escribió). */
  private async avisarMenciones(
    t: ProjectTicketEntity,
    c: ProjectTicketCommentEntity,
    a: Acceso,
    mencionados: string[],
  ) {
    const ids = interesados(mencionados, a.colaboradorId);
    if (ids.length === 0) return;
    const d = await this.datosAviso(t);
    await this.mandar(
      ids,
      `[${d.codigo}] ${a.nombre} te mencionó: ${t.title}`,
      correoDeComentario({
        ...d,
        quien: a.nombre,
        texto: textoPlano(c.bodyHtml),
        mencion: true,
      }),
    );
  }
}
