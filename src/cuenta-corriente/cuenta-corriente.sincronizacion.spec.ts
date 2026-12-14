import { FindOperator } from 'typeorm';
import type {
  CcImputationEntity,
  CcMovementEntity,
} from '../database/entities';
import type { FacturacionService } from '../facturacion/facturacion.service';
import type { FacturadorClient } from '../integrations/facturador.client';
import type { ComprobanteFacturador } from './calculos';
import { CuentaCorrienteService } from './cuenta-corriente.service';
import { INTERVALO_REVISION_MS } from './sincronizacion-facturador';
import type { CobroFacturador, CobroParaFacturador } from './cobros-facturador';

// La cuenta corriente contra el Facturador: facturas hechas ahí directo y anulaciones hechas ahí.

type Fila = Record<string, unknown>;

/** Lo justo de un repositorio de TypeORM, en memoria (con In e IsNull). */
function repo<T extends Fila>(filas: T[]) {
  const cumple = (f: Fila, where: Fila) =>
    Object.entries(where).every(([k, v]) => {
      if (v instanceof FindOperator) {
        if (v.type === 'in') return (v.value as unknown[]).includes(f[k]);
        if (v.type === 'isNull') return f[k] == null;
        throw new Error(`Operador no previsto: ${v.type}`);
      }
      return f[k] === v;
    });
  const filtrar = (where: Fila | Fila[]) =>
    filas.filter((f) =>
      (Array.isArray(where) ? where : [where]).some((w) => cumple(f, w)),
    );
  const copia = (f: T) => structuredClone(f);
  return {
    filas,
    find: jest.fn(({ where }: { where: Fila | Fila[] }) =>
      Promise.resolve(filtrar(where).map(copia)),
    ),
    findBy: jest.fn((where: Fila) =>
      Promise.resolve(filtrar(where).map(copia)),
    ),
    findOneBy: jest.fn((where: Fila) => {
      const f = filtrar(where)[0];
      return Promise.resolve(f ? copia(f) : null);
    }),
    update: jest.fn((where: Fila, cambios: Fila) => {
      for (const f of filtrar(where)) Object.assign(f, cambios);
      return Promise.resolve({});
    }),
    save: jest.fn((e: T) => {
      const f = filas.find((x) => x.id === e.id);
      if (f) Object.assign(f, e);
      return Promise.resolve(e);
    }),
  };
}

const ahora = Date.now();

function cargo(extra: Partial<CcMovementEntity> = {}): CcMovementEntity {
  return {
    id: 'cargo-nov',
    side: 'cliente',
    clientId: 'c1',
    collaboratorId: null,
    tipo: 'cargo',
    origen: 'mes',
    month: '2026-11',
    detail: { lineas: [] },
    comprobantesPrevios: null,
    comprobantesAnulados: null,
    comprobanteRevisadoAt: null,
    ...extra,
  } as unknown as CcMovementEntity;
}

function imputacion(extra: Partial<CcImputationEntity> = {}) {
  return {
    id: 'imp1',
    pagoId: 'pago1',
    cargoId: 'cargo-nov',
    documento: 'factura',
    comprobanteId: 'f-tracker',
    comprobanteEstado: 'EMITIDO',
    comprobanteTipo: 'FACTURA_A',
    comprobanteNumero: '00001-00000007',
    comprobanteError: null,
    reversedAt: null,
    reversalReason: null,
    ...extra,
  } as unknown as CcImputationEntity;
}

const factura = (
  id: string,
  extra: Partial<ComprobanteFacturador> = {},
): ComprobanteFacturador => ({
  id,
  tipo: 'FACTURA_A',
  estado: 'EMITIDO',
  ambiente: 'PRODUCCION',
  puntoVenta: 1,
  numero: 12,
  fechaEmision: '2026-12-01',
  moneda: 'ARS',
  importes: { total: '121000.00' },
  notas: [],
  ...extra,
});

