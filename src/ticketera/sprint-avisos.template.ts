import {
  buildEmailRowsTable,
  buildEmailShell,
  escapeHtml,
} from '../common/email-template.util';
import { fechaLarga } from '../vacaciones/vacaciones.fechas';

export interface TareaAbierta {
  codigo: string;
  titulo: string;
  /** Nombre de la columna donde está. */
  estado: string;
  responsable: string | null;
}

export interface DatosFinDeSprint {
  sprint: string;
  proyecto: string;
  /** yyyy-MM-dd */
  fin: string;
  objetivo: string;
  terminadas: number;
  /** Las que no están terminadas, en el orden del sprint. */
  abiertas: TareaAbierta[];
  url: string;
}

/** Cuántas tareas abiertas se listan en el email; el resto se resume. */
export const MAXIMO_ABIERTAS = 15;

export const asuntoFinDeSprint = (d: DatosFinDeSprint) =>
  `Mañana termina ${d.sprint} (${d.proyecto})`;

export function htmlFinDeSprint(d: DatosFinDeSprint): string {
  const total = d.terminadas + d.abiertas.length;
  const intro =
    d.abiertas.length === 0
      ? 'Mañana es el último día del sprint y todas sus tareas están terminadas.'
      : `Mañana es el último día del sprint y ${
          d.abiertas.length === 1
            ? 'queda 1 tarea sin terminar'
            : `quedan ${d.abiertas.length} tareas sin terminar`
        }.`;
  const filas: [string, string][] = [
    ['Sprint', d.sprint],
    ['Proyecto', d.proyecto],
    ['Termina', fechaLarga(d.fin)],
  ];
  if (d.objetivo) filas.push(['Objetivo', d.objetivo]);
  filas.push(['Terminadas', `${d.terminadas} de ${total}`]);

  const lista = d.abiertas.slice(0, MAXIMO_ABIERTAS);
  const resto = d.abiertas.length - lista.length;
  const abiertas = lista.length
    ? `<p style="margin:24px 0 8px; font-size:13px; font-weight:600; color:#111827;">Sin terminar</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${lista
        .map(
          (t) => `
  <tr>
    <td style="padding:8px 8px 8px 0; font-size:12px; color:#6b7280; font-family:monospace; white-space:nowrap; vertical-align:top; border-bottom:1px solid #f3f4f6;">${escapeHtml(t.codigo)}</td>
    <td style="padding:8px 8px 8px 0; font-size:14px; color:#111827; vertical-align:top; border-bottom:1px solid #f3f4f6;">${escapeHtml(t.titulo)}<br><span style="font-size:12px; color:#6b7280;">${escapeHtml(t.estado)} · ${escapeHtml(t.responsable ?? 'Sin asignar')}</span></td>
  </tr>`,
        )
        .join('')}</table>${
        resto > 0
          ? `<p style="margin:8px 0 0; font-size:13px; color:#6b7280;">Y ${resto === 1 ? '1 más' : `${resto} más`}.</p>`
          : ''
      }`
    : '';
  const boton = `<p style="margin:24px 0 0;"><a href="${escapeHtml(d.url)}" target="_blank" style="display:inline-block; background:#0d1520; color:#ffffff; text-decoration:none; font-weight:600; padding:12px 20px; border-radius:6px;">Ver el tablero</a></p>`;
  return buildEmailShell({
    eyebrow: 'Sprints',
    title: asuntoFinDeSprint(d),
    intro,
    bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${buildEmailRowsTable(filas)}</table>${abiertas}${boton}`,
  });
}
