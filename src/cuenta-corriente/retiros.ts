import type { ExpenseEntity } from '../database/entities';
import { gastoDelMes } from '../expenses/gastos';
import { redondear } from './calculos';
import type { MovimientoDeCaja } from './flujo-de-caja';

// Retiro del dueño: lo que saca cada mes para su sueldo, en ARS. Desde ARRANQUE_SALDO, lo que sobra
// del flujo neto del mes queda para la empresa y pasa al siguiente (el Flujo de caja del Panel).
// El sugerido es un porcentaje del flujo neto del mes que fija el usuario; el aviso mensual lo
// manda el día 1 por el mes que cerró. Espejo del cálculo de `FlujoDeCaja.tsx` en el frontend.

/** Primer mes con retiro y saldo que se arrastra. Mismo valor que en el frontend. */
export const ARRANQUE_SALDO = '2026-12';

export interface ResumenDelMes {
  mes: string;
  ingresos: number;
  egresos: number;
  flujoNeto: number;
}

/**
 * Ingresos (cobros de clientes), egresos (pagos a colaboradores y gastos del mes) y flujo neto de
 * un mes, en ARS al TC del mes (`tc`: ARS por USD). Los cobros y pagos son los de `flujoDeCaja`.
 */
export function resumenDelMes(
  mes: string,
  movimientos: { cobros: MovimientoDeCaja[]; pagos: MovimientoDeCaja[] },
  gastos: Array<Pick<ExpenseEntity, 'amount' | 'currency' | 'periodicity' | 'expenseDate'>>,
  tc: number,
): ResumenDelMes {
  const enArs = (importe: number, moneda: string) => (moneda === 'USD' ? importe * tc : importe);
  const delMes = (lista: MovimientoDeCaja[]) =>
    lista.filter((m) => m.mes === mes).reduce((t, m) => t + enArs(m.importe, m.moneda), 0);
  const ingresos = delMes(movimientos.cobros);
  const gastosDelMes = gastos
    .filter((g) => gastoDelMes(g, mes))
    .reduce((t, g) => t + enArs(Number(g.amount), g.currency), 0);
  const egresos = delMes(movimientos.pagos) + gastosDelMes;
  return {
    mes,
    ingresos: redondear(ingresos),
    egresos: redondear(egresos),
    flujoNeto: redondear(ingresos - egresos),
  };
}

/** El retiro sugerido: el porcentaje del flujo neto, en pesos enteros; nunca negativo. */
export function retiroSugerido(flujoNeto: number, porcentaje: number | null): number | null {
  if (porcentaje == null) return null;
  return Math.max(0, Math.round((flujoNeto * porcentaje) / 100));
}