function armar(opciones: {
  movimientos: CcMovementEntity[];
  imputaciones?: CcImputationEntity[];
  delPeriodo?: ComprobanteFacturador[];
  comprobantes?: ComprobanteFacturador[];
  cobros?: CobroFacturador[];
}) {
  const movimientos = repo(opciones.movimientos as unknown as Fila[]);
  const imputaciones = repo((opciones.imputaciones ?? []) as unknown as Fila[]);
  const comprobantes = new Map(
    (opciones.comprobantes ?? []).map((c) => [c.id, c]),
  );
  let caido = false;
  const siAnda = <T>(v: T) =>
    caido ? Promise.reject(new Error('Facturador caído')) : Promise.resolve(v);
  const comprobantesDelPeriodo = jest.fn(() =>
    siAnda(opciones.delPeriodo ?? []),
  );
  const cobros = new Map(
    (opciones.cobros ?? []).map((c) => [c.referenciaExterna, c]),
  );
  const registrarCobro = jest.fn((c: CobroParaFacturador) =>
    siAnda({ id: 'r', referenciaExterna: c.referenciaExterna, anulado: false }),
  );
  const anularCobro = jest.fn((ref: string) =>
    siAnda({ id: 'r', referenciaExterna: ref, anulado: true }),
  );
  const facturacion = {
    cobrosPorReferencia: jest.fn((refs: string[]) =>
      siAnda(
        new Map(
          refs.flatMap((r) => (cobros.has(r) ? [[r, cobros.get(r)!]] : [])),
        ),
      ),
    ),
    registrarCobro,
    anularCobro,
    ambienteDelFacturador: jest.fn(() => siAnda('PRODUCCION')),
    clientesEnFacturador: jest.fn(() => siAnda(['fc-acme'])),
    comprobantesDelPeriodo,
    itemsPorReferencia: jest.fn(() => siAnda(new Map())),
  } as unknown as FacturacionService;
  const pedir = jest.fn((metodo: string, ruta: string) => {
    const id = decodeURIComponent(ruta.split('/')[2] ?? '');
    const c = comprobantes.get(id);
    if (metodo !== 'GET' || !c) {
      return Promise.reject(new Error(`No previsto: ${metodo} ${ruta}`));
    }
    return siAnda(structuredClone(c));
  });
  const facturador = { pedir } as unknown as FacturadorClient;
  const nada = {} as never;
  const servicio = new CuentaCorrienteService(
    nada,
    nada,
    movimientos as never,
    imputaciones as never,
    nada,
    nada,
    nada,
    nada,
    nada,
    nada,
    nada,
    nada,
    nada,
    facturacion,
    facturador,
    nada,
    nada,
    nada,
    nada,
  );
  const privado = servicio as unknown as {
    revisarComprobantes(
      m: CcMovementEntity[],
      email?: string,
      forzar?: boolean,
    ): Promise<boolean>;
    refrescarAnulaciones(
      m: CcMovementEntity[],
      email?: string,
    ): Promise<boolean>;
    cobrosAlFacturador(
      clienteId: string,
      email?: string,
      forzar?: boolean,
    ): Promise<void>;
  };
  return {
    registrarCobro,
    anularCobro,
    movimientos,
    imputaciones,
    comprobantes,
    comprobantesDelPeriodo,
    pedir,
    privado,
    caer() {
      caido = true;
    },
  };
}

describe('facturas hechas directo en el Facturador', () => {
  it('quedan en el cargo del mes que cubren, junto a lo que ya tenía, y sin repetir las conocidas', async () => {
    const adjunto = {
      comprobanteId: 'adjunto-1',
      adjuntoPath: 'cc/a.pdf',
      tipo: 'FACTURA_A',
      numero: '00002-00000001',
      total: 10,
      moneda: 'ARS',
      ambiente: null,
    };
    const t = armar({
      movimientos: [cargo({ comprobantesPrevios: [adjunto] })],
      imputaciones: [imputacion()],
      delPeriodo: [
        factura('f-faktia'),
        factura('f-tracker'),
        factura('f-prueba', { ambiente: 'HOMOLOGACION' }),
      ],
    });
    const ok = await t.privado.revisarComprobantes(
      [cargo({ comprobantesPrevios: [adjunto] })],
      'yo@capasso.tech',
    );
    expect(ok).toBe(true);
    const guardado = t.movimientos.filas[0] as unknown as CcMovementEntity;
    expect(guardado.comprobantesPrevios).toEqual([
      adjunto,
      {
        comprobanteId: 'f-faktia',
        tipo: 'FACTURA_A',
        numero: '00001-00000012',
        total: 121000,
        moneda: 'ARS',
        ambiente: 'PRODUCCION',
        fecha: '2026-12-01',
      },
    ]);
    expect(guardado.comprobanteRevisadoAt).toBeInstanceOf(Date);
    expect(t.comprobantesDelPeriodo).toHaveBeenCalledWith(
      'fc-acme',
      '2026-11',
      'yo@capasso.tech',
    );
  });

  it('una factura hecha después de abrir la cuenta aparece la vez siguiente, pasado el intervalo', async () => {
    const revisado = new Date(ahora - 60_000);
    const t = armar({
      movimientos: [cargo({ comprobanteRevisadoAt: revisado })],
      delPeriodo: [factura('f-nueva')],
    });
    await t.privado.revisarComprobantes([
      cargo({ comprobanteRevisadoAt: revisado }),
    ]);
    expect(t.comprobantesDelPeriodo).not.toHaveBeenCalled();

    const viejo = new Date(ahora - INTERVALO_REVISION_MS - 1);
    await t.privado.revisarComprobantes([
      cargo({ comprobanteRevisadoAt: viejo }),
    ]);
    const guardado = t.movimientos.filas[0] as unknown as CcMovementEntity;
    expect(guardado.comprobantesPrevios?.map((p) => p.comprobanteId)).toEqual([
      'f-nueva',
    ]);
  });

  it('antes de emitir se mira siempre, aunque se haya mirado recién', async () => {
    const revisado = new Date(ahora - 1000);
    const t = armar({
      movimientos: [cargo({ comprobanteRevisadoAt: revisado })],
      delPeriodo: [factura('f-nueva')],
    });
    await t.privado.revisarComprobantes(
      [cargo({ comprobanteRevisadoAt: revisado })],
      undefined,
      true,
    );
    const guardado = t.movimientos.filas[0] as unknown as CcMovementEntity;
    expect(guardado.comprobantesPrevios).toHaveLength(1);
  });

  it('una factura que abarca dos meses queda en uno solo de los cargos', async () => {
    const oct = cargo({ id: 'cargo-oct', month: '2026-10' });
    const nov = cargo();
    const t = armar({
      movimientos: [oct, nov],
      delPeriodo: [factura('f-bimestral')],
    });
    await t.privado.revisarComprobantes([
      cargo({ id: 'cargo-oct', month: '2026-10' }),
      cargo(),
    ]);
    const [a, b] = t.movimientos.filas as unknown as CcMovementEntity[];
    expect(a.comprobantesPrevios).toHaveLength(1);
    expect(b.comprobantesPrevios).toBeNull();
  });

  it('si el Facturador no responde devuelve false y el cargo queda sin revisar', async () => {
    const t = armar({ movimientos: [cargo()] });
    t.caer();
    await expect(t.privado.revisarComprobantes([cargo()])).resolves.toBe(false);
    const guardado = t.movimientos.filas[0] as unknown as CcMovementEntity;
    expect(guardado.comprobanteRevisadoAt).toBeNull();
  });
});

