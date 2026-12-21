import {
  buildEmailRowsTable,
  buildEmailShell,
  escapeHtml,
} from '../common/email-template.util';
import { diaDeVuelta, diasHabiles, fechaCorta } from './vacaciones';

export type TipoAviso = 'cargadas' | 'semana-previa' | 'canceladas';

export interface DatosAviso {
  nombre: string;
  desde: string;
  hasta: string;
  nota: string | null;
  proyectos: string[];
  enlace: string;
}

export function asuntoAviso(tipo: TipoAviso, d: DatosAviso): string {
  const rango = `del ${fechaCorta(d.desde)} al ${fechaCorta(d.hasta)}`;
  if (tipo === 'semana-previa')
    return `En una semana ${d.nombre} se va de vacaciones`;
  if (tipo === 'canceladas')
    return `${d.nombre} canceló sus vacaciones ${rango}`;
  return `${d.nombre} se va de vacaciones ${rango}`;
}

const INTRO: Record<TipoAviso, (d: DatosAviso) => string> = {
  cargadas: (d) =>
    `${d.nombre} cargó vacaciones. Te avisamos porque trabajás con ${d.nombre} en el mismo equipo.`,
  'semana-previa': (d) =>
    `El ${fechaCorta(d.desde)} empiezan las vacaciones de ${d.nombre}. Es un buen momento para coordinar lo que haya pendiente.`,
  canceladas: (d) =>
    `${d.nombre} canceló estas vacaciones: va a estar trabajando esos días.`,
};

export function htmlAviso(tipo: TipoAviso, d: DatosAviso): string {
  const filas: [string, string][] = [
    ['Colaborador', d.nombre],
    ['Desde', fechaCorta(d.desde)],
    ['Hasta', fechaCorta(d.hasta)],
  ];
  if (tipo !== 'canceladas') {
    const habiles = diasHabiles(d.desde, d.hasta);
    filas.push([
      'Días hábiles',
      `${habiles} ${habiles === 1 ? 'día' : 'días'}`,
    ]);
    filas.push(['Vuelve', fechaCorta(diaDeVuelta(d.hasta))]);
  }
  if (d.proyectos.length) filas.push(['Proyectos', d.proyectos.join(', ')]);
  if (d.nota && tipo !== 'canceladas') filas.push(['Nota', d.nota]);

  const boton = `<p style="margin:24px 0 0;"><a href="${escapeHtml(d.enlace)}" style="display:inline-block; background:#111827; color:#ffffff; text-decoration:none; padding:10px 18px; border-radius:8px; font-size:14px; font-weight:600;">Ver vacaciones del equipo</a></p>`;
  return buildEmailShell({
    eyebrow: 'Vacaciones',
    title: asuntoAviso(tipo, d),
    intro: INTRO[tipo](d),
    bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${buildEmailRowsTable(filas)}</table>${boton}`,
  });
}
