import type {
  CcImputationEntity,
  CcMovementEntity,
} from '../database/entities';
import {
  canceladoAntes,
  cobroParaFacturador,
  cobrosAConciliar,
  facturasDelCobro,
  type FacturaDelCobro,
} from './cobros-facturador';

const pago = (extra: Partial<CcMovementEntity> = {}) =>
  ({
    tipo: 'pago',
    origen: 'manual',
    currency: 'ARS',
    date: '2026-12-12',
    paymentMethod: null,
    ...extra,
  }) as CcMovementEntity;
const imp = (extra: Partial<CcImputationEntity> = {}) =>
  ({
    id: 'i1',
    cargoId: 'c1',
    pagoId: 'p1',
    paymentAmount: '1000.00',
    exchangeRate: null,
    documento: null,
    reversedAt: null,
    reciboDe: null,
    createdAt: new Date('2026-12-12T15:00:00Z'),
    ...extra,
  }) as CcImputationEntity;
const cargo = { concept: 'Horas de noviembre' } as CcMovementEntity;
const ars = (comprobanteId: string, total: number | null): FacturaDelCobro => ({
  comprobanteId,
  moneda: 'ARS',
  total,
});

describe('facturasDelCobro', () => {
  const previo = (comprobanteId: string, extra = {}) => ({
    comprobanteId,
    tipo: 'FACTURA_C',
    numero: '00001-00000001',
    total: 500,
    moneda: 'ARS',
    ambiente: 'PRODUCCION',
    ...extra,
  });

  it('la factura que emitió el tracker al cobrar, si está emitida', () => {
    expect(
      facturasDelCobro(
        {
          documento: 'factura',
          comprobanteId: 'f1',
          comprobanteEstado: 'EMITIDO',
        },
        { comprobantesPrevios: null },
      ),
    ).toEqual([ars('f1', null)]);
    expect(
      facturasDelCobro(
        {
          documento: 'factura',
          comprobanteId: 'f1',
          comprobanteEstado: 'PENDIENTE_VERIFICACION',
        },
        { comprobantesPrevios: null },
      ),
    ).toEqual([]);
  });

  it('sin comprobante propio, las facturas que cubren el cargo (no los adjuntos)', () => {
    expect(
      facturasDelCobro(
        { documento: null, comprobanteId: null, comprobanteEstado: null },
        {
          comprobantesPrevios: [
            previo('f1'),
            previo('adjunto-1', { adjuntoPath: 'cc/a.pdf' }),
            previo('nd', { tipo: 'NOTA_DEBITO_C' }),
          ],
        },
      ),
    ).toEqual([ars('f1', 500)]);
  });

  it('un recibo o un adjunto no tienen factura en el Facturador', () => {
    for (const documento of ['recibo', 'adjunto'] as const) {
      expect(
        facturasDelCobro(
          { documento, comprobanteId: 'x', comprobanteEstado: 'EMITIDO' },
          { comprobantesPrevios: [previo('f1')] },
        ),
      ).toEqual([]);
    }
  });
});

describe('cobroParaFacturador', () => {
  it('reparte lo cobrado entre las facturas sin pasarse de cada una', () => {
    const c = cobroParaFacturador(
      imp(),
      pago({ paymentMethod: 'Transferencia' }),
      cargo,
      [ars('f1', 600), ars('f2', 600)],
    );
    expect(c).toEqual({
      referenciaExterna: 'cc-cobro-i1',
      fecha: '2026-12-12',
      moneda: 'ARS',
      total: '1000.00',
      comprobantes: [
        { comprobanteId: 'f1', importe: '600.00' },
        { comprobanteId: 'f2', importe: '400.00' },
      ],
      medioPago: 'Transferencia',
      observaciones: 'Cobro de la cuenta corriente: Horas de noviembre',
    });
  });

  it('lo que cancelaron cobros anteriores ocupa las primeras facturas', () => {
    const c = cobroParaFacturador(
      imp(),
      pago(),
      cargo,
      [ars('f1', 600), ars('f2', 600)],
      600,
    );
    expect(c?.comprobantes).toEqual([
      { comprobanteId: 'f2', importe: '600.00' },
    ]);
  });

  it('un pago en dólares de facturas en pesos lleva lo que cancela en pesos', () => {
    const c = cobroParaFacturador(
      imp({ paymentAmount: '100.00', exchangeRate: '1450.0000' }),
      pago({ currency: 'USD' }),
      cargo,
      [ars('f1', null)],
    );
    expect(c).toMatchObject({
      moneda: 'USD',
      total: '100.00',
      comprobantes: [{ comprobanteId: 'f1', importe: '145000.00' }],
      imputacion: { moneda: 'ARS', importe: '145000.00', tipoCambio: '1450' },
    });
  });

  it('nada que mandar: sin facturas, saldo inicial, crédito o sin tipo de cambio', () => {
    expect(cobroParaFacturador(imp(), pago(), cargo, [])).toBeNull();
    expect(
      cobroParaFacturador(imp(), pago({ origen: 'saldo_inicial' }), cargo, [
        ars('f1', 1),
      ]),
    ).toBeNull();
    expect(
      cobroParaFacturador(imp(), pago({ tipo: 'credito' }), cargo, [
        ars('f1', 1),
      ]),
    ).toBeNull();
    expect(
      cobroParaFacturador(imp(), pago({ currency: 'USD' }), cargo, [
        ars('f1', 1),
      ]),
    ).toBeNull();
  });
});

describe('canceladoAntes', () => {
  it('suma las imputaciones vigentes anteriores del mismo cargo, en la moneda de las facturas', () => {
    const esta = imp({ id: 'i3', createdAt: new Date('2026-12-12T15:00:00Z') });
    const otras = [
      imp({
        id: 'i1',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        paymentAmount: '100.00',
      }),
      imp({
        id: 'i2',
        pagoId: 'pusd',
        createdAt: new Date('2026-12-02T00:00:00Z'),
        paymentAmount: '1.00',
        exchangeRate: '1000',
      }),
      imp({
        id: 'deshecha',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        reversedAt: new Date(),
      }),
      imp({
        id: 'otro-cargo',
        cargoId: 'c2',
        createdAt: new Date('2026-12-01T00:00:00Z'),
      }),
      imp({ id: 'posterior', createdAt: new Date('2026-12-13T00:00:00Z') }),
      esta,
    ];
    expect(
      canceladoAntes(
        esta,
        otras,
        (id) => (id === 'pusd' ? 'USD' : 'ARS'),
        'ARS',
      ),
    ).toBe(1100);
  });
});

describe('cobrosAConciliar', () => {
  it('registra los nuevos y anula los deshechos que siguen vigentes en el Facturador', () => {
    const viejo = imp({
      id: 'viejo',
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    const nuevo = imp({ id: 'nuevo' });
    const ya = imp({ id: 'ya' });
    const deshecho = imp({ id: 'deshecho', reversedAt: new Date() });
    const deshechoSinCobro = imp({ id: 'deshecho2', reversedAt: new Date() });
    const adicional = imp({ id: 'adic', reciboDe: 'nuevo' });
    const r = cobrosAConciliar(
      [viejo, nuevo, ya, deshecho, deshechoSinCobro, adicional],
      new Map([
        ['cc-cobro-ya', { anulado: false }],
        ['cc-cobro-deshecho', { anulado: false }],
      ]),
    );
    expect(r.registrar.map((i) => i.id)).toEqual(['nuevo']);
    expect(r.anular.map((i) => i.id)).toEqual(['deshecho']);
  });
});
