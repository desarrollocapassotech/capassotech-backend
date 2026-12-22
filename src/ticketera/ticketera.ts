import { randomBytes } from 'crypto';
import sanitizeHtml from 'sanitize-html';
import type {
  CategoriaColumna,
  EstadoTicket,
  PrioridadTicket,
  TipoTicket,
} from '../database/entities/project-ticket.entity';

// Reglas de la ticketera que no dependen de la base (con tests).

export const ESTADOS: EstadoTicket[] = [
  'por_hacer',
  'en_curso',
  'en_revision',
  'hecho',
];
export const PRIORIDADES: PrioridadTicket[] = [
  'baja',
  'media',
  'alta',
  'urgente',
];

export const NOMBRE_ESTADO: Record<EstadoTicket, string> = {
  por_hacer: 'Por hacer',
  en_curso: 'En curso',
  en_revision: 'En revisión',
  hecho: 'Hecho',
};
export const NOMBRE_PRIORIDAD: Record<PrioridadTicket, string> = {
  baja: 'Baja',
  media: 'Media',
  alta: 'Alta',
  urgente: 'Urgente',
};

/** Las que hace el equipo; van sueltas o dentro de una historia. */
export const TIPOS_SUBTAREA: TipoTicket[] = [
  'desarrollo',
  'bug',
  'testing',
  'reunion',
  'analisis',
];
export const TIPOS: TipoTicket[] = ['epica', 'historia', ...TIPOS_SUBTAREA];
export const NOMBRE_TIPO: Record<TipoTicket, string> = {
  epica: 'Épica',
  historia: 'Historia de usuario',
  desarrollo: 'Desarrollo',
  bug: 'Bug',
  testing: 'Testing',
  reunion: 'Reunión',
  analisis: 'Análisis',
};

/** De qué tipo tiene que ser la tarea de arriba: la historia va en una épica; la subtarea, en una historia. */
export const tipoDelPadre = (tipo: TipoTicket): TipoTicket | null =>
  tipo === 'epica' ? null : tipo === 'historia' ? 'epica' : 'historia';

/** 0: épica, 1: historia, 2: subtarea. Cambiar de nivel una tarea con hijas las dejaría mal colgadas. */
export const nivelDe = (tipo: TipoTicket) =>
  tipo === 'epica' ? 0 : tipo === 'historia' ? 1 : 2;

export const esEstado = (v: unknown): v is EstadoTicket =>
  typeof v === 'string' && (ESTADOS as string[]).includes(v);
export const esPrioridad = (v: unknown): v is PrioridadTicket =>
  typeof v === 'string' && (PRIORIDADES as string[]).includes(v);

export const esTipo = (v: unknown): v is TipoTicket =>
  typeof v === 'string' && (TIPOS as string[]).includes(v);

export const LARGO_MAXIMO_TITULO = 200;
/** Comentarios: texto enriquecido más corto que una descripción. */
export const TAMANIO_MAXIMO_COMENTARIO = 100 * 1024;
/** Adjuntos de una tarea: hasta 10 MB cada uno. */
export const TAMANIO_MAXIMO_ADJUNTO = 10 * 1024 * 1024;
export const CARPETA_ADJUNTOS = 'ticketera/adjuntos';
/** Clave de tareas de un proyecto: VTO, FAK, PR (como las de Jira). */
export const CLAVE_VALIDA = /^[A-Z][A-Z0-9]{0,9}$/;

/** <clave>-<número>: lo que se carga como "ID" en Registrar horas. */
export const codigoDe = (clave: string, numero: number) => `${clave}-${numero}`;

/** Un código como vto-12 en su forma guardada (VTO-12), o null si no es un código. */
export function normalizarCodigo(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const m = /^([A-Z][A-Z0-9]{0,9})-(\d{1,9})$/.exec(valor.trim().toUpperCase());
  if (!m) return null;
  const n = Number(m[2]);
  return n > 0 ? `${m[1]}-${n}` : null;
}

