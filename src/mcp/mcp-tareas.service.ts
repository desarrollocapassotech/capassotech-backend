import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  CollaboratorEntity,
  ProjectEntity,
  ProjectTicketEntity,
  type TipoTicket,
  TaskBillingType,
} from '../database/entities';
import { TimeEntriesService } from '../time-entries/time-entries.service';
import { TableroService, type Sprint } from '../ticketera/tablero.service';
import { DocumentosService } from '../documentos/documentos.service';
import { ExtrasService } from '../ticketera/extras.service';
import {
  ESTADOS,
  NOMBRE_ESTADO,
  NOMBRE_PRIORIDAD,
  PRIORIDADES,
  TIPOS,
} from '../ticketera/ticketera';
import {
  TicketeraService,
  type Acceso,
  type Autor,
  type DatosTicket,
} from '../ticketera/ticketera.service';
import {
  dia,
  htmlATexto,
  hoyArgentina,
  markdownAHtml,
  normalizar,
  referenciaDeTarea,
} from './mcp';

/** Resultado de una herramienta: texto corto para Claude. */
export interface Resultado {
  texto: string;
  error?: boolean;
  /** Para los adjuntos que son imágenes. */
  imagen?: { data: string; mimeType: string };
}

type Args = Record<string, unknown>;

const ENUM_ESTADO = ['por_hacer', 'en_curso', 'en_revision', 'hecho'];
const ENUM_TIPO = TIPOS as string[];
const ENUM_PRIORIDAD = PRIORIDADES as string[];

/** Cuánto texto de un documento o adjunto va por respuesta, y la imagen más grande que se manda. */
const LARGO_LECTURA = 12000;
const MAXIMO_IMAGEN = 4 * 1024 * 1024;

const camposTarea = {
  titulo: { type: 'string' },
  tipo: { type: 'string', enum: ENUM_TIPO },
  descripcion: { type: 'string', description: 'markdown' },
  responsable: { type: 'string', description: 'nombre, "yo" o "" para nadie' },
  prioridad: { type: 'string', enum: ENUM_PRIORIDAD },
  estado: {
    type: 'string',
    description: 'columna del tablero o por_hacer|en_curso|en_revision|hecho',
  },
  estimadas: { type: 'number', description: 'horas' },
  vence: { type: 'string', description: 'AAAA-MM-DD' },
  sprint: {
    type: 'string',
    description: 'nombre, "activo" o "" para el backlog',
  },
};

const camposExtra = {
  etiquetas: {
    type: 'array',
    items: { type: 'string' },
    description: 'reemplaza las que tenga (front, api, worker)',
  },
  criterios: {
    type: 'array',
    items: { type: 'string' },
    description: 'criterios de aceptación; reemplaza la lista',
  },
};

/**
 * Las herramientas del MCP. Pocas, con descripciones y respuestas cortas para gastar pocos tokens:
 * listas de una línea por tarea y el detalle completo solo al pedir una tarea.
 */
