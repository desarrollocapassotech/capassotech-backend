import type {
  CcImputationEntity,
  CcMovementEntity,
} from '../database/entities';
import { convertir, redondear } from './calculos';

// Los cobros de la cuenta corriente llegan al Facturador: cada imputación de un pago a un cargo
// facturado en el Facturador queda ahí como un recibo de cobro que cancela esas facturas.

/**
 * Desde cuándo se mandan. Los cobros anteriores pueden estar cargados a mano en el Facturador:
 * mandarlos los duplicaría.
 */
export const COBROS_AL_FACTURADOR_DESDE = new Date('2026-12-12T03:00:00Z');

/** Id del cobro en el Facturador: uno por imputación. */
export const referenciaCobro = (imputacionId: string) =>
  `cc-cobro-${imputacionId}`;

/** Lo que el Facturador devuelve de un cobro registrado. */
export interface CobroFacturador {
  id: string;
  referenciaExterna: string;
  anulado: boolean;
}

export interface FacturaDelCobro {
  comprobanteId: string;
  moneda: 'ARS' | 'USD';
  /** Total de la factura; null si no se conoce (la que emite el tracker al cobrar es por lo cobrado). */
  total: number | null;
}

export interface CobroParaFacturador {
  referenciaExterna: string;
  fecha: string;
  moneda: 'ARS' | 'USD';
  total: string;
  comprobantes: Array<{ comprobanteId: string; importe: string }>;
  imputacion?: { moneda: 'ARS' | 'USD'; importe: string; tipoCambio: string };
  medioPago?: string;
  observaciones?: string;
}

const esMoneda = (m: string | null | undefined): m is 'ARS' | 'USD' =>
  m === 'ARS' || m === 'USD';

/**
 * Las facturas del Facturador que cancela la imputación: la que emitió el tracker al cobrar o, si
 * el cargo ya estaba facturado, las que lo cubren. Un recibo o un comprobante adjunto no están
 * como factura en el Facturador.
 */
export function facturasDelCobro(
  i: Pick<
    CcImputationEntity,
    'documento' | 'comprobanteId' | 'comprobanteEstado'
  >,
  cargo: Pick<CcMovementEntity, 'comprobantesPrevios'>,
): FacturaDelCobro[] {
  if (i.documento === 'factura') {
    // El tracker la emite en pesos por lo cobrado.
    return i.comprobanteId && i.comprobanteEstado === 'EMITIDO'
      ? [{ comprobanteId: i.comprobanteId, moneda: 'ARS', total: null }]
      : [];
  }
  if (i.documento) return [];
  return (cargo.comprobantesPrevios ?? []).flatMap((p) =>
    !p.adjuntoPath &&
    !p.comprobanteId.startsWith('adjunto-') &&
    (p.tipo ?? 'FACTURA_').startsWith('FACTURA_') &&
    esMoneda(p.moneda)
      ? [{ comprobanteId: p.comprobanteId, moneda: p.moneda, total: p.total }]
      : [],
  );
}

/**
 * El tipo de cambio entre el pago y las facturas. El de la imputación, si lo tiene. Si no (cargo y
 * pago en la misma moneda, facturado antes en otra, como un cargo en dólares facturado en pesos),
 * el de las facturas del cargo: lo que suman sobre el importe del cargo.
 */
export function tipoDeCambio(
  i: Pick<CcImputationEntity, 'exchangeRate'>,
  pago: Pick<CcMovementEntity, 'currency'>,
  cargo: Pick<CcMovementEntity, 'currency' | 'amount'>,
  facturas: FacturaDelCobro[],
): number {
  const tc = Number(i.exchangeRate);
  if (tc > 0) return tc;
  const monedaDeuda = facturas[0]?.moneda;
  const delCargo = Number(cargo.amount);
  if (
    !monedaDeuda ||
    cargo.currency !== pago.currency ||
    cargo.currency === monedaDeuda ||
    !(delCargo > 0) ||
    facturas.some((f) => f.moneda === monedaDeuda && f.total == null)
  ) {
    return NaN;
  }
  const facturado = facturas
    .filter((f) => f.moneda === monedaDeuda)
    .reduce((t, f) => t + (f.total ?? 0), 0);
  if (!(facturado > 0)) return NaN;
  // Como todos los tipos de cambio de la cuenta: pesos por dólar.
  return monedaDeuda === 'ARS' ? facturado / delCargo : delCargo / facturado;
}

/**
 * El cobro tal como va al Facturador: lo que entró (en la moneda del pago) y lo que cancela de cada
 * factura, en la moneda de ellas. Se reparte en orden, sin pasarse del total de cada una; lo que
 * sobra queda a favor del cliente en el Facturador. null si no hay nada que mandar.
 */
