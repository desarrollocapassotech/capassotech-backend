import type { TipoTicket } from '../database/entities/project-ticket.entity';
import { NOMBRE_TIPO } from './ticketera';
import {
  buildEmailRowsTable,
  buildEmailShell,
  escapeHtml,
} from '../common/email-template.util';

function boton(url: string, texto: string): string {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:20px;">
    <tr>
      <td style="background-color:#111827; border:1px solid #111827; border-radius:8px;">
        <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block; padding:12px 24px; font-size:14px; font-weight:600; color:#ffffff; text-decoration:none;">${escapeHtml(texto)}</a>
      </td>
    </tr>
  </table>`;
}

export interface DatosAviso {
  codigo: string;
  titulo: string;
  proyecto: string;
  enlace: string;
  tipo: TipoTicket;
}

const encabezado = (d: DatosAviso) => `${d.codigo} · ${d.titulo}`;
/** "esta tarea" o "este bug". */
const esta = (d: DatosAviso) => (d.tipo === 'bug' ? 'este bug' : 'esta tarea');
const abrir = (d: DatosAviso) =>
  d.tipo === 'bug' ? 'Abrir el bug' : 'Abrir la tarea';

/** A quien le asignan una tarea. */
export function correoDeAsignacion(
  d: DatosAviso & {
    quien: string;
    estado: string;
    prioridad: string;
    vence: string | null;
  },
): string {
  const filas: [string, string][] = [
    ['Proyecto', d.proyecto],
    ['Tipo', NOMBRE_TIPO[d.tipo] ?? 'Tarea'],
    ['Estado', d.estado],
    ['Prioridad', d.prioridad],
  ];
  if (d.vence) filas.push(['Fecha límite', d.vence]);
  return buildEmailShell({
    eyebrow: 'Tareas',
    title: encabezado(d),
    intro: `${d.quien} te asignó ${esta(d)}.`,
    bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${buildEmailRowsTable(filas)}</table>${boton(d.enlace, abrir(d))}`,
  });
}

/** Al responsable y a quien lo creó, cuando alguien comenta. */
export function correoDeComentario(
  d: DatosAviso & { quien: string; texto: string; mencion?: boolean },
): string {
  const texto = d.texto
    ? `<p style="margin:0 0 4px; padding:12px 16px; background:#f9fafb; border-left:3px solid #d1d5db; font-size:14px; color:#374151; white-space:pre-line;">${escapeHtml(d.texto)}</p>`
    : '';
  return buildEmailShell({
    eyebrow: 'Tareas',
    title: encabezado(d),
    intro: d.mencion
      ? `${d.quien} te mencionó en un comentario de ${esta(d)} de ${d.proyecto}.`
      : `${d.quien} comentó en ${esta(d)} de ${d.proyecto}.`,
    bodyHtml: `${texto}${boton(d.enlace, 'Ver el comentario')}`,
  });
}

/** Al responsable y a quien la creó, cuando la tarea cambia de estado. */
export function correoDeCambioDeEstado(
  d: DatosAviso & { quien: string; antes: string; ahora: string },
): string {
  return buildEmailShell({
    eyebrow: 'Tareas',
    title: encabezado(d),
    intro: `${d.quien} pasó ${esta(d)} de ${d.proyecto} de ${d.antes} a ${d.ahora}.`,
    bodyHtml: boton(d.enlace, abrir(d)),
  });
}

/** Texto plano corto de un comentario en HTML, para el mail. */
export function textoPlano(html: string, largo = 600): string {
  const texto = html
    .replace(/<(br|\/p|\/li|\/h[1-4]|\/tr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return texto.length > largo ? `${texto.slice(0, largo - 1)}…` : texto;
}