export const HERRAMIENTAS = [
  {
    name: 'proyectos',
    description: 'Proyectos que podés ver: clave, nombre y repos de GitHub.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'buscar',
    description:
      'Lista tareas (código · estado · responsable · título). Por defecto, abiertas y recientes primero.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: {
          type: 'string',
          description: 'en título, código o descripción',
        },
        proyecto: { type: 'string', description: 'clave (GYM) o nombre' },
        estado: {
          type: 'string',
          description:
            'abiertas (defecto), todas, una columna o por_hacer|en_curso|en_revision|hecho',
        },
        tipo: { type: 'string', enum: ENUM_TIPO },
        mias: { type: 'boolean', description: 'asignadas a mí' },
        responsable: {
          type: 'string',
          description: 'nombre, "yo" o "" para las sin asignar',
        },
        prioridad: { type: 'string', enum: ENUM_PRIORIDAD },
        etiqueta: { type: 'string' },
        vencidas: {
          type: 'boolean',
          description: 'con fecha pasada y sin terminar',
        },
        sprint: {
          type: 'string',
          description:
            '"activo", "backlog" o nombre (un nombre necesita proyecto)',
        },
        padre: {
          type: 'string',
          description: 'código de épica o historia: sus hijas',
        },
        limite: { type: 'integer', description: 'defecto 15, máx 50' },
        desde: { type: 'integer' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'ver',
    description:
      'Detalle de una tarea por código (GYM-12) o link: descripción, épica/historia, subtareas, comentarios, repos y commits/PR.',
    inputSchema: {
      type: 'object',
      properties: { tarea: { type: 'string' } },
      required: ['tarea'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'tablero',
    description:
      'De un proyecto: columnas, sprints abiertos y personas a las que se puede asignar.',
    inputSchema: {
      type: 'object',
      properties: {
        proyecto: { type: 'string', description: 'clave o nombre' },
      },
      required: ['proyecto'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'leer',
    description:
      'El contenido de un documento o adjunto de una tarea (texto o imagen). ver muestra los nombres.',
    inputSchema: {
      type: 'object',
      properties: {
        tarea: { type: 'string', description: 'código o link' },
        nombre: { type: 'string', description: 'del documento o adjunto' },
        desde: {
          type: 'integer',
          description: 'para seguir leyendo un texto largo',
        },
      },
      required: ['tarea', 'nombre'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'documento',
    description:
      'Crea un documento en el proyecto de una tarea y lo vincula, vincula uno que ya existe o le quita el vínculo.',
    inputSchema: {
      type: 'object',
      properties: {
        tarea: { type: 'string', description: 'código o link' },
        accion: { type: 'string', enum: ['crear', 'vincular', 'quitar'] },
        titulo: { type: 'string', description: 'al crear' },
        contenido: { type: 'string', description: 'markdown, al crear' },
        documento: {
          type: 'string',
          description: 'al vincular: link o id. Al quitar: título',
        },
      },
      required: ['tarea', 'accion'],
    },
  },
  {
    name: 'actividad',
    description:
      'Qué cambió en las tareas de un proyecto (estado, responsable, sprint). Por defecto, los últimos 7 días.',
    inputSchema: {
      type: 'object',
      properties: {
        proyecto: { type: 'string', description: 'clave o nombre' },
        desde: { type: 'string', description: 'AAAA-MM-DD' },
        hasta: { type: 'string', description: 'AAAA-MM-DD' },
      },
      required: ['proyecto'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'crear',
    description:
      'Crea una o varias tareas en un proyecto. Para armar épica > historias > subtareas en una llamada, poné ref a cada una y padreRef en las hijas. padre = código de una tarea existente.',
    inputSchema: {
      type: 'object',
      properties: {
        proyecto: { type: 'string', description: 'clave o nombre' },
        tareas: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            properties: {
              ...camposTarea,
              ...camposExtra,
              padre: { type: 'string' },
              ref: { type: 'string' },
              padreRef: { type: 'string' },
            },
            required: ['titulo'],
          },
        },
      },
      required: ['proyecto', 'tareas'],
    },
  },
  {
    name: 'actualizar',
    description:
      'Cambia una tarea (estado, responsable, campos) y/o le agrega un comentario. Solo manda lo que cambia.',
    inputSchema: {
      type: 'object',
      properties: {
        tarea: { type: 'string', description: 'código o link' },
        comentario: { type: 'string', description: 'markdown' },
        ...camposTarea,
        padre: { type: 'string', description: 'código, "" para sacarla' },
        ...camposExtra,
        marcar: {
          type: 'array',
          items: { type: 'integer' },
          description: 'números de criterios cumplidos (ver los muestra)',
        },
        desmarcar: { type: 'array', items: { type: 'integer' } },
        bloqueadaPor: {
          type: 'array',
          items: { type: 'string' },
          description: 'códigos que la bloquean (se suman)',
        },
        desbloquear: { type: 'array', items: { type: 'string' } },
      },
      required: ['tarea'],
    },
  },
  {
    name: 'horas',
    description:
      'Carga horas tuyas en una tarea. Primero llamala sin confirmar, mostrale el resumen a la persona y solo si dice que sí repetí con confirmar=true.',
    inputSchema: {
      type: 'object',
      properties: {
        tarea: { type: 'string', description: 'código o link' },
        horas: { type: 'number' },
        tipoHora: {
          type: 'string',
          description:
            'feature, internal_bug, external_bug, internal_meeting, external_meeting, support, analysis o testing. Preguntalo, no lo supongas.',
        },
        fecha: { type: 'string', description: 'AAAA-MM-DD (defecto hoy)' },
        comentario: { type: 'string' },
        confirmar: { type: 'boolean' },
      },
      required: ['tarea', 'horas', 'tipoHora'],
    },
  },
  {
    name: 'sprint',
    description:
      'Crea, inicia o completa un sprint de un proyecto. Las tareas se meten o sacan con actualizar.',
    inputSchema: {
      type: 'object',
      properties: {
        proyecto: { type: 'string', description: 'clave o nombre' },
        accion: { type: 'string', enum: ['crear', 'iniciar', 'completar'] },
        sprint: {
          type: 'string',
          description: 'nombre del sprint a iniciar o completar',
        },
        nombre: { type: 'string' },
        objetivo: { type: 'string' },
        inicio: { type: 'string', description: 'AAAA-MM-DD' },
        fin: { type: 'string', description: 'AAAA-MM-DD' },
        moverA: {
          type: 'string',
          description:
            'al completar: sprint que recibe lo pendiente (defecto, backlog)',
        },
      },
      required: ['proyecto', 'accion'],
    },
  },
];

/** "other" queda afuera: necesita un nombre propio y se carga en la web. */
const TIPOS_DE_HORA = Object.values(TaskBillingType).filter(
  (t) => t !== (TaskBillingType.OTHER as TaskBillingType),
);

const NOMBRE_CORTO: Record<TipoTicket, string> = {
  epica: 'Épica',
  historia: 'HU',
  desarrollo: 'Desarrollo',
  bug: 'Bug',
  testing: 'Testing',
  reunion: 'Reunión',
  analisis: 'Análisis',
};

const SINONIMOS_TIPO: Record<string, TipoTicket> = {
  epica: 'epica',
  historia: 'historia',
  'historia de usuario': 'historia',
  hu: 'historia',
  desarrollo: 'desarrollo',
  tarea: 'desarrollo',
  bug: 'bug',
  testing: 'testing',
  test: 'testing',
  reunion: 'reunion',
  analisis: 'analisis',
};

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const numeros = (v: unknown) => (Array.isArray(v) ? v.map(Number) : []);
const codigos = (v: unknown) =>
  Array.isArray(v) ? v.map(texto).filter(Boolean) : [];

@Injectable()
export class McpTareasService {
  private readonly logger = new Logger('MCP');

  constructor(
    private readonly ticketera: TicketeraService,
    private readonly tablero: TableroService,
    @InjectRepository(ProjectTicketEntity)
    private readonly tickets: Repository<ProjectTicketEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectosRepo: Repository<ProjectEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    private readonly documentos: DocumentosService,
    private readonly extras: ExtrasService,
    private readonly horasCargadas: TimeEntriesService,
  ) {}

  /** Corre una herramienta. Los errores de permisos o validación vuelven como texto para Claude. */
  async ejecutar(nombre: string, args: Args, autor: Autor): Promise<Resultado> {
    const r = await this.correr(nombre, args, autor);
    // Registro de uso (sin contenido): quién, qué herramienta, sobre qué tarea o proyecto.
    const sobre = [args.tarea, args.proyecto]
      .map((v) => {
        const ref = referenciaDeTarea(v);
        return ref && 'codigo' in ref
          ? ref.codigo
          : typeof v === 'string'
            ? v.slice(0, 40)
            : '';
      })
      .filter(Boolean)
      .join(' ');
    const lote = Array.isArray(args.tareas) ? ` x${args.tareas.length}` : '';
    this.logger.log(
      `${autor.uid} ${nombre}${lote}${sobre ? ` ${sobre}` : ''}${r.error ? ' ERROR' : ''}`,
    );
    return r;
  }

  private async correr(
    nombre: string,
    args: Args,
    autor: Autor,
  ): Promise<Resultado> {
    try {
      switch (nombre) {
        case 'proyectos':
          return { texto: await this.proyectos(autor) };
        case 'buscar':
          return { texto: await this.buscar(args, autor) };
        case 'ver':
          return { texto: await this.ver(args, autor) };
        case 'leer':
          return await this.leer(args, autor);
        case 'documento':
          return { texto: await this.documento(args, autor) };
        case 'horas':
          return { texto: await this.horas(args, autor) };
        case 'actividad':
          return { texto: await this.actividad(args, autor) };
        case 'tablero':
          return { texto: await this.verTablero(args, autor) };
        case 'sprint':
          return { texto: await this.sprint(args, autor) };
        case 'crear':
          return await this.crear(args, autor);
        case 'actualizar':
          return { texto: await this.actualizar(args, autor) };
        default:
          return { texto: `Herramienta desconocida: ${nombre}`, error: true };
      }
    } catch (e) {
      if (e instanceof HttpException) return { texto: e.message, error: true };
      throw e;
    }
  }

  // ---------- proyectos ----------

  private async visibles(a: Acceso): Promise<ProjectEntity[]> {
    if (a.proyectos && a.proyectos.size === 0) return [];
    const lista = await this.proyectosRepo.find({
      where: a.proyectos
        ? { id: In([...a.proyectos]), active: true }
        : { active: true },
      select: { id: true, name: true, ticketKey: true, githubRepos: true },
    });
    return lista.sort(
      (x, y) =>
        (x.ticketKey ?? '~').localeCompare(y.ticketKey ?? '~') ||
        x.name.localeCompare(y.name),
    );
  }

  async proyectos(autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const lista = await this.visibles(a);
    if (lista.length === 0) return 'No tenés proyectos asignados.';
    return lista
      .map((p) => {
        const repos = p.githubRepos?.length
          ? ` · ${p.githubRepos.join(', ')}`
          : '';
        return `${p.ticketKey ?? '(sin clave)'} · ${p.name}${repos}`;
      })
      .join('\n');
  }

  private async proyecto(valor: unknown, a: Acceso): Promise<ProjectEntity> {
    const v = texto(valor);
    if (!v)
      throw new BadRequestException('Falta el proyecto (clave o nombre).');
    const lista = await this.visibles(a);
    const n = normalizar(v);
    const exacto =
      lista.find((p) => p.ticketKey && p.ticketKey === v.toUpperCase()) ??
      lista.find((p) => normalizar(p.name) === n);
    if (exacto) return exacto;
    const parecidos = lista.filter((p) => normalizar(p.name).includes(n));
    if (parecidos.length === 1) return parecidos[0];
    const opciones = (parecidos.length ? parecidos : lista)
      .slice(0, 15)
      .map((p) => p.ticketKey ?? p.name)
      .join(', ');
    throw new BadRequestException(
      `${parecidos.length > 1 ? 'Varios proyectos coinciden' : 'Proyecto no encontrado'}: ${v}. Opciones: ${opciones}`,
    );
  }

  // ---------- horas ----------

  /** Solo para quien está conectado, aunque sea admin. No devuelve montos ni tarifas. */
  async horas(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const t = await this.tarea(args.tarea, a);
    if (!a.colaboradorId)
      throw new BadRequestException('No tenés ficha de colaborador.');
    const horas = Number(args.horas);
    if (!(horas > 0 && horas <= 24))
      throw new BadRequestException('Las horas van entre 0 y 24.');
    const tipo = TIPOS_DE_HORA.find((x) => String(x) === texto(args.tipoHora));
    if (!tipo)
      throw new BadRequestException(`tipoHora: ${TIPOS_DE_HORA.join(', ')}.`);
    const fecha = texto(args.fecha) || hoyArgentina();
    const dia = new Date(`${fecha}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(fecha) ||
      Number.isNaN(dia.getTime()) ||
      dia.toISOString().slice(0, 10) !== fecha
    )
      throw new BadRequestException('La fecha va como AAAA-MM-DD.');
    const resumen = `${horas} h de ${tipo} en ${t.codigo} «${t.title}» el ${fecha}`;
    if (args.confirmar !== true) {
      return `Todavía no se cargó nada. Confirmá con la persona: ${resumen}. Si dice que sí, repetí con confirmar=true.`;
    }
    await this.horasCargadas.create(
      {
        colaboradorId: a.colaboradorId,
        taskId: t.codigo,
        taskTitle: t.title,
        projectId: t.projectId,
        date: fecha,
        hours: horas,
        comments: texto(args.comentario) || null,
        taskBillingType: tipo,
      },
      // Sin roles a propósito: así el servicio solo deja cargar para uno mismo.
      { uid: autor.uid, roles: [] },
    );
    return `Cargadas: ${resumen}.`;
  }

  // ---------- actividad ----------

  async actividad(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const p = await this.proyecto(args.proyecto, a);
    const hasta = texto(args.hasta) || hoyArgentina();
    const desde =
      texto(args.desde) ||
      hoyArgentina(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
    const lista = await this.extras.actividadDelProyecto(
      p.id,
      desde,
      hasta,
      autor,
    );
    if (lista.length === 0) return `Sin actividad del ${desde} al ${hasta}.`;
    const lineas = lista.slice(0, 100).map((m) => {
      const que =
        m.campo === 'creada'
          ? 'creada'
          : `${m.campo}: ${m.antes} → ${m.despues}`;
      return `${dia(m.fecha)} · ${m.codigo} · ${que} · ${m.quien} · ${m.titulo}`;
    });
    if (lista.length > 100)
      lineas.push(`(${lista.length - 100} más: acotá las fechas)`);
    return lineas.join('\n');
  }

  /** Etiquetas, criterios y dependencias pedidos al crear o actualizar. */
  private async guardarExtras(
    id: string,
    args: Args,
    autor: Autor,
  ): Promise<boolean> {
    let hubo = false;
    if (args.etiquetas !== undefined) {
      await this.extras.guardarEtiquetas(id, args.etiquetas, autor);
      hubo = true;
    }
    const marcar = numeros(args.marcar);
    const desmarcar = numeros(args.desmarcar);
    if (args.criterios !== undefined || marcar.length || desmarcar.length) {
      const actuales = (await this.extras.deLaTarea(id, autor)).criterios;
      let lista = actuales;
      if (args.criterios !== undefined) {
        if (!Array.isArray(args.criterios))
          throw new BadRequestException('criterios es una lista de textos.');
        // Los que siguen iguales conservan si ya estaban cumplidos.
        lista = args.criterios.map((c) => ({
          texto: texto(c),
          hecho: actuales.some((x) => x.texto === texto(c) && x.hecho),
        }));
      }
      const fuera = [...marcar, ...desmarcar].find(
        (n) => n < 1 || n > lista.length,
      );
      if (fuera !== undefined)
        throw new BadRequestException(`No hay un criterio ${fuera}.`);
      lista = lista.map((c, i) => ({
        texto: c.texto,
        hecho: desmarcar.includes(i + 1)
          ? false
          : marcar.includes(i + 1) || c.hecho,
      }));
      await this.extras.guardarCriterios(id, lista, autor);
      hubo = true;
    }
    for (const codigo of codigos(args.bloqueadaPor)) {
      await this.extras.bloquear(id, codigo, 'bloqueada_por', autor);
      hubo = true;
    }
    for (const codigo of codigos(args.desbloquear)) {
      await this.extras.desbloquear(id, codigo, autor);
      hubo = true;
    }
    return hubo;
  }

  // ---------- documentos y adjuntos ----------

  async leer(args: Args, autor: Autor): Promise<Resultado> {
    const a = await this.ticketera.acceso(autor);
    const t = await this.tarea(args.tarea, a);
    const d = await this.ticketera.detalle(t.id, autor);
    const elegido = this.porNombre(
      [
        ...d.documentosLista.map((x) => ({
          nombre: x.title,
          documentId: x.documentId,
          adjunto: null,
        })),
        ...d.adjuntosLista.map((x) => ({
          nombre: x.fileName,
          documentId: null,
          adjunto: x,
        })),
      ],
      args.nombre,
      'documentos ni adjuntos',
    );
    const desde = Math.max(0, Number(args.desde) || 0);
    if (elegido.documentId) {
      const doc = await this.documentos.detalle(elegido.documentId, autor);
      const cuerpo = htmlATexto(doc.contentHtml, Number.MAX_SAFE_INTEGER);
      return { texto: this.tramo(doc.title, cuerpo, desde) };
    }
    const adjunto = elegido.adjunto!;
    const esImagen = /^image\/(png|jpeg|gif|webp)$/.test(adjunto.contentType);
    const esTexto =
      /^text\/|^application\/(json|xml)$/.test(adjunto.contentType) ||
      /\.(txt|md|csv|json|xml|log|sql|ya?ml)$/i.test(adjunto.fileName);
    if (!esImagen && !esTexto) {
      return {
        texto: `${adjunto.fileName} (${adjunto.contentType}) no se puede leer desde acá: solo texto e imágenes. Se descarga desde la tarea en el tracker.`,
        error: true,
      };
    }
    if (esImagen && adjunto.sizeBytes > MAXIMO_IMAGEN) {
      return {
        texto: `${adjunto.fileName} pesa demasiado para verla desde acá.`,
        error: true,
      };
    }
    const f = await this.ticketera.archivo(t.id, adjunto.id, autor);
    if (esImagen) {
      return {
        texto: adjunto.fileName,
        imagen: {
          data: f.buffer.toString('base64'),
          mimeType: adjunto.contentType,
        },
      };
    }
    return {
      texto: this.tramo(adjunto.fileName, f.buffer.toString('utf8'), desde),
    };
  }

  async documento(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const t = await this.tarea(args.tarea, a);
    const accion = texto(args.accion);
    if (accion === 'crear') {
      const doc = await this.documentos.crear(
        {
          projectId: t.projectId,
          title: args.titulo,
          contentHtml: markdownAHtml(args.contenido),
        },
        autor,
      );
      await this.ticketera.vincularDocumento(
        t.id,
        { documentId: doc.id },
        autor,
      );
      return `Documento «${doc.title}» creado y vinculado a ${t.codigo}.`;
    }
    if (accion === 'vincular') {
      const ref = referenciaDeTarea(args.documento);
      if (!ref || !('id' in ref))
        throw new BadRequestException('Pasá el link o el id del documento.');
      const v = await this.ticketera.vincularDocumento(
        t.id,
        { documentId: ref.id },
        autor,
      );
      return `«${v.title}» vinculado a ${t.codigo}.`;
    }
    if (accion === 'quitar') {
      const d = await this.ticketera.detalle(t.id, autor);
      const v = this.porNombre(
        d.documentosLista.map((x) => ({ nombre: x.title, id: x.id })),
        args.documento,
        'documentos',
      );
      await this.ticketera.quitarDocumento(t.id, v.id, autor);
      return `«${v.nombre}» ya no está en ${t.codigo}. El documento sigue en Documentos.`;
    }
    throw new BadRequestException('Acción: crear, vincular o quitar.');
  }

  /** El que se llama así, o el único que contiene ese texto. */
  private porNombre<T extends { nombre: string }>(
    lista: T[],
    valor: unknown,
    que: string,
  ): T {
    const n = normalizar(texto(valor));
    const exactos = lista.filter((x) => normalizar(x.nombre) === n);
    const elegidos = exactos.length
      ? exactos
      : lista.filter((x) => n && normalizar(x.nombre).includes(n));
    if (elegidos.length === 1) return elegidos[0];
    const opciones = lista.map((x) => x.nombre).join(', ');
    throw new BadRequestException(
      opciones
        ? `No hay un único "${texto(valor)}". Opciones: ${opciones}`
        : `La tarea no tiene ${que}.`,
    );
  }

  private tramo(titulo: string, cuerpo: string, desde: number): string {
    const fin = desde + LARGO_LECTURA;
    const sigue = fin < cuerpo.length ? `\n(sigue: desde=${fin})` : '';
    return `${titulo}\n\n${cuerpo.slice(desde, fin)}${sigue}`;
  }

  // ---------- tablero y sprints ----------

  async verTablero(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const p = await this.proyecto(args.proyecto, a);
    const [columnas, sprints, personas] = await Promise.all([
      this.columnas(p.id, a),
      this.sprints(p.id, a),
      this.ticketera.asignables(p.id, autor),
    ]);
    const abiertos = sprints.filter((s) => s.estado !== 'cerrado');
    const delProyecto = personas.filter((x) => x.enProyecto);
    const otros = personas.filter((x) => !x.enProyecto);
    const out = [
      `${p.name}${p.ticketKey ? ` (${p.ticketKey})` : ''}`,
      `Columnas: ${columnas.map((c) => `${c.nombre} [${c.categoria}]`).join(', ')}`,
      abiertos.length ? 'Sprints:' : 'Sprints: ninguno abierto',
      ...abiertos.map((s) => this.lineaSprint(s)),
      `Del proyecto: ${delProyecto.map((x) => x.nombre).join(', ') || 'nadie'}`,
    ];
    if (otros.length)
      out.push(`Otras personas: ${otros.map((x) => x.nombre).join(', ')}`);
    return out.join('\n');
  }

  async sprint(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const p = await this.proyecto(args.proyecto, a);
    const puedeVer = (id: string) => this.ticketera.puedeVer(a, id);
    const datos = {
      nombre: args.nombre,
      objetivo: args.objetivo,
      inicio: args.inicio,
      fin: args.fin,
    };
    const accion = texto(args.accion);
    if (accion === 'crear') {
      const s = await this.tablero.crearSprint(p.id, datos, puedeVer);
      return `Sprint creado\n${this.lineaSprint(s)}`;
    }
    if (accion !== 'iniciar' && accion !== 'completar')
      throw new BadRequestException('Acción: crear, iniciar o completar.');
    const sprints = await this.sprints(p.id, a);
    if (accion === 'iniciar') {
      const elegido = this.elegirSprint(sprints, args.sprint);
      const s = await this.tablero.iniciarSprint(elegido.id, datos, puedeVer);
      return `Sprint iniciado\n${this.lineaSprint(s)}`;
    }
    const elegido = this.elegirSprint(sprints, args.sprint || 'activo');
    const destino = texto(args.moverA);
    const r = await this.tablero.completarSprint(
      elegido.id,
      destino && normalizar(destino) !== 'backlog'
        ? this.elegirSprint(sprints, destino).id
        : null,
      puedeVer,
      (id) => this.ticketera.puedeCompletarSprint(a, id),
      a.nombre,
    );
    return `${r.sprint.nombre} completado: ${r.terminadas} terminadas, ${r.movidas} pasaron a ${destino || 'backlog'}.`;
  }

  private sprints(projectId: string, a: Acceso): Promise<Sprint[]> {
    return this.tablero.sprints(projectId, (id) =>
      this.ticketera.puedeVer(a, id),
    );
  }

  private lineaSprint(s: Sprint): string {
    const fechas =
      s.inicio || s.fin ? ` · ${s.inicio ?? '?'} a ${s.fin ?? '?'}` : '';
    const objetivo = s.objetivo ? ` · ${s.objetivo}` : '';
    return `- ${s.nombre} (${s.estado})${fechas}${objetivo}`;
  }

  /** El sprint abierto que se pidió: "activo", el nombre o una parte que no se repita. */
  private elegirSprint(lista: Sprint[], valor: unknown): Sprint {
    const n = normalizar(texto(valor));
    const abiertos = lista.filter((s) => s.estado !== 'cerrado');
    let elegidos: Sprint[] = [];
    if (n === 'activo') {
      elegidos = abiertos.filter((s) => s.estado === 'activo');
    } else if (n) {
      const exactos = lista.filter((s) => normalizar(s.nombre) === n);
      elegidos = exactos.length
        ? exactos
        : abiertos.filter((s) => normalizar(s.nombre).includes(n));
    }
    if (elegidos.length === 1) return elegidos[0];
    const opciones = abiertos.map((s) => s.nombre).join(', ') || 'ninguno';
    throw new BadRequestException(
      `${n ? `No hay un único sprint "${texto(valor)}"` : 'Falta el sprint'}. Abiertos: ${opciones}.`,
    );
  }

  // ---------- buscar ----------

  async buscar(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const limite = Math.min(50, Math.max(1, Number(args.limite) || 15));
    const desde = Math.max(0, Number(args.desde) || 0);
    const qb = this.tickets.createQueryBuilder('t');
    if (a.proyectos) {
      if (a.proyectos.size === 0) return 'No tenés proyectos asignados.';
      qb.andWhere('t.project_id IN (:...ids)', { ids: [...a.proyectos] });
    }
    let projectId: string | null = null;
    if (texto(args.proyecto)) {
      projectId = (await this.proyecto(args.proyecto, a)).id;
      qb.andWhere('t.project_id = :pid', { pid: projectId });
    }
    const estado = normalizar(texto(args.estado) || 'abiertas');
    if (estado === 'abiertas') {
      qb.andWhere("t.status <> 'hecho'");
    } else if (estado !== 'todas') {
      const categoria = this.categoria(estado);
      if (categoria) {
        qb.andWhere('t.status = :estado', { estado: categoria });
      } else if (projectId) {
        const col = (await this.columnas(projectId, a)).find(
          (c) => normalizar(c.nombre) === estado,
        );
        if (!col)
          throw new BadRequestException(
            `Estado no válido: ${args.estado as string}.`,
          );
        qb.andWhere('t.column_id = :col', { col: col.id });
      } else {
        throw new BadRequestException(
          'Estado: abiertas, todas o por_hacer|en_curso|en_revision|hecho (una columna, solo con proyecto).',
        );
      }
    }
    if (texto(args.tipo))
      qb.andWhere('t.type = :tipo', { tipo: this.tipo(args.tipo) });
    if (args.mias === true) {
      if (!a.colaboradorId) return 'Sin resultados.';
      qb.andWhere('t.assignee_id = :yo', { yo: a.colaboradorId });
    }
    if (typeof args.responsable === 'string') {
      const id = await this.responsable(args.responsable, a);
      if (id) qb.andWhere('t.assignee_id = :resp', { resp: id });
      else qb.andWhere('t.assignee_id IS NULL');
    }
    if (texto(args.prioridad)) {
      qb.andWhere('t.priority = :prioridad', {
        prioridad: this.prioridad(args.prioridad),
      });
    }
    if (texto(args.etiqueta)) {
      qb.andWhere(
        't.id IN (SELECT l.ticket_id FROM tracker.project_ticket_labels l WHERE l.label = :etiqueta)',
        { etiqueta: texto(args.etiqueta).toLowerCase() },
      );
    }
    if (args.vencidas === true) {
      qb.andWhere("t.due_date < :hoy AND t.status <> 'hecho'", {
        hoy: hoyArgentina(),
      });
    }
    const enSprint = normalizar(texto(args.sprint));
    if (enSprint === 'backlog') {
      qb.andWhere('t.sprint_id IS NULL');
    } else if (enSprint && projectId) {
      const s = this.elegirSprint(
        await this.sprints(projectId, a),
        args.sprint,
      );
      qb.andWhere('t.sprint_id = :sprint', { sprint: s.id });
    } else if (enSprint === 'activo') {
      qb.andWhere(
        "t.sprint_id IN (SELECT s.id FROM tracker.project_sprints s WHERE s.state = 'activo')",
      );
    } else if (enSprint) {
      throw new BadRequestException(
        'Para buscar por el nombre de un sprint, indicá el proyecto.',
      );
    }
    if (texto(args.padre)) {
      const padre = await this.tarea(args.padre, a);
      qb.andWhere('t.parent_id = :padre', { padre: padre.id });
    }
    const q = texto(args.texto);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      qb.andWhere(
        "(t.title ILIKE :q OR t.codigo ILIKE :q OR regexp_replace(t.description_html, '<[^>]+>', ' ', 'g') ILIKE :q)",
        { q: like },
      );
    }
    const filas = await qb
      .orderBy('t.updated_at', 'DESC')
      .skip(desde)
      .take(limite + 1)
      .getMany();
    if (filas.length === 0) return 'Sin resultados.';
    const hayMas = filas.length > limite;
    const lineas = await this.lineas(filas.slice(0, limite));
    if (hayMas) lineas.push(`(hay más: desde=${desde + limite})`);
    return lineas.join('\n');
  }

  /** Una línea por tarea: código · estado · responsable · tipo: título. */
  private async lineas(lista: ProjectTicketEntity[]): Promise<string[]> {
    const responsables = [
      ...new Set(
        lista.map((t) => t.assigneeId).filter((x): x is string => !!x),
      ),
    ];
    const columnas = [
      ...new Set(lista.map((t) => t.columnId).filter((x): x is string => !!x)),
    ];
    const [personas, nombresCol] = await Promise.all([
      responsables.length
        ? this.colaboradores.find({
            where: { id: In(responsables) },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as CollaboratorEntity[]),
      this.tablero.nombresDeColumnas(columnas),
    ]);
    const nombre = new Map(personas.map((p) => [p.id, p.name]));
    return lista.map((t) => {
      const estado =
        (t.columnId && nombresCol.get(t.columnId)) || NOMBRE_ESTADO[t.status];
      const resp = (t.assigneeId && nombre.get(t.assigneeId)) || 'sin asignar';
      const tipo = t.type === 'desarrollo' ? '' : `${NOMBRE_CORTO[t.type]}: `;
      return `${t.codigo} · ${estado} · ${resp} · ${tipo}${t.title}`;
    });
  }

  // ---------- ver ----------

  async ver(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const t = await this.tarea(args.tarea, a);
    const d = await this.ticketera.detalle(t.id, autor);
    const [p, hijas, cadena] = await Promise.all([
      this.proyectosRepo.findOne({
        where: { id: t.projectId },
        select: { id: true, name: true, ticketKey: true, githubRepos: true },
      }),
      this.tickets.find({
        where: { parentId: t.id },
        order: { numero: 'ASC' },
        take: 100,
      }),
      this.ancestros(t),
    ]);
    const out: string[] = [];
    const prioridad =
      d.priority === 'media'
        ? ''
        : ` · Prioridad ${NOMBRE_PRIORIDAD[d.priority].toLowerCase()}`;
    out.push(
      `${d.codigo} · ${NOMBRE_CORTO[d.type]} · ${d.columnName ?? NOMBRE_ESTADO[d.status]}${prioridad}`,
    );
    out.push(d.title);
    if (p) {
      const repos = p.githubRepos?.length
        ? ` · Repos: ${p.githubRepos.join(', ')}`
        : '';
      out.push(
        `Proyecto: ${p.name}${p.ticketKey ? ` (${p.ticketKey})` : ''}${repos}`,
      );
    }
    for (const x of cadena)
      out.push(`${NOMBRE_CORTO[x.type]}: ${x.codigo} ${x.title}`);
    const sprint = d.sprintId
      ? (await this.sprints(t.projectId, a)).find((s) => s.id === d.sprintId)
      : undefined;
    const datos = [
      `Responsable: ${d.assigneeName ?? 'sin asignar'}`,
      `Creó: ${d.createdByName}`,
      d.dueDate ? `Vence: ${d.dueDate}` : '',
      sprint ? `Sprint: ${sprint.nombre}` : '',
      d.estimatedHours != null ? `Estimadas: ${d.estimatedHours} h` : '',
    ].filter(Boolean);
    out.push(datos.join(' · '));
    const descripcion = htmlATexto(d.descriptionHtml);
    if (descripcion) out.push('', 'Descripción:', descripcion);
    const x = await this.extras.deLaTarea(t.id, autor);
    if (x.etiquetas.length) out.push(`Etiquetas: ${x.etiquetas.join(', ')}`);
    for (const [titulo, lista] of [
      ['Bloqueada por', x.bloqueadaPor],
      ['Bloquea a', x.bloquea],
    ] as const) {
      if (lista.length)
        out.push(
          `${titulo}: ${lista.map((r) => `${r.codigo}${r.terminada ? ' (hecha)' : ''}`).join(', ')}`,
        );
    }
    if (x.criterios.length) {
      out.push(
        '',
        'Criterios de aceptación:',
        ...x.criterios.map(
          (c, i) => `${i + 1}. [${c.hecho ? 'x' : ' '}] ${c.texto}`,
        ),
      );
    }
    if (hijas.length) {
      out.push('', `Hijas (${hijas.length}):`, ...(await this.lineas(hijas)));
    }
    if (d.github.length) {
      out.push('', 'GitHub:');
      for (const g of d.github.slice(0, 10)) {
        out.push(
          g.kind === 'pr'
            ? `PR ${g.repo}#${g.ref}${g.state ? ` (${g.state})` : ''}${g.branch ? ` rama ${g.branch}` : ''}: ${g.title} ${g.url}`
            : `commit ${g.repo}@${g.ref.slice(0, 7)}${g.branch ? ` (${g.branch})` : ''}: ${g.title}`,
        );
      }
    }
    if (d.adjuntosLista.length) {
      out.push(
        '',
        `Adjuntos: ${d.adjuntosLista.map((x) => x.fileName).join(', ')}`,
      );
    }
    if (d.documentosLista.length) {
      out.push(
        '',
        `Documentos: ${d.documentosLista.map((x) => `«${x.title}»`).join(', ')}`,
      );
    }
    const comentarios = d.comentariosLista;
    if (comentarios.length) {
      const ultimos = comentarios.slice(-10);
      out.push(
        '',
        comentarios.length > ultimos.length
          ? `Comentarios (últimos ${ultimos.length} de ${comentarios.length}):`
          : 'Comentarios:',
      );
      for (const c of ultimos) {
        out.push(
          `[${dia(c.createdAt)} ${c.authorName}] ${htmlATexto(c.bodyHtml, 1500)}`,
        );
      }
    }
    return out.join('\n');
  }

  /** Épica e historia de arriba (de la más alta a la más baja). */
  private async ancestros(
    t: ProjectTicketEntity,
  ): Promise<ProjectTicketEntity[]> {
    const cadena: ProjectTicketEntity[] = [];
    let actual = t;
    for (let i = 0; i < 2 && actual.parentId; i++) {
      const padre = await this.tickets.findOneBy({ id: actual.parentId });
      if (!padre) break;
      cadena.unshift(padre);
      actual = padre;
    }
    return cadena;
  }

  // ---------- crear ----------

  async crear(args: Args, autor: Autor): Promise<Resultado> {
    const a = await this.ticketera.acceso(autor);
    const p = await this.proyecto(args.proyecto, a);
    const items = Array.isArray(args.tareas) ? (args.tareas as Args[]) : [];
    if (items.length === 0 || items.length > 50) {
      throw new BadRequestException('Mandá entre 1 y 50 tareas.');
    }
    // Primero se valida todo, así no quedan lotes a medias por un error evitable.
    const refs = new Map<string, number>();
    items.forEach((it, i) => {
      const ref = texto(it.ref);
      if (!ref) return;
      if (refs.has(ref)) throw new BadRequestException(`ref repetida: ${ref}`);
      refs.set(ref, i);
    });
    const orden = this.ordenar(items, refs);
    const columnas = items.some((it) => texto(it.estado))
      ? await this.columnas(p.id, a)
      : [];
    const sprints = items.some((it) => texto(it.sprint))
      ? await this.sprints(p.id, a)
      : [];
    const preparados: Array<{ datos: DatosTicket; padreRef: number | null }> =
      [];
    for (const [i, it] of items.entries()) {
      const titulo = texto(it.titulo);
      if (!titulo)
        throw new BadRequestException(`Tarea ${i + 1}: falta el título.`);
      const tipo = texto(it.tipo) ? this.tipo(it.tipo) : 'desarrollo';
      if (
        (tipo === 'epica' || tipo === 'historia') &&
        !this.ticketera.puedeArmarHistorias(a, p.id)
      ) {
        throw new BadRequestException(
          'Las épicas e historias de usuario las crean los líderes del proyecto.',
        );
      }
      const datos: DatosTicket = {
        projectId: p.id,
        title: titulo,
        type: tipo,
        descriptionHtml: markdownAHtml(it.descripcion),
        ...(await this.campos(it, a, columnas, sprints)),
      };
      const padreRef = texto(it.padreRef);
      if (padreRef && !refs.has(padreRef)) {
        throw new BadRequestException(
          `Tarea ${i + 1}: padreRef "${padreRef}" no está en el lote.`,
        );
      }
      if (texto(it.padre)) {
        const padre = await this.tarea(it.padre, a);
        if (padre.projectId !== p.id) {
          throw new BadRequestException(
            `Tarea ${i + 1}: ${padre.codigo} es de otro proyecto.`,
          );
        }
        datos.parentId = padre.id;
      }
      preparados.push({
        datos,
        padreRef: padreRef ? refs.get(padreRef)! : null,
      });
    }

    const creadas = new Map<number, { id: string; codigo: string }>();
    const lineas: string[] = [];
    for (const i of orden) {
      const { datos, padreRef } = preparados[i];
      if (padreRef !== null) datos.parentId = creadas.get(padreRef)!.id;
      try {
        const d = await this.ticketera.crear(datos, autor);
        creadas.set(i, { id: d.id, codigo: d.codigo });
        const en =
          padreRef !== null ? ` (en ${creadas.get(padreRef)!.codigo})` : '';
        lineas.push(`${d.codigo} · ${NOMBRE_CORTO[d.type]} · ${d.title}${en}`);
        // Después de anotarla: si esto falla, la respuesta igual dice que la tarea se creó.
        await this.guardarExtras(d.id, items[i], autor);
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        const hechas = lineas.length
          ? `Creadas antes del error:\n${lineas.join('\n')}\n`
          : '';
        return {
          texto: `${hechas}Error en "${datos.title as string}": ${e.message}`,
          error: true,
        };
      }
    }
    return { texto: `Creadas (${lineas.length}):\n${lineas.join('\n')}` };
  }

  /** Orden de creación: cada tarea después de su padreRef. Error si hay un ciclo. */
  private ordenar(items: Args[], refs: Map<string, number>): number[] {
    const orden: number[] = [];
    const estado = new Map<number, 'visitando' | 'listo'>();
    const visitar = (i: number) => {
      if (estado.get(i) === 'listo') return;
      if (estado.get(i) === 'visitando')
        throw new BadRequestException('padreRef forma un ciclo.');
      estado.set(i, 'visitando');
      const padre = refs.get(texto(items[i].padreRef));
      if (padre !== undefined) visitar(padre);
      estado.set(i, 'listo');
      orden.push(i);
    };
    items.forEach((_x, i) => visitar(i));
    return orden;
  }

  // ---------- actualizar ----------

  async actualizar(args: Args, autor: Autor): Promise<string> {
    const a = await this.ticketera.acceso(autor);
    const t = await this.tarea(args.tarea, a);
    const columnas = texto(args.estado)
      ? await this.columnas(t.projectId, a)
      : [];
    const sprints = texto(args.sprint)
      ? await this.sprints(t.projectId, a)
      : [];
    const datos: DatosTicket = await this.campos(args, a, columnas, sprints);
    if (args.titulo !== undefined) datos.title = texto(args.titulo);
    if (args.descripcion !== undefined)
      datos.descriptionHtml = markdownAHtml(args.descripcion);
    if (texto(args.tipo)) datos.type = this.tipo(args.tipo);
    if (args.padre !== undefined) {
      datos.parentId = texto(args.padre)
        ? (await this.tarea(args.padre, a)).id
        : null;
    }
    const cambios = Object.keys(datos).length > 0;
    const comentario = markdownAHtml(args.comentario);
    const hayExtras = await this.guardarExtras(t.id, args, autor);
    if (!cambios && !comentario && !hayExtras)
      throw new BadRequestException('No mandaste nada para cambiar.');
    let resumen = '';
    if (cambios) {
      const d = await this.ticketera.editar(t.id, datos, autor);
      resumen = `${d.codigo} · ${d.columnName ?? NOMBRE_ESTADO[d.status]} · ${d.assigneeName ?? 'sin asignar'} · ${d.title}`;
    }
    if (comentario) {
      await this.ticketera.comentar(t.id, { bodyHtml: comentario }, autor);
      resumen = resumen
        ? `${resumen}\nComentario agregado.`
        : `${t.codigo}: comentario agregado.`;
    }
    return resumen || `${t.codigo}: actualizada.`;
  }

  // ---------- Ayudas ----------

  /** Campos comunes a crear y actualizar (solo los que vinieron). */
  private async campos(
    it: Args,
    a: Acceso,
    columnas: Array<{ id: string; nombre: string }>,
    sprints: Sprint[],
  ): Promise<DatosTicket> {
    const d: DatosTicket = {};
    if (it.responsable !== undefined)
      d.assigneeId = await this.responsable(it.responsable, a);
    if (texto(it.prioridad)) d.priority = this.prioridad(it.prioridad);
    if (it.sprint !== undefined) {
      const s = normalizar(texto(it.sprint));
      d.sprintId =
        !s || s === 'backlog' ? null : this.elegirSprint(sprints, it.sprint).id;
    }
    if (it.estimadas !== undefined) d.estimatedHours = it.estimadas;
    if (it.vence !== undefined) d.dueDate = texto(it.vence) || null;
    const estado = normalizar(texto(it.estado));
    if (estado) {
      const col = columnas.find((c) => normalizar(c.nombre) === estado);
      const categoria = this.categoria(estado);
      if (col) d.columnId = col.id;
      else if (categoria) d.status = categoria;
      else {
        throw new BadRequestException(
          `Estado no válido. Columnas: ${columnas.map((c) => c.nombre).join(', ')}.`,
        );
      }
    }
    return d;
  }

  private categoria(valor: string) {
    const v = normalizar(valor).replace(/ /g, '_');
    return (
      ESTADOS.find((e) => e === v) ??
      ESTADOS.find(
        (e) => normalizar(NOMBRE_ESTADO[e]).replace(/ /g, '_') === v,
      ) ??
      null
    );
  }

  private prioridad(valor: unknown): string {
    const p = normalizar(texto(valor));
    if (!ENUM_PRIORIDAD.includes(p)) {
      throw new BadRequestException(`Prioridad: ${ENUM_PRIORIDAD.join(', ')}.`);
    }
    return p;
  }

  private tipo(valor: unknown): TipoTicket {
    const t = SINONIMOS_TIPO[normalizar(texto(valor))];
    if (!t) throw new BadRequestException(`Tipo: ${ENUM_TIPO.join(', ')}.`);
    return t;
  }

  private columnas(projectId: string, a: Acceso) {
    return this.tablero.columnas(projectId, (id) =>
      this.ticketera.puedeVer(a, id),
    );
  }

  /** La tarea por código o link, si el usuario la puede ver. */
  private async tarea(valor: unknown, a: Acceso): Promise<ProjectTicketEntity> {
    const ref = referenciaDeTarea(valor);
    if (!ref)
      throw new BadRequestException(
        'Pasá el código (GYM-12) o el link de la tarea.',
      );
    const t = await this.tickets.findOneBy(
      'codigo' in ref ? { codigo: ref.codigo } : { id: ref.id },
    );
    if (!t || !this.ticketera.puedeVer(a, t.projectId)) {
      throw new NotFoundException(
        `Tarea no encontrada: ${'codigo' in ref ? ref.codigo : ref.id}`,
      );
    }
    return t;
  }

  /** Responsable por nombre (sin acentos, completo o parte), "yo", o ""/null para nadie. */
  private async responsable(valor: unknown, a: Acceso): Promise<string | null> {
    const v = texto(valor);
    if (!v) return null;
    if (normalizar(v) === 'yo') {
      if (!a.colaboradorId)
        throw new BadRequestException('No tenés ficha de colaborador.');
      return a.colaboradorId;
    }
    const activos = await this.colaboradores.find({
      where: { active: true },
      select: { id: true, name: true },
    });
    const n = normalizar(v);
    const exactos = activos.filter((c) => normalizar(c.name) === n);
    const lista = exactos.length
      ? exactos
      : activos.filter(
          (c) =>
            normalizar(c.name)
              .split(' ')
              .some((w) => w.startsWith(n)) || normalizar(c.name).includes(n),
        );
    if (lista.length === 1) return lista[0].id;
    if (lista.length === 0)
      throw new BadRequestException(`No hay nadie activo llamado "${v}".`);
    throw new BadRequestException(
      `Varias personas coinciden con "${v}": ${lista
        .slice(0, 8)
        .map((c) => c.name)
        .join(', ')}.`,
    );
  }
}

export { ENUM_ESTADO };
