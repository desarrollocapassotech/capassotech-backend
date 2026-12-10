import type {
  CcImputationEntity,
  CcMovementEntity,
} from '../database/entities/cuenta-corriente.entity';
import { facturadoDelMes } from './facturado-del-mes';

const DIC = { desde: '2026-12-01', hasta: '2026-12-31' };

const mov = (m: Partial<CcMovementEntity>) =>
  ({
    side: 'cliente',
    origen: 'manual',
    currency: 'ARS',
    comprobantesPrevios: null,
    comprobantesAnulados: null,
    comprobanteRevisadoAt: null,
    ...m,
  }) as CcMovementEntity;

const imp = (i: Partial<CcImputationEntity>) =>
  ({
    reciboDe: null,
    reversedAt: null,
    exchangeRate: null,
    comprobanteId: null,
    comprobanteNumero: null,
    fechaEmision: null,
    documento: null,
    ...i,
  }) as CcImputationEntity;

const previo = (id: string, fecha: string | null, total: number, extra = {}) => ({
  comprobanteId: id,
  tipo: 'FACTURA_C',
  numero: `00002-0000000${id}`,
  total,
  moneda: 'ARS',
  ambiente: 'PRODUCCION',
  fecha,
  ...extra,
});

describe('facturadoDelMes', () => {
  it('suma las facturas emitidas en el mes, no las de otros meses ni las de prueba', () => {
    const cargos = [
      mov({ id: 'c1', tipo: 'cargo', date: '2026-11-30', comprobantesPrevios: [previo('1', '2026-12-01', 3080700)] }),
      mov({ id: 'c2', tipo: 'cargo', date: '2026-11-16', comprobantesPrevios: [previo('2', '2026-11-16', 400000)] }),
      mov({
        id: 'c3',
        tipo: 'cargo',
        date: '2026-10-31',
        comprobantesPrevios: [previo('3', '2026-12-02', 1, { ambiente: 'HOMOLOGACION' })],
      }),
    ];
    expect(facturadoDelMes(DIC, cargos, [], []).facturado).toEqual([{ moneda: 'ARS', importe: 3080700 }]);
  });

  it('un adjunto viejo sin fecha cuenta desde el día que se cargó', () => {
    const cargos = [
      mov({
        id: 'c1',
        tipo: 'cargo',
        date: '2026-11-30',
        comprobanteRevisadoAt: new Date('2026-12-01T13:00:00Z'),
        comprobantesPrevios: [previo('1', null, 836000, { adjuntoPath: 'x.pdf', ambiente: null })],
      }),
    ];
    expect(facturadoDelMes(DIC, cargos, [], []).facturado).toEqual([{ moneda: 'ARS', importe: 836000 }]);
  });

  it('la nota de crédito resta en su mes', () => {
    const cargos = [
      mov({
        id: 'c1',
        tipo: 'cargo',
        date: '2026-10-31',
        comprobantesAnulados: [
          {
            ...previo('1', null, 1000),
            fecha: '2026-11-05',
            notaCredito: { comprobanteId: 'nc1', tipo: 'NC_C', numero: '1', fecha: '2026-12-03', total: 1000 },
          },
        ],
      }),
    ];
    expect(facturadoDelMes(DIC, cargos, [], []).facturado).toEqual([{ moneda: 'ARS', importe: -1000 }]);
  });

  it('factura de un cobro en dólares: en pesos al TC de la imputación', () => {
    const cargos = [mov({ id: 'c1', tipo: 'cargo', date: '2026-11-30', currency: 'USD' })];
    const pagos = [mov({ id: 'p1', tipo: 'pago', date: '2026-12-04', currency: 'USD', amount: '100' })];
    const imputaciones = [
      imp({
        id: 'i1',
        pagoId: 'p1',
        cargoId: 'c1',
        paymentAmount: '100',
        exchangeRate: '1500',
        documento: 'factura',
        comprobanteId: 'f1',
        comprobanteNumero: '00002-00000009',
        fechaEmision: '2026-12-04',
      }),
    ];
    const r = facturadoDelMes(DIC, cargos, pagos, imputaciones);
    expect(r.facturado).toEqual([{ moneda: 'ARS', importe: 150000 }]);
    expect(r.cobradoSinFacturar).toEqual([]);
  });

  it('cobrado sin facturar: recibos, cobros sin comprobante y lo no imputado; no lo ya facturado', () => {
    const cargos = [
      mov({ id: 'c1', tipo: 'cargo', date: '2026-11-30' }),
      mov({ id: 'c2', tipo: 'cargo', date: '2026-11-30', comprobantesPrevios: [previo('9', '2026-11-30', 500)] }),
    ];
    const pagos = [
      mov({ id: 'p1', tipo: 'pago', date: '2026-12-02', amount: '300' }),
      mov({ id: 'p2', tipo: 'pago', date: '2026-12-03', amount: '500' }),
      mov({ id: 'p3', tipo: 'pago', date: '2026-11-20', amount: '999' }),
      mov({ id: 'p4', tipo: 'pago', date: '2026-12-01', amount: '50', origen: 'saldo_inicial' }),
    ];
    const imputaciones = [
      // Recibo: cobrado sin factura (y el resto del pago, sin imputar, también).
      imp({ id: 'i1', pagoId: 'p1', cargoId: 'c1', paymentAmount: '200', documento: 'recibo' }),
      // Cargo ya facturado antes de cobrarlo: no suma.
      imp({ id: 'i2', pagoId: 'p2', cargoId: 'c2', paymentAmount: '500' }),
    ];
    expect(facturadoDelMes(DIC, cargos, pagos, imputaciones).cobradoSinFacturar).toEqual([
      { moneda: 'ARS', importe: 300 },
    ]);
  });

  it('cobro facturado por fuera sin comprobante: va a lo facturado, en la fecha del cobro', () => {
    const cargos = [mov({ id: 'c1', tipo: 'cargo', date: '2026-11-30' })];
    const pagos = [
      mov({ id: 'p1', tipo: 'pago', date: '2026-12-02', amount: '1520000', facturadoAfuera: true }),
      mov({ id: 'p2', tipo: 'pago', date: '2026-12-03', amount: '15', currency: 'USD' }),
    ];
    const imputaciones = [imp({ id: 'i1', pagoId: 'p1', cargoId: 'c1', paymentAmount: '1520000' })];
    const r = facturadoDelMes(DIC, cargos, pagos, imputaciones);
    expect(r.facturado).toEqual([{ moneda: 'ARS', importe: 1520000 }]);
    expect(r.cobradoSinFacturar).toEqual([{ moneda: 'USD', importe: 15 }]);
  });

  it('factura deshecha en el mes: suma y resta su nota de crédito', () => {
    const cargos = [mov({ id: 'c1', tipo: 'cargo', date: '2026-11-30' })];
    const pagos = [mov({ id: 'p1', tipo: 'pago', date: '2026-12-02', amount: '100' })];
    const imputaciones = [
      imp({
        id: 'i1',
        pagoId: 'p1',
        cargoId: 'c1',
        paymentAmount: '100',
        documento: 'factura',
        comprobanteId: 'f1',
        comprobanteNumero: '1',
        fechaEmision: '2026-12-02',
        reversedAt: new Date('2026-12-05T15:00:00Z'),
      }),
    ];
    const r = facturadoDelMes(DIC, cargos, pagos, imputaciones);
    expect(r.facturado).toEqual([]);
    expect(r.cobradoSinFacturar).toEqual([{ moneda: 'ARS', importe: 100 }]);
  });
});
