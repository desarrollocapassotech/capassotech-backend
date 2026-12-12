import type {
  CcMoneda,
  CcMovementEntity,
} from '../database/entities/cuenta-corriente.entity';
import { redondear } from './calculos';

// Para el Flujo de caja del Panel: la plata que entró y salió de verdad por la Cuenta corriente,
// por mes y en la moneda en que se movió. Entra lo que pagan los clientes y sale lo que se les
// paga a los colaboradores (los pagos cargados en su cuenta). El saldo inicial no es plata que
// se movió, así que no cuenta. Los gastos no pasan por acá: los suma el frontend.

export interface MovimientoDeCaja {
  /** Cliente que pagó o colaborador al que se le pagó. */
  cuentaId: string;
  /** yyyy-MM. */
  mes: string;
  moneda: CcMoneda;
  importe: number;
}

export interface FlujoDeCaja {
  anio: number;
  cobros: MovimientoDeCaja[];
  pagos: MovimientoDeCaja[];
}

/** `pagos`: los movimientos de tipo pago del año, de clientes y colaboradores. */
export function flujoDeCaja(
  anio: number,
  pagos: Pick<
    CcMovementEntity,
    'side' | 'tipo' | 'origen' | 'clientId' | 'collaboratorId' | 'date' | 'currency' | 'amount'
  >[],
): FlujoDeCaja {
  const cobros = new Map<string, MovimientoDeCaja>();
  const salidas = new Map<string, MovimientoDeCaja>();
  for (const p of pagos) {
    if (p.tipo !== 'pago' || p.origen === 'saldo_inicial') continue;
    if (!p.date?.startsWith(`${anio}-`)) continue;
    const cuentaId = p.side === 'cliente' ? p.clientId : p.collaboratorId;
    if (!cuentaId) continue;
    const mes = p.date.slice(0, 7);
    const destino = p.side === 'cliente' ? cobros : salidas;
    const clave = `${cuentaId}|${mes}|${p.currency}`;
    const actual = destino.get(clave) ?? { cuentaId, mes, moneda: p.currency, importe: 0 };
    actual.importe += Number(p.amount);
    destino.set(clave, actual);
  }
  const lista = (m: Map<string, MovimientoDeCaja>) =>
    [...m.values()]
      .map((x) => ({ ...x, importe: redondear(x.importe) }))
      .filter((x) => Math.abs(x.importe) > 0.005);
  return { anio, cobros: lista(cobros), pagos: lista(salidas) };
}
