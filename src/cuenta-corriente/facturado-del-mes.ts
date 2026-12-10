import type {
  CcComprobantePrevio,
  CcImputationEntity,
  CcMoneda,
  CcMovementEntity,
} from '../database/entities/cuenta-corriente.entity';
import { redondear } from './calculos';

// Para el Panel: lo que realmente se facturó en un mes (facturas con fecha de emisión en el mes,
// menos las notas de crédito del mes) y lo que se cobró en el mes sin factura (recibos, cobros
// sin comprobante y lo cobrado que todavía no se imputó). Solo clientes.

export interface MontoPorMoneda {
  moneda: CcMoneda;
  importe: number;
}

/** Fecha (yyyy-MM-dd) de un instante, en Argentina. */
export const diaArgentina = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(d);

const monedaValida = (m: string | null | undefined): CcMoneda | null =>
  m === 'ARS' || m === 'USD' ? m : null;

/** Factura que cuenta: la de prueba (homologación) o una sin número (rechazada) no. */
const facturaReal = (p: CcComprobantePrevio) =>
  p.ambiente !== 'HOMOLOGACION' && Boolean(p.numero) && p.total != null;

/**
 * Cuándo se emitió una factura del cargo. Las guardadas antes de tener fecha: un adjunto, el día
 * que se cargó (no hay otra); una del Facturador, sin fecha (el servicio la completa antes).
 */
export function fechaDelPrevio(
  p: CcComprobantePrevio,
  cargo: Pick<CcMovementEntity, 'comprobanteRevisadoAt' | 'date'>,
): string | null {
  if (p.fecha) return p.fecha;
  if (!p.adjuntoPath) return null;
  return cargo.comprobanteRevisadoAt
    ? diaArgentina(cargo.comprobanteRevisadoAt)
    : cargo.date;
}

/** La imputación quedó con su propia factura: emitida por el tracker o adjunta. */
export const imputacionFacturada = (
  i: Pick<CcImputationEntity, 'documento' | 'comprobanteNumero'>,
) =>
  i.documento === 'adjunto' ||
  (i.documento === 'factura' && Boolean(i.comprobanteNumero));

/** El cargo ya tiene una factura propia (hecha por fuera, sin cobro o adjunta): lo cobrado está facturado. */
const cargoFacturado = (c: CcMovementEntity) =>
  (c.comprobantesPrevios ?? []).some(facturaReal);

function agrupar(montos: MontoPorMoneda[]): MontoPorMoneda[] {
  const total = new Map<CcMoneda, number>();
  for (const m of montos) total.set(m.moneda, (total.get(m.moneda) ?? 0) + m.importe);
  return [...total]
    .map(([moneda, importe]) => ({ moneda, importe: redondear(importe) }))
    .filter((m) => Math.abs(m.importe) > 0.005);
}

/**
 * `cargos` y `pagos`: los de clientes. `imputaciones`: las de esos movimientos, también las
 * deshechas (una factura deshecha resta en el mes de su nota de crédito).
 */
export function facturadoDelMes(
  { desde, hasta }: { desde: string; hasta: string },
  cargos: CcMovementEntity[],
  pagos: CcMovementEntity[],
  imputaciones: CcImputationEntity[],
) {
  const enMes = (f: string | null | undefined) => !!f && f >= desde && f <= hasta;
  const facturado: MontoPorMoneda[] = [];
  // Una misma factura puede estar en dos cargos (por ejemplo, dos meses facturados juntos).
  const vistas = new Set<string>();
  const sumarUnaVez = (clave: string, m: MontoPorMoneda) => {
    if (vistas.has(clave)) return;
    vistas.add(clave);
    facturado.push(m);
  };

  const cargoPorId = new Map(cargos.map((c) => [c.id, c]));
  for (const cargo of cargos) {
    for (const p of cargo.comprobantesPrevios ?? []) {
      const moneda = monedaValida(p.moneda);
      if (!facturaReal(p) || !moneda) continue;
      if (enMes(fechaDelPrevio(p, cargo))) {
        sumarUnaVez(p.comprobanteId, { moneda, importe: p.total! });
      }
    }
    // Anulada: suma en el mes en que se emitió y su nota de crédito resta en el suyo.
    for (const a of cargo.comprobantesAnulados ?? []) {
      const moneda = monedaValida(a.moneda);
      if (a.ambiente === 'HOMOLOGACION' || !moneda || a.total == null) continue;
      if (enMes(a.fecha)) sumarUnaVez(a.comprobanteId, { moneda, importe: a.total });
      if (a.notaCredito && enMes(a.notaCredito.fecha)) {
        sumarUnaVez(a.notaCredito.comprobanteId, {
          moneda,
          importe: -(a.notaCredito.total ?? a.total),
        });
      }
    }
  }

  const pagoPorId = new Map(pagos.map((p) => [p.id, p]));
  for (const i of imputaciones) {
    const pago = pagoPorId.get(i.pagoId);
    if (!pago || !cargoPorId.has(i.cargoId) || i.reciboDe) continue;
    if (!imputacionFacturada(i)) continue;
    // La factura del tracker sale en pesos al TC de la imputación; el adjunto, por lo cobrado.
    const pagado = Number(i.paymentAmount);
    const monto: MontoPorMoneda =
      i.documento === 'factura' && pago.currency === 'USD' && Number(i.exchangeRate) > 0
        ? { moneda: 'ARS', importe: redondear(pagado * Number(i.exchangeRate)) }
        : { moneda: pago.currency, importe: pagado };
    const fecha = i.fechaEmision ?? pago.date;
    const clave = i.comprobanteId ?? `imputacion-${i.id}`;
    if (enMes(fecha)) sumarUnaVez(clave, monto);
    // Deshacer una factura del tracker emite su nota de crédito (un adjunto no se anula).
    if (i.documento === 'factura' && i.reversedAt && enMes(diaArgentina(i.reversedAt))) {
      sumarUnaVez(`${clave}-nc`, { ...monto, importe: -monto.importe });
    }
  }

  // Cobrado sin facturar: de cada cobro del mes, lo que no quedó cubierto por una factura. Si el
  // cobro está marcado como facturado por fuera (sin comprobante cargado), eso va a lo facturado.
  const vigentesPorPago = new Map<string, CcImputationEntity[]>();
  for (const i of imputaciones) {
    if (i.reversedAt || i.reciboDe) continue;
    vigentesPorPago.set(i.pagoId, [...(vigentesPorPago.get(i.pagoId) ?? []), i]);
  }
  const sinFacturar: MontoPorMoneda[] = [];
  for (const pago of pagos) {
    if (pago.origen === 'saldo_inicial' || !enMes(pago.date)) continue;
    const conFactura = (vigentesPorPago.get(pago.id) ?? [])
      .filter((i) => {
        const cargo = cargoPorId.get(i.cargoId);
        return imputacionFacturada(i) || (cargo != null && cargoFacturado(cargo));
      })
      .reduce((t, i) => t + Number(i.paymentAmount), 0);
    const resto = Number(pago.amount) - conFactura;
    if (!(resto > 0.005)) continue;
    (pago.facturadoAfuera ? facturado : sinFacturar).push({
      moneda: pago.currency,
      importe: resto,
    });
  }

  return {
    facturado: agrupar(facturado),
    cobradoSinFacturar: agrupar(sinFacturar),
  };
}