describe('anulaciones hechas en el Facturador', () => {
  it('una factura de un cobro anulada con nota de crédito deshace la imputación', async () => {
    const t = armar({
      movimientos: [cargo()],
      imputaciones: [imputacion()],
      comprobantes: [
        factura('f-tracker', {
          estado: 'ANULADO',
          notas: [{ estado: 'EMITIDO', id: 'nc1', tipo: 'NOTA_CREDITO_A' }],
        }),
      ],
    });
    await expect(t.privado.refrescarAnulaciones([cargo()])).resolves.toBe(true);
    const imp = t.imputaciones.filas[0] as unknown as CcImputationEntity;
    expect(imp.comprobanteEstado).toBe('ANULADO');
    expect(imp.reversedAt).toBeInstanceOf(Date);
  });

  it('una factura que cubría el cargo pasa a sus anuladas y el cargo vuelve a poder emitir', async () => {
    const previo = {
      comprobanteId: 'f-previa',
      tipo: 'FACTURA_A',
      numero: '00001-00000012',
      total: 121000,
      moneda: 'ARS',
      ambiente: 'PRODUCCION',
    };
    const t = armar({
      movimientos: [cargo({ comprobantesPrevios: [previo] })],
      comprobantes: [
        factura('f-previa', {
          estado: 'ANULADO',
          notas: [
            { estado: 'EMITIDO', id: 'nc9', tipo: 'NOTA_CREDITO_A', numero: 3 },
          ],
        }),
        factura('nc9', {
          tipo: 'NOTA_CREDITO_A',
          numero: 3,
          fechaEmision: '2026-12-10',
        }),
      ],
    });
    await t.privado.refrescarAnulaciones([
      cargo({ comprobantesPrevios: [previo] }),
    ]);
    const guardado = t.movimientos.filas[0] as unknown as CcMovementEntity;
    expect(guardado.comprobantesPrevios).toBeNull();
    expect(guardado.comprobantesAnulados).toHaveLength(1);
    const [anulada] = guardado.comprobantesAnulados!;
    expect(anulada.comprobanteId).toBe('f-previa');
    expect(anulada.notaCredito).toMatchObject({
      comprobanteId: 'nc9',
      numero: '00001-00000003',
      fecha: '2026-12-10',
    });
  });

  it('lo vigente queda igual y no se vuelve a consultar dentro del intervalo', async () => {
    const t = armar({
      movimientos: [cargo()],
      imputaciones: [imputacion()],
      comprobantes: [factura('f-tracker', { numero: 7 })],
    });
    await t.privado.refrescarAnulaciones([cargo()]);
    await expect(t.privado.refrescarAnulaciones([cargo()])).resolves.toBe(
      false,
    );
    expect(t.pedir).toHaveBeenCalledTimes(1);
    const imp = t.imputaciones.filas[0] as unknown as CcImputationEntity;
    expect(imp.reversedAt).toBeNull();
    expect(imp.comprobanteEstado).toBe('EMITIDO');
  });

  it('las imputaciones deshechas, con recibo o sin factura no se consultan', async () => {
    const t = armar({
      movimientos: [cargo()],
      imputaciones: [
        imputacion({ id: 'a', reversedAt: new Date() }),
        imputacion({ id: 'b', documento: 'recibo', comprobanteId: null }),
        imputacion({ id: 'c', documento: null, comprobanteId: null }),
      ],
    });
    await expect(t.privado.refrescarAnulaciones([cargo()])).resolves.toBe(
      false,
    );
    expect(t.pedir).not.toHaveBeenCalled();
  });
});

