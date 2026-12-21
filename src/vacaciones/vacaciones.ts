// Cuentas de fechas de vacaciones sobre strings yyyy-MM-dd, sin horas: así no importa en qué zona
// horaria corre el server (Render corre en UTC). No conoce feriados: los días hábiles son de lunes
// a viernes.

/** Días antes del inicio en que sale el recordatorio al equipo. */
export const DIAS_AVISO_PREVIO = 7;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const aUtc = (fecha: string) => {
  const [a, m, d] = fecha.split('-').map(Number);
  return Date.UTC(a, m - 1, d);
};

const deUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** La fecha es yyyy-MM-dd y existe (no 31/02). */
export function esFechaValida(valor: unknown): valor is string {
  return (
    typeof valor === 'string' &&
    FECHA.test(valor) &&
    deUtc(aUtc(valor)) === valor
  );
}

export function sumarDias(fecha: string, dias: number): string {
  return deUtc(aUtc(fecha) + dias * 86_400_000);
}

export function diasEntre(desde: string, hasta: string): number {
  return Math.round((aUtc(hasta) - aUtc(desde)) / 86_400_000);
}

const esFinDeSemana = (fecha: string) => {
  const dia = new Date(aUtc(fecha)).getUTCDay();
  return dia === 0 || dia === 6;
};

/** Días de lunes a viernes entre desde y hasta, los dos incluidos. */
export function diasHabiles(desde: string, hasta: string): number {
  let total = 0;
  for (let fecha = desde; fecha <= hasta; fecha = sumarDias(fecha, 1)) {
    if (!esFinDeSemana(fecha)) total += 1;
  }
  return total;
}

/** El primer día hábil después de las vacaciones. */
export function diaDeVuelta(hasta: string): string {
  let fecha = sumarDias(hasta, 1);
  while (esFinDeSemana(fecha)) fecha = sumarDias(fecha, 1);
  return fecha;
}

/** dd/MM/yyyy */
export function fechaCorta(fecha: string): string {
  const [a, m, d] = fecha.split('-');
  return `${d}/${m}/${a}`;
}

/** Los dos rangos comparten al menos un día. */
export function seSuperponen(
  a: { desde: string; hasta: string },
  b: { desde: string; hasta: string },
): boolean {
  return a.desde <= b.hasta && b.desde <= a.hasta;
}
