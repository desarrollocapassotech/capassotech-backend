import {
  buildEmailRowsTable,
  buildEmailShell,
} from '../common/email-template.util';
import {
  diaDeVuelta,
  diasHabiles,
  diasEntre,
  fechaCorta,
  fechaLarga,
} from './vacaciones.fechas';

export type TipoDeAviso = 'carga' | 'recordatorio' | 'cancelacion';

export interface DatosDelAviso {
  nombre: string;
  desde: string;
  hasta: string;
  nota: string | null;
  /** Los proyectos que comparte con quien recibe el aviso. */
  proyectosEnComun: string[];
  /** Hoy en Argentina, para el recordatorio ("en 7 días"). */
  hoy: string;
}

const periodo = (desde: string, hasta: string) =>
  desde === hasta
    ? `el ${fechaCorta(desde)}`
    : `del ${fechaCorta(desde)} al ${fechaCorta(hasta)}`;

const cuandoEmpieza = (hoy: string, desde: string) => {
  const dias = diasEntre(hoy, desde);
  if (dias <= 0) return 'hoy';
  if (dias === 1) return 'mañana';
  if (dias === 7) return 'en una semana';
  return `en ${dias} días`;
};

export function asuntoDelAviso(
  tipo: TipoDeAviso,
  datos: DatosDelAviso,
): string {
  if (tipo === 'carga')
    return `${datos.nombre} se toma vacaciones ${periodo(datos.desde, datos.hasta)}`;
  if (tipo === 'cancelacion')
    return `${datos.nombre} canceló sus vacaciones ${periodo(datos.desde, datos.hasta)}`;
  return `${datos.nombre} se va de vacaciones ${cuandoEmpieza(datos.hoy, datos.desde)}`;
}

export function htmlDelAviso(tipo: TipoDeAviso, datos: DatosDelAviso): string {
  const intro =
    tipo === 'carga'
      ? `${datos.nombre} cargó vacaciones en el tracker. Te avisamos porque trabajan juntos.`
      : tipo === 'cancelacion'
        ? `${datos.nombre} canceló las vacaciones que había cargado: va a estar trabajando esos días.`
        : `Te recordamos que ${datos.nombre} se va de vacaciones ${cuandoEmpieza(datos.hoy, datos.desde)}. Si necesitás coordinar algo, es un buen momento.`;

  const habiles = diasHabiles(datos.desde, datos.hasta);
  const filas: [string, string][] = [
    ['Quién', datos.nombre],
    ['Desde', fechaLarga(datos.desde)],
    ['Hasta', fechaLarga(datos.hasta)],
  ];
  if (tipo !== 'cancelacion') {
    filas.push(
      ['Días hábiles', String(habiles)],
      ['Vuelve', fechaLarga(diaDeVuelta(datos.hasta))],
    );
  }
  if (datos.proyectosEnComun.length > 0)
    filas.push(['Proyectos en común', datos.proyectosEnComun.join(', ')]);
  if (datos.nota && tipo !== 'cancelacion') filas.push(['Nota', datos.nota]);

  return buildEmailShell({
    eyebrow: 'Vacaciones',
    title: asuntoDelAviso(tipo, datos),
    intro,
    bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${buildEmailRowsTable(filas)}</table>`,
  });
}