/** Fecha límite: AAAA-MM-DD válida, null para sacarla, undefined si no vino. */
export function fechaValida(
  valor: unknown,
): { fecha: string | null } | { error: string } | undefined {
  if (valor === undefined) return undefined;
  if (valor === null || valor === '') return { fecha: null };
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return { error: 'La fecha tiene que ser AAAA-MM-DD.' };
  }
  const d = new Date(`${valor}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== valor) {
    return { error: 'La fecha no existe.' };
  }
  return { fecha: valor };
}

/** Posición en la columna: un número finito. */
export function posicionValida(valor: unknown): number | null {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
}

const TIPOS_CONOCIDOS: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp4: 'video/mp4',
  log: 'text/plain',
  sql: 'text/plain',
};

/** Extensión del nombre (minúsculas, solo letras y números), o '' si no tiene. */
export function extensionDe(nombre: string): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(nombre.trim());
  return m ? m[1].toLowerCase() : '';
}

/** Tipo con el que se guarda el archivo; lo que no se conoce va como binario. */
export const tipoDeAdjunto = (nombre: string) =>
  TIPOS_CONOCIDOS[extensionDe(nombre)] ?? 'application/octet-stream';

/** Nombre de archivo limpio para mostrar y para la descarga. */
export function nombreDeArchivo(valor: string): string {
  const limpio = valor
    .replace(/[\\/]/g, '_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim();
  return (limpio || 'archivo').slice(0, 200);
}

/** Content-Disposition seguro para cualquier nombre (con acentos incluidos). */
export function contentDisposition(nombre: string): string {
  const ascii = nombre.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nombre).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

/** A quiénes avisar: sin repetir y sin quien hizo el cambio. */
export function interesados(
  ids: Array<string | null | undefined>,
  quienHizo: string | null,
): string[] {
  const vistos = new Set<string>();
  for (const id of ids) {
    if (id && id !== quienHizo) vistos.add(id);
  }
  return [...vistos];
}

// ---------- Menciones (@persona) en comentarios ----------

export interface Mencion {
  id: string;
  /** Lo que escribió el editor; solo se usa si la persona ya no existe. */
  label: string;
}

const ID_MENCION = /^[A-Za-z0-9_-]{1,64}$/;

const escapar = (texto: string) =>
  texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * El saneado de Documentos no deja pasar las menciones del editor (<span data-type="mention">).
 * Antes de sanear se cambian por una marca de texto al azar, que el saneado conserva, y después
 * {@link ponerMenciones} las vuelve a armar con el nombre que tiene la persona en la base.
 */
export function separarMenciones(html: string): {
  html: string;
  marca: string;
  menciones: Mencion[];
} {
  const marca = `MENCION${randomBytes(6).toString('hex')}`;
  const menciones: Mencion[] = [];
  const conMarcas = sanitizeHtml(html, {
    allowedTags: false,
    allowedAttributes: false,
    allowVulnerableTags: true,
    transformTags: {
      span: (tagName, attribs) => {
        const id = attribs['data-id'];
        if (attribs['data-type'] !== 'mention' || !id || !ID_MENCION.test(id)) {
          return { tagName, attribs };
        }
        menciones.push({
          id,
          label: (attribs['data-label'] ?? '').slice(0, 100),
        });
        return {
          tagName: 'span',
          attribs: {},
          text: `${marca}_${menciones.length - 1}_`,
        };
      },
    },
  });
  return { html: conMarcas, marca, menciones };
}

/** Vuelve a poner las menciones en el HTML ya saneado. */
export function ponerMenciones(
  html: string,
  marca: string,
  menciones: Mencion[],
  nombres: Map<string, string>,
): string {
  return html.replace(new RegExp(`${marca}_(\\d+)_`, 'g'), (_, i: string) => {
    const m = menciones[Number(i)];
    if (!m) return '';
    const nombre = nombres.get(m.id);
    if (!nombre) return m.label ? escapar(`@${m.label}`) : '';
    return `<span data-type="mention" data-id="${escapar(m.id)}">@${escapar(nombre)}</span>`;
  });
}

// ---------- Columnas del tablero y sprints ----------

export const CATEGORIAS: CategoriaColumna[] = [
  'por_hacer',
  'en_curso',
  'hecho',
];
export const esCategoria = (v: unknown): v is CategoriaColumna =>
  typeof v === 'string' && (CATEGORIAS as string[]).includes(v);

/** Columnas con las que arranca el tablero de cada proyecto (las de antes, que eran fijas). */
export const COLUMNAS_POR_DEFECTO: Array<{
  nombre: string;
  categoria: CategoriaColumna;
}> = [
  { nombre: 'Por hacer', categoria: 'por_hacer' },
  { nombre: 'En curso', categoria: 'en_curso' },
  { nombre: 'En revisión', categoria: 'en_curso' },
  { nombre: 'Hecho', categoria: 'hecho' },
];

export const LARGO_MAXIMO_COLUMNA = 40;
export const MAXIMO_COLUMNAS = 12;
export const LARGO_MAXIMO_SPRINT = 80;
export const LARGO_MAXIMO_OBJETIVO = 500;
/** Duración de un sprint nuevo si no se eligen las fechas. */
export const DIAS_SPRINT = 14;

/** Nombre de columna o sprint: sin espacios de más, no vacío y hasta `largo` caracteres. */
export function nombreValido(valor: unknown, largo: number): string | null {
  if (typeof valor !== 'string') return null;
  const limpio = valor.replace(/\s+/g, ' ').trim();
  return limpio && limpio.length <= largo ? limpio : null;
}

/** La categoría de la columna a la que va una tarea según su estado (en revisión está en curso). */
export const categoriaDeEstado = (e: EstadoTicket): CategoriaColumna =>
  e === 'en_revision' ? 'en_curso' : e;

/** Nombre que se le propone a un sprint nuevo: "VTO Sprint 3". */
export const nombreDeSprint = (clave: string | null, numero: number) =>
  `${clave ? `${clave} ` : ''}Sprint ${numero}`;

/** AAAA-MM-DD sumándole días (en UTC, sin corrimientos por zona horaria). */
export function sumarDias(dia: string, dias: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Las fechas de un sprint: el fin no puede ser antes del inicio. */
export function fechasDeSprint(
  inicio: string | null,
  fin: string | null,
): string | null {
  if (inicio && fin && fin < inicio)
    return 'El sprint no puede terminar antes de empezar.';
  return null;
}