describe('cobros al Facturador', () => {
  const nuevo = new Date('2026-12-12T15:00:00Z');
  const pago = (extra: Partial<CcMovementEntity> = {}) =>
    ({
      id: 'pago1',
      side: 'cliente',
      clientId: 'c1',
      tipo: 'pago',
      origen: 'manual',
      currency: 'ARS',
      date: '2026-12-12',
      paymentMethod: 'Transferencia',
      ...extra,
    }) as unknown as CcMovementEntity;
  const cobrada = (extra: Partial<CcImputationEntity> = {}) =>
    imputacion({
      paymentAmount: '121000.00',
      amount: '121000.00',
      exchangeRate: null,
      reciboDe: null,
      createdAt: nuevo,
      ...extra,
    });

  it('un cobro nuevo con su factura del Facturador va como recibo que la cancela', async () => {
    const t = armar({
      movimientos: [cargo({ concept: 'Horas de noviembre' }), pago()],
      imputaciones: [cobrada()],
    });
    await t.privado.cobrosAlFacturador('c1', 'yo@capasso.tech');
    expect(t.registrarCobro).toHaveBeenCalledWith(
      {
        referenciaExterna: 'cc-cobro-imp1',
        fecha: '2026-12-12',
        moneda: 'ARS',
        total: '121000.00',
        comprobantes: [{ comprobanteId: 'f-tracker', importe: '121000.00' }],
        medioPago: 'Transferencia',
        observaciones: 'Cobro de la cuenta corriente: Horas de noviembre',
      },
      'yo@capasso.tech',
    );
  });

  it('no repite los que ya están, ni manda los anteriores al arranque ni los de facturas sin emitir', async () => {
    const t = armar({
      movimientos: [cargo({ concept: 'x' }), pago()],
      imputaciones: [
        cobrada(),
        cobrada({
          id: 'imp-vieja',
          createdAt: new Date('2026-12-01T12:00:00Z'),
        }),
        cobrada({ id: 'imp-pendiente', comprobanteEstado: 'PENDIENTE' }),
      ],
      cobros: [{ id: 'r', referenciaExterna: 'cc-cobro-imp1', anulado: false }],
    });
    await t.privado.cobrosAlFacturador('c1');
    expect(t.registrarCobro).not.toHaveBeenCalled();
  });

  it('un cobro deshecho se anula en el Facturador una sola vez', async () => {
    const t = armar({
      movimientos: [cargo({ concept: 'x' }), pago()],
      imputaciones: [
        cobrada({ reversedAt: new Date(), reversalReason: 'Era de otro mes' }),
        cobrada({ id: 'imp2', reversedAt: new Date() }),
      ],
      cobros: [
        { id: 'r1', referenciaExterna: 'cc-cobro-imp1', anulado: false },
        { id: 'r2', referenciaExterna: 'cc-cobro-imp2', anulado: true },
      ],
    });
    await t.privado.cobrosAlFacturador('c1');
    expect(t.anularCobro).toHaveBeenCalledTimes(1);
    expect(t.anularCobro).toHaveBeenCalledWith(
      'cc-cobro-imp1',
      'Era de otro mes',
      undefined,
    );
  });

  it('al abrir la cuenta se revisa cada tanto; forzado, siempre; y si el Facturador no responde no corta nada', async () => {
    const t = armar({
      movimientos: [cargo({ concept: 'x' }), pago()],
      imputaciones: [cobrada()],
    });
    t.caer();
    await expect(t.privado.cobrosAlFacturador('c1')).resolves.toBeUndefined();
    await t.privado.cobrosAlFacturador('c1');
    expect(t.registrarCobro).not.toHaveBeenCalled();
    await t.privado.cobrosAlFacturador('c1', undefined, true);
    expect(t.registrarCobro).not.toHaveBeenCalled();
  });
});
