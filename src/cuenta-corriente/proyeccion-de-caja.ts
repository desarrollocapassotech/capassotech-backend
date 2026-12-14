import type {
  CcMovementEntity,
  CcImputationEntity,
} from '../database/entities/cuenta-corriente.entity';
import { EPS, redondear } from './calculos';
import type { MovimientoDeCaja } from './flujo-de-caja';

// Proyección del Flujo de caja para los meses que vienen, por lo percibido: cada importe va al mes
// en que se espera que entre o salga la plata, de clientes (cobros) y colaboradores (pagos).
//  1. Lo que ya se debe: cada cargo con saldo pendiente, en el mes de su vencimiento (o de su
//     fecha, si no tiene). Lo vencido, o lo que vence en el mes en curso, va al primer mes
//     proyectado: el mes en curso muestra solo lo real.
//  2. Lo que todavía no se cargó: el cargo del mes de cada cuenta se genera al cerrar el mes, así
//     que los de los meses que vienen se estiman con el promedio de sus últimos 3 cargos del mes,
//     y se cobran o pagan el mes siguiente (vencen a los pocos días del cierre). Solo para las
//     cuentas con cargo del mes en el último mes cerrado, y en la moneda de ese cargo.

const MESES_PROMEDIO = 3;

/** yyyy-MM corrido `n` meses. */
export function sumarMeses(mes: string, n: number) {
  const [a, m] = mes.split('-').map(Number);
  const total = a * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

type Cargo = Pick<
  CcMovementEntity,
  | 'id'
  | 'side'
  | 'tipo'
  | 'origen'
  | 'clientId'
  | 'collaboratorId'
  | 'parentId'
  | 'month'
  | 'date'
  | 'dueDate'
  | 'currency'
  | 'amount'
>;

/**
 * `movimientos`: cargos y créditos de clientes y colaboradores. `imputaciones`: las vigentes (sin
 * deshacer). `mesActual` y `hasta`: yyyy-MM; se proyectan los meses después del actual hasta `hasta`.
 */
export function proyeccionDeCaja(
  { mesActual, hasta }: { mesActual: string; hasta: string },
  movimientos: Cargo[],
  imputaciones: Pick<CcImputationEntity, 'cargoId' | 'amount'>[],
) {
  const primero = sumarMeses(mesActual, 1);
  const salida = { cobros: new Map<string, MovimientoDeCaja>(), pagos: new Map<string, MovimientoDeCaja>() };
  if (hasta < primero) return { cobros: [], pagos: [] };

  const anotar = (c: Cargo, mes: string, importe: number) => {
    const cuentaId = c.side === 'cliente' ? c.clientId : c.collaboratorId;
    if (!cuentaId || mes > hasta || importe <= EPS) return;
    const destino = c.side === 'cliente' ? salida.cobros : salida.pagos;
    const clave = `${cuentaId}|${mes}|${c.currency}`;
    const actual = destino.get(clave) ?? { cuentaId, mes, moneda: c.currency, importe: 0 };
    actual.importe += importe;
    destino.set(clave, actual);
  };

  // 1. Saldo pendiente de cada cargo: menos lo imputado y los créditos que lo corrigen.
  const cancelado = new Map<string, number>();
  const restar = (id: string, n: number) => cancelado.set(id, (cancelado.get(id) ?? 0) + n);
  for (const i of imputaciones) restar(i.cargoId, Number(i.amount));
  for (const m of movimientos) {
    if (m.tipo === 'credito' && m.parentId) restar(m.parentId, Number(m.amount));
  }
  for (const c of movimientos) {
    if (c.tipo !== 'cargo') continue;
    const pendiente = redondear(Number(c.amount) - (cancelado.get(c.id) ?? 0));
    if (pendiente <= EPS) continue;
    const vence = (c.dueDate ?? c.date).slice(0, 7);
    anotar(c, vence < primero ? primero : vence, pendiente);
  }

  // 2. Cargos del mes que todavía no existen: promedio de los últimos cerrados de cada cuenta.
  //    Solo las cuentas con cargo del mes en el último mes cerrado (las que dejaron de facturar no
  //    se proyectan), y solo en las monedas de ese mes: si la condición cambió de moneda, los
  //    meses en la moneda vieja no cuentan, porque no son otro cargo sino el mismo con otro precio.
  const ultimoCerrado = sumarMeses(mesActual, -1);
  const desdePromedio = sumarMeses(mesActual, -MESES_PROMEDIO);
  // side|cuenta → moneda → mes → importe
  const porCuenta = new Map<string, { ejemplo: Cargo; monedas: Map<string, Map<string, number>> }>();
  for (const c of movimientos) {
    if (c.tipo !== 'cargo' || c.origen !== 'mes' || !c.month) continue;
    if (c.month < desdePromedio || c.month > ultimoCerrado) continue;
    const cuentaId = c.side === 'cliente' ? c.clientId : c.collaboratorId;
    if (!cuentaId) continue;
    const clave = `${c.side}|${cuentaId}`;
    const actual = porCuenta.get(clave) ?? { ejemplo: c, monedas: new Map() };
    const meses = actual.monedas.get(c.currency) ?? new Map<string, number>();
    meses.set(c.month, (meses.get(c.month) ?? 0) + Number(c.amount));
    actual.monedas.set(c.currency, meses);
    porCuenta.set(clave, actual);
  }
  for (const { ejemplo, monedas } of porCuenta.values()) {
    for (const [moneda, meses] of monedas) {
      if (!meses.has(ultimoCerrado)) continue;
      const promedio = [...meses.values()].reduce((t, n) => t + n, 0) / meses.size;
      const modelo = { ...ejemplo, currency: moneda } as Cargo;
      // El cargo del mes M (desde el actual) se cobra o paga en M + 1.
      for (let mes = primero; mes <= hasta; mes = sumarMeses(mes, 1)) anotar(modelo, mes, promedio);
    }
  }

  const lista = (m: Map<string, MovimientoDeCaja>) =>
    [...m.values()].map((x) => ({ ...x, importe: redondear(x.importe) })).filter((x) => x.importe > EPS);
  return { cobros: lista(salida.cobros), pagos: lista(salida.pagos) };
}