export function cobroParaFacturador(
  i: Pick<CcImputationEntity, 'id' | 'paymentAmount' | 'exchangeRate'>,
  pago: Pick<
    CcMovementEntity,
    'tipo' | 'origen' | 'currency' | 'date' | 'paymentMethod'
  >,
  cargo: Pick<CcMovementEntity, 'concept' | 'currency' | 'amount'>,
  facturas: FacturaDelCobro[],
  /** Lo que cobros anteriores del mismo cargo ya cancelaron de estas facturas (en su moneda). */
  yaCancelado = 0,
): CobroParaFacturador | null {
  if (pago.tipo !== 'pago' || pago.origen === 'saldo_inicial') return null;
  const pagado = redondear(Number(i.paymentAmount));
  if (!facturas.length || !(pagado > 0)) return null;
  const monedaDeuda = facturas[0].moneda;
  const tc = tipoDeCambio(i, pago, cargo, facturas);
  if (pago.currency !== monedaDeuda && !(tc > 0)) return null;
  const cancela = convertir(pagado, pago.currency, monedaDeuda, tc);

  let resto = cancela;
  let anterior = yaCancelado;
  const comprobantes: CobroParaFacturador['comprobantes'] = [];
  for (const f of facturas) {
    if (f.moneda !== monedaDeuda || comprobantes.length >= 20) continue;
    if (resto < 0.01) break;
    // Lo que ya cancelaron los cobros anteriores ocupa las primeras facturas.
    const ocupado = f.total != null ? Math.min(anterior, f.total) : 0;
    anterior = redondear(anterior - ocupado);
    const importe = redondear(
      f.total != null ? Math.min(resto, f.total - ocupado) : resto,
    );
    if (importe < 0.01) continue;
    comprobantes.push({
      comprobanteId: f.comprobanteId,
      importe: importe.toFixed(2),
    });
    resto = redondear(resto - importe);
  }
  if (!comprobantes.length) return null;

  return {
    referenciaExterna: referenciaCobro(i.id),
    fecha: pago.date,
    moneda: pago.currency,
    total: pagado.toFixed(2),
    comprobantes,
    ...(pago.currency !== monedaDeuda
      ? {
          imputacion: {
            moneda: monedaDeuda,
            importe: cancela.toFixed(2),
            tipoCambio: String(Number(tc.toFixed(6))),
          },
        }
      : {}),
    ...(pago.paymentMethod?.trim()
      ? { medioPago: pago.paymentMethod.trim().slice(0, 100) }
      : {}),
    observaciones: `Cobro de la cuenta corriente: ${cargo.concept}`.slice(
      0,
      1000,
    ),
  };
}

/**
 * Lo que las imputaciones anteriores del mismo cargo (vigentes, sin comprobante propio) ya
 * cancelaron, en la moneda de sus facturas.
 */
export function canceladoAntes(
  i: Pick<CcImputationEntity, 'id' | 'cargoId' | 'createdAt'>,
  imputaciones: Pick<
    CcImputationEntity,
    | 'id'
    | 'cargoId'
    | 'createdAt'
    | 'reversedAt'
    | 'documento'
    | 'pagoId'
    | 'paymentAmount'
    | 'exchangeRate'
  >[],
  monedaDe: (pagoId: string) => 'ARS' | 'USD' | undefined,
  monedaDeuda: 'ARS' | 'USD',
  /** El de las facturas del cargo, para las imputaciones que no tienen uno propio. */
  tcDeFacturas = NaN,
): number {
  let total = 0;
  for (const o of imputaciones) {
    if (o.id === i.id || o.cargoId !== i.cargoId || o.reversedAt) continue;
    if (o.documento || o.createdAt >= i.createdAt) continue;
    const moneda = monedaDe(o.pagoId);
    const tc =
      Number(o.exchangeRate) > 0 ? Number(o.exchangeRate) : tcDeFacturas;
    if (!moneda || (moneda !== monedaDeuda && !(tc > 0))) continue;
    total += convertir(Number(o.paymentAmount), moneda, monedaDeuda, tc);
  }
  return redondear(total);
}

/**
 * Qué falta en el Facturador: los cobros vigentes que no están y los deshechos que siguen sin
 * anular. Solo cuentan las imputaciones desde `desde` y no las de adicionales de un recibo.
 */
export function cobrosAConciliar<
  T extends Pick<
    CcImputationEntity,
    'id' | 'createdAt' | 'reversedAt' | 'reciboDe'
  >,
>(
  imputaciones: T[],
  existentes: Map<string, Pick<CobroFacturador, 'anulado'>>,
  desde = COBROS_AL_FACTURADOR_DESDE,
): { registrar: T[]; anular: T[] } {
  const registrar: T[] = [];
  const anular: T[] = [];
  for (const i of imputaciones) {
    if (i.reciboDe || i.createdAt < desde) continue;
    const cobro = existentes.get(referenciaCobro(i.id));
    if (!i.reversedAt && !cobro) registrar.push(i);
    else if (i.reversedAt && cobro && !cobro.anulado) anular.push(i);
  }
  return { registrar, anular };
}
