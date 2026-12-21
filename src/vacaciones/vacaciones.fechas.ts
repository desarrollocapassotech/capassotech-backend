// Fechas de vacaciones como strings yyyy-MM-dd, sin horas: así no importa en qué zona horaria
// corre el server (Render corre en UTC). "Hoy" es siempre el de Argentina.

export { todayInArgentina as hoyEnArgentina } from '../birthday-reminders/birthday-reminders.dates';

/** Con cuántos días de anticipación sale el recordatorio al equipo. */
export const DIAS_AVISO_PREVIO = 7;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const aUtc = (fecha: string) => {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  return Date.UTC(anio, mes - 1, dia);
};

const deUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Si es una fecha yyyy-MM-dd que existe (rechaza 2026-02-30). */
export function esFechaValida(fecha: unknown): fecha is string {
  return (
    typeof fecha === 'string' &&
    FECHA.test(fecha) &&
    deUtc(aUtc(fecha)) === fecha
  );
}

export function sumarDias(fecha: string, dias: number): string {
  return deUtc(aUtc(fecha) + dias * 86_400_000);
}

/** Días de `desde` a `hasta` (positivo si `hasta` es después). */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((aUtc(hasta) - aUtc(desde)) / 86_400_000);
}

const diaDeLaSemana = (fecha: string) => new Date(aUtc(fecha)).getUTCDay();
const esFinDeSemana = (fecha: string) => [0, 6].includes(diaDeLaSemana(fecha));

/** Días hábiles (lunes a viernes, sin contar feriados) entre `desde` y `hasta`, ambos incluidos. */
export function diasHabiles(desde: string, hasta: string): number {
  let total = 0;
  for (let dia = desde; dia <= hasta; dia = sumarDias(dia, 1)) {
    if (!esFinDeSemana(dia)) total += 1;
  }
  return total;
}

/** El primer día hábil después de `hasta`: cuándo vuelve a trabajar. */
export function diaDeVuelta(hasta: string): string {
  let dia = sumarDias(hasta, 1);
  while (esFinDeSemana(dia)) dia = sumarDias(dia, 1);
  return dia;
}

const DIAS = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

/** "lunes 05/01/2027". */
export function fechaLarga(fecha: string): string {
  const [anio, mes, dia] = fecha.split('-');
  return `${DIAS[diaDeLaSemana(fecha)]} ${dia}/${mes}/${anio}`;
}

/** "05/01". */
export function fechaCorta(fecha: string): string {
  const [, mes, dia] = fecha.split('-');
  return `${dia}/${mes}`;
}

/** Si dos períodos (ambos días incluidos) se pisan. */
export function sePisan(
  a: { desde: string; hasta: string },
  b: { desde: string; hasta: string },
): boolean {
  return a.desde <= b.hasta && b.desde <= a.hasta;
}
