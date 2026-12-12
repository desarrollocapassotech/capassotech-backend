import type {
  CcImputationEntity,
  CcMovementEntity,
} from '../database/entities';
import { facturaVigente, type ComprobanteFacturador } from './calculos';

// Qué de la cuenta corriente se vuelve a mirar en el Facturador: las facturas hechas ahí directo
// (para no emitir otra igual) y lo que se anuló ahí (para que la cuenta no la siga contando).

/** Cada cuánto se vuelve a consultar al Facturador lo que ya se consultó, al abrir la cuenta. */
export const INTERVALO_REVISION_MS = 60 * 60 * 1000;

/** Si pasó el intervalo desde la última vez que se miró este comprobante o cargo. */
export const toca = (
  ultima: number | undefined,
  ahora: number,
  intervalo = INTERVALO_REVISION_MS,
) => ultima === undefined || ahora - ultima >= intervalo;

/** Estados del Facturador en los que la factura todavía puede anularse o cambiar. */
const ESTADOS_ABIERTOS = new Set([
  'EMITIDO',
  'EMITIENDO',
  'PENDIENTE_VERIFICACION',
  'RECHAZADO',
]);

const esFactura = (c: ComprobanteFacturador) =>
  (c.tipo ?? '').startsWith('FACTURA_');

/**
 * Ids del Facturador que la cuenta ya tiene en cuenta: los emitidos al imputar (también los de
 * imputaciones deshechas: su factura se anuló o ya no corresponde), los que cubren un cargo y los
 * anulados con su nota. Ninguno se vuelve a tomar como factura hecha por fuera.
 */
export function idsConocidos(
  movimientos: Pick<
    CcMovementEntity,
    'comprobantesPrevios' | 'comprobantesAnulados'
  >[],
  imputaciones: Pick<CcImputationEntity, 'comprobanteId'>[],
): Set<string> {
  const ids = new Set<string>();
  for (const i of imputaciones) if (i.comprobanteId) ids.add(i.comprobanteId);
  for (const m of movimientos) {
    for (const p of m.comprobantesPrevios ?? []) ids.add(p.comprobanteId);
    for (const a of m.comprobantesAnulados ?? []) {
      ids.add(a.comprobanteId);
      if (a.notaCredito) ids.add(a.notaCredito.comprobanteId);
    }
  }
  return ids;
}

/**
 * Facturas del período emitidas directo en el Facturador: vigentes, del ambiente en el que se
 * trabaja y que la cuenta todavía no conoce. Las notas de crédito y débito no cubren un mes.
 */
export function facturasHechasPorFuera(
  comprobantes: ComprobanteFacturador[],
  conocidos: Set<string>,
  ambiente: string | null,
): ComprobanteFacturador[] {
  const vistos = new Set<string>();
  return comprobantes.filter((c) => {
    if (vistos.has(c.id)) return false;
    vistos.add(c.id);
    return (
      esFactura(c) &&
      facturaVigente(c) &&
      !conocidos.has(c.id) &&
      (!ambiente || !c.ambiente || c.ambiente === ambiente)
    );
  });
}

/**
 * Si hay que (volver a) buscar en el Facturador las facturas del mes de este cargo. La primera vez
 * siempre; después, cada tanto, mientras el cargo no tenga una factura que lo cubra: una factura
 * hecha directo en el Facturador después de abrir la cuenta también tiene que aparecer.
 * `forzar`: antes de emitir, para no hacer otra factura del mismo mes.
 */
export function cargoParaRevisar(
  cargo: Pick<
    CcMovementEntity,
    | 'side'
    | 'origen'
    | 'month'
    | 'comprobanteRevisadoAt'
    | 'comprobantesPrevios'
  >,
  ahora: number,
  forzar = false,
): boolean {
  if (cargo.side !== 'cliente' || cargo.origen !== 'mes') return false;
  if (!cargo.comprobanteRevisadoAt) return true;
  if (forzar) return true;
  if ((cargo.comprobantesPrevios ?? []).some((p) => !p.adjuntoPath)) {
    return false;
  }
  return toca(cargo.comprobanteRevisadoAt.getTime(), ahora);
}

/** Imputaciones vigentes con una factura del Facturador que todavía puede anularse ahí. */
export function imputacionesParaRefrescar<
  T extends Pick<
    CcImputationEntity,
    'reversedAt' | 'documento' | 'comprobanteId' | 'comprobanteEstado'
  >,
>(imputaciones: T[]): T[] {
  return imputaciones.filter(
    (i) =>
      !i.reversedAt &&
      i.documento === 'factura' &&
      !!i.comprobanteId &&
      ESTADOS_ABIERTOS.has(i.comprobanteEstado ?? ''),
  );
}

/** Cargos con alguna factura del Facturador (no un adjunto) que los cubre. */
export function cargosParaRefrescar<
  T extends Pick<CcMovementEntity, 'comprobantesPrevios'>,
>(movimientos: T[]): T[] {
  return movimientos.filter((m) =>
    (m.comprobantesPrevios ?? []).some((p) => !p.adjuntoPath),
  );
}
