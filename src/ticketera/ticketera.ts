import type {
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

export const TIPOS: TipoTicket[] = ['tarea', 'bug'];
export const NOMBRE_TIPO: Record<TipoTicket, string> = {
  tarea: 'Tarea',
  bug: 'Bug',
};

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
export const PREFIJO_CODIGO = 'TK';

/** TK-<número>: lo que se carga como "ID" en Registrar horas. */
export const codigoDe = (numero: number) => `${PREFIJO_CODIGO}-${numero}`;

/** El número de un código como TK-12 (sin importar mayúsculas ni espacios), o null. */
export function numeroDeCodigo(valor: unknown): number | null {
  if (typeof valor !== 'string') return null;
  const m = /^tk-(\d{1,9})$/i.exec(valor.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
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
