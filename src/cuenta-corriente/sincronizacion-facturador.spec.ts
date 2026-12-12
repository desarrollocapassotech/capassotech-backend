import type { ComprobanteFacturador } from './calculos';
import {
  cargoParaRevisar,
  cargosParaRefrescar,
  facturasHechasPorFuera,
  idsConocidos,
  imputacionesParaRefrescar,
  INTERVALO_REVISION_MS,
  toca,
} from './sincronizacion-facturador';

const previo = (comprobanteId: string, adjuntoPath?: string) => ({
  comprobanteId,
  adjuntoPath,
  tipo: 'FACTURA_A',
  numero: '00001-00000001',
  total: 1000,
  moneda: 'ARS',
  ambiente: 'PRODUCCION',
});

const factura = (
  id: string,
  extra: Partial<ComprobanteFacturador> = {},
): ComprobanteFacturador => ({
  id,
  tipo: 'FACTURA_A',
  estado: 'EMITIDO',
  ambiente: 'PRODUCCION',
  notas: [],
  ...extra,
});

describe('idsConocidos', () => {
  it('junta las facturas de las imputaciones (también deshechas), las previas y las anuladas con su nota', () => {
    const ids = idsConocidos(
      [
        { comprobantesPrevios: [previo('p1')], comprobantesAnulados: null },
        {
          comprobantesPrevios: null,
          comprobantesAnulados: [
            {
              ...previo('a1'),
              fecha: '2026-11-02',
              notaCredito: {
                comprobanteId: 'nc1',
                tipo: 'NOTA_CREDITO_A',
                numero: null,
                fecha: null,
                total: null,
              },
            },
          ],
        },
      ],
      [{ comprobanteId: 'i1' }, { comprobanteId: null }],
    );
    expect([...ids].sort()).toEqual(['a1', 'i1', 'nc1', 'p1']);
  });
});

describe('facturasHechasPorFuera', () => {
  const conocidos = new Set(['ya']);

  it('toma las facturas vigentes del ambiente que la cuenta no conoce', () => {
    const r = facturasHechasPorFuera(
      [
        factura('nueva'),
        factura('ya'),
        factura('anulada', { estado: 'ANULADO' }),
        factura('con-nota', { notas: [{ estado: 'EMITIDO', id: 'n' }] }),
        factura('nc', { tipo: 'NOTA_CREDITO_A' }),
        factura('prueba', { ambiente: 'HOMOLOGACION' }),
        factura('nueva'),
      ],
      conocidos,
      'PRODUCCION',
    );
    expect(r.map((c) => c.id)).toEqual(['nueva']);
  });

  it('una nota de crédito en borrador no la anula', () => {
    const r = facturasHechasPorFuera(
      [factura('f', { notas: [{ estado: 'BORRADOR', id: 'n' }] })],
      conocidos,
      'PRODUCCION',
    );
    expect(r.map((c) => c.id)).toEqual(['f']);
  });

  it('sin saber el ambiente no filtra por ambiente', () => {
    const r = facturasHechasPorFuera(
      [factura('prueba', { ambiente: 'HOMOLOGACION' })],
      conocidos,
      null,
    );
    expect(r).toHaveLength(1);
  });
});

describe('cargoParaRevisar', () => {
  const ahora = Date.UTC(2026, 11, 12, 15);
  const cargo = (
    extra: Partial<Parameters<typeof cargoParaRevisar>[0]> = {},
  ): Parameters<typeof cargoParaRevisar>[0] => ({
    side: 'cliente',
    origen: 'mes',
    month: '2026-11',
    comprobanteRevisadoAt: null,
    comprobantesPrevios: null,
    ...extra,
  });
  const hace = (ms: number) => new Date(ahora - ms);

  it('la primera vez siempre', () => {
    expect(cargoParaRevisar(cargo(), ahora)).toBe(true);
  });

  it('solo cargos del mes de clientes', () => {
    expect(cargoParaRevisar(cargo({ side: 'colaborador' }), ahora)).toBe(false);
    expect(cargoParaRevisar(cargo({ origen: 'manual' }), ahora, true)).toBe(
      false,
    );
  });

  it('sin factura, vuelve a mirar pasado el intervalo', () => {
    expect(
      cargoParaRevisar(cargo({ comprobanteRevisadoAt: hace(60_000) }), ahora),
    ).toBe(false);
    expect(
      cargoParaRevisar(
        cargo({ comprobanteRevisadoAt: hace(INTERVALO_REVISION_MS) }),
        ahora,
      ),
    ).toBe(true);
  });

  it('con una factura que lo cubre no vuelve a mirar; un adjunto no cuenta como factura del Facturador', () => {
    const viejo = hace(INTERVALO_REVISION_MS * 5);
    expect(
      cargoParaRevisar(
        cargo({
          comprobanteRevisadoAt: viejo,
          comprobantesPrevios: [previo('p1')],
        }),
        ahora,
      ),
    ).toBe(false);
    expect(
      cargoParaRevisar(
        cargo({
          comprobanteRevisadoAt: viejo,
          comprobantesPrevios: [previo('adjunto-1', 'cc/a.pdf')],
        }),
        ahora,
      ),
    ).toBe(true);
  });

  it('antes de emitir mira siempre', () => {
    expect(
      cargoParaRevisar(
        cargo({
          comprobanteRevisadoAt: hace(1000),
          comprobantesPrevios: [previo('p1')],
        }),
        ahora,
        true,
      ),
    ).toBe(true);
  });
});

describe('qué se refresca para ver lo anulado en el Facturador', () => {
  it('imputaciones vigentes con factura del Facturador que todavía puede cambiar', () => {
    const base = {
      reversedAt: null,
      documento: 'factura' as const,
      comprobanteId: 'c',
      comprobanteEstado: 'EMITIDO',
    };
    const r = imputacionesParaRefrescar([
      { ...base, id: 'ok' },
      {
        ...base,
        id: 'verificando',
        comprobanteEstado: 'PENDIENTE_VERIFICACION',
      },
      { ...base, id: 'deshecha', reversedAt: new Date() },
      { ...base, id: 'recibo', documento: 'recibo' as const },
      { ...base, id: 'sin-emitir', comprobanteId: null },
      { ...base, id: 'anulada', comprobanteEstado: 'ANULADO' },
    ]);
    expect(r.map((i) => i.id)).toEqual(['ok', 'verificando']);
  });

  it('cargos con alguna factura del Facturador (no solo adjuntos)', () => {
    const r = cargosParaRefrescar([
      { id: 'con', comprobantesPrevios: [previo('p1')] },
      { id: 'adjunto', comprobantesPrevios: [previo('a', 'cc/a.pdf')] },
      { id: 'sin', comprobantesPrevios: null },
    ]);
    expect(r.map((c) => c.id)).toEqual(['con']);
  });

  it('toca: la primera vez y pasado el intervalo', () => {
    expect(toca(undefined, 1000)).toBe(true);
    expect(toca(0, INTERVALO_REVISION_MS - 1)).toBe(false);
    expect(toca(0, INTERVALO_REVISION_MS)).toBe(true);
  });
});
