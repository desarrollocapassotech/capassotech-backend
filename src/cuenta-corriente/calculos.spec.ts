import {
  adicionalesValidos,
  calcularImputacion,
  calcularSaldos,
  comprobanteAnuladoDe,
  comprobantePrevioDe,
  conceptoDeCuota,
  convertir,
  cuotasAGenerar,
  facturasDeItems,
  facturaSinAnular,
  facturaVigente,
  fechaDeCuota,
  lineasDelComprobante,
  lineasDelRecibo,
  mesesCerrados,
  netoDeTotal,
  proximoVencimientoSinImputar,
  reciboEditadoQueSeImprime,
  reciboEditadoValido,
  resolverAjuste,
  sumaDeLineas,
} from './calculos';

describe('proximoVencimientoSinImputar', () => {
  const cargo = (id: string, importe: number, vencimiento: string | null) => ({
    id,
    tipo: 'cargo' as const,
    parentId: null,
    importe,
    vencimiento,
  });

  it('devuelve el vencimiento más antiguo con algo pendiente', () => {
    expect(
      proximoVencimientoSinImputar(
        [cargo('a', 100, '2026-12-05'), cargo('b', 100, '2026-10-05')],
        [],
      ),
    ).toBe('2026-10-05');
  });
  it('saltea lo cancelado, pero no lo imputado en parte', () => {
    const movimientos = [
      cargo('a', 100, '2026-10-05'),
      cargo('b', 100, '2026-11-05'),
    ];
    expect(
      proximoVencimientoSinImputar(movimientos, [
        { cargoId: 'a', importeCargo: 100 },
        { cargoId: 'b', importeCargo: 40 },
      ]),
    ).toBe('2026-11-05');
  });
  it('descuenta los créditos del cargo', () => {
    expect(
      proximoVencimientoSinImputar(
        [
          cargo('a', 100, '2026-10-05'),
          {
            id: 'c',
            tipo: 'credito',
            parentId: 'a',
            importe: 100,
            vencimiento: null,
          },
        ],
        [],
      ),
    ).toBeNull();
  });
  it('ignora los cargos sin vencimiento y los pagos', () => {
    expect(
      proximoVencimientoSinImputar(
        [
          cargo('a', 100, null),
          {
            id: 'p',
            tipo: 'pago',
            parentId: null,
            importe: 100,
            vencimiento: '2026-10-05',
          },
        ],
        [],
      ),
    ).toBeNull();
  });
});

describe('convertir', () => {
  it('no toca el importe si es la misma moneda, aunque no haya TC', () => {
    expect(convertir(100, 'ARS', 'ARS', null)).toBe(100);
  });
  it('multiplica de USD a ARS y divide de ARS a USD', () => {
    expect(convertir(10, 'USD', 'ARS', 1500)).toBe(15000);
    expect(convertir(15000, 'ARS', 'USD', 1500)).toBe(10);
  });
  it('falla sin TC si hay que convertir', () => {
    expect(() => convertir(10, 'USD', 'ARS', null)).toThrow();
  });
});

describe('calcularImputacion', () => {
  const base = {
    pendienteCargo: 1000,
    disponiblePago: 400,
    monedaCargo: 'USD' as const,
    monedaPago: 'USD' as const,
  };

  it('pago parcial: imputa solo lo disponible', () => {
    expect(calcularImputacion(base)).toEqual({
      importeCargo: 400,
      importePago: 400,
    });
  });
  it('un importe mayor no es error: se topea con lo pendiente', () => {
    expect(
      calcularImputacion({
        ...base,
        disponiblePago: 5000,
        importe: 2000,
      }),
    ).toEqual({ importeCargo: 1000, importePago: 1000 });
  });
  it('cobro en pesos contra deuda en dólares, al TC indicado', () => {
    expect(
      calcularImputacion({
        ...base,
        monedaPago: 'ARS',
        disponiblePago: 600000,
        tc: 1500,
      }),
    ).toEqual({ importeCargo: 400, importePago: 600000 });
  });
  it('no deja un centavo suelto al consumir todo el pago en otra moneda', () => {
    const r = calcularImputacion({
      ...base,
      monedaPago: 'ARS',
      disponiblePago: 100000,
      tc: 1333.33,
    });
    expect(r?.importePago).toBe(100000);
  });
  it('sin nada para imputar devuelve null', () => {
    expect(calcularImputacion({ ...base, disponiblePago: 0 })).toBeNull();
  });
});

describe('calcularSaldos', () => {
  const mov = (
    id: string,
    tipo: 'cargo' | 'pago' | 'credito',
    importe: number,
    moneda: 'USD' | 'ARS',
    fecha: string,
  ) => ({ id, tipo, importe, moneda, fecha, creado: 0 });

  it('acumula por moneda sin mezclarlas', () => {
    const { finales } = calcularSaldos(
      [
        mov('a', 'cargo', 100, 'USD', '2026-10-31'),
        mov('b', 'cargo', 5000, 'ARS', '2026-10-31'),
        mov('c', 'pago', 40, 'USD', '2026-11-02'),
      ],
      [],
    );
    expect(finales).toEqual({ USD: 60, ARS: 5000 });
  });
  it('un pago en pesos imputado a una deuda en dólares cancela las dos monedas', () => {
    const { finales } = calcularSaldos(
      [
        mov('cargo', 'cargo', 100, 'USD', '2026-10-31'),
        mov('pago', 'pago', 150000, 'ARS', '2026-11-02'),
      ],
      [
        {
          pagoId: 'pago',
          importeCargo: 100,
          importePago: 150000,
          monedaCargo: 'USD',
          monedaPago: 'ARS',
        },
      ],
    );
    expect(finales).toEqual({ USD: 0, ARS: 0 });
  });
  it('el crédito resta', () => {
    const { finales } = calcularSaldos(
      [
        mov('a', 'cargo', 100, 'USD', '2026-10-31'),
        mov('b', 'credito', 30, 'USD', '2026-11-01'),
      ],
      [],
    );
    expect(finales.USD).toBe(70);
  });
});

describe('lineasDelComprobante', () => {
  const lineas = [
    { descripcion: 'A', cantidad: '10 h', importe: 100 },
    { descripcion: 'B', cantidad: '20 h', importe: 200 },
  ];

  it('un pago parcial va en una sola línea', () => {
    expect(lineasDelComprobante(lineas, 50, false, 'Pago a cuenta')).toEqual([
      { descripcion: 'Pago a cuenta', importe: 50 },
    ]);
  });
  it('cancelar todo conserva el detalle y la suma da justo el total', () => {
    const r = lineasDelComprobante(lineas, 1000.01, true, 'x');
    expect(r.map((l) => l.descripcion)).toEqual(['A (10 h)', 'B (20 h)']);
    expect(r.reduce((t, l) => t + l.importe, 0)).toBeCloseTo(1000.01, 2);
  });
});

describe('netoDeTotal', () => {
  it('saca el IVA solo si corresponde', () => {
    expect(netoDeTotal(121, true)).toBe(100);
    expect(netoDeTotal(121, false)).toBe(121);
  });
});

describe('mesesCerrados', () => {
  it('no incluye el mes en curso y cruza el año', () => {
    expect(mesesCerrados('2025-11', '2026-02-15')).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
    ]);
  });
  it('arrancar en el mes actual no genera nada', () => {
    expect(mesesCerrados('2026-11', '2026-11-05')).toEqual([]);
  });
});

describe('facturas hechas por fuera', () => {
  const c = {
    id: 'f1',
    tipo: 'FACTURA_C',
    estado: 'EMITIDO',
    ambiente: 'PRODUCCION',
    puntoVenta: 1,
    numero: 12,
    moneda: 'ARS',
    importes: { total: '3057600.00' },
    notas: [],
  };
  it('varias líneas en la misma factura cuentan una sola vez', () => {
    expect(
      facturasDeItems([
        { estado: 'FACTURADO', comprobanteId: 'f1' },
        { estado: 'FACTURADO', comprobanteId: 'f1' },
        { estado: 'FACTURADO', comprobanteId: 'f2' },
      ]),
    ).toEqual(['f1', 'f2']);
  });
  it('un borrador o un ítem sin comprobante no cuentan', () => {
    expect(
      facturasDeItems([
        { estado: 'EN_BORRADOR', comprobanteId: 'f1' },
        { estado: 'VALIDO', comprobanteId: null },
        { estado: 'FACTURADO', comprobanteId: null },
      ]),
    ).toEqual([]);
  });
  it('una factura anulada ya no está vigente', () => {
    expect(facturaVigente(c)).toBe(true);
    expect(facturaVigente({ ...c, estado: 'ANULADO' })).toBe(false);
    expect(facturaVigente({ ...c, notas: [{ estado: 'EMITIDO' }] })).toBe(
      false,
    );
    // Una nota rechazada no anuló nada.
    expect(facturaVigente({ ...c, notas: [{ estado: 'RECHAZADO' }] })).toBe(
      true,
    );
  });
  it('una rechazada sigue cubriendo el cargo hasta que se anula', () => {
    expect(facturaSinAnular(c)).toBe(true);
    expect(facturaSinAnular({ ...c, estado: 'RECHAZADO' })).toBe(true);
    expect(facturaSinAnular({ ...c, estado: 'ANULADO' })).toBe(false);
    expect(facturaSinAnular({ ...c, notas: [{ estado: 'EMITIDO' }] })).toBe(
      false,
    );
  });
  it('guarda lo que hace falta para mostrarla', () => {
    expect(comprobantePrevioDe(c)).toEqual({
      comprobanteId: 'f1',
      tipo: 'FACTURA_C',
      numero: '00001-00000012',
      total: 3057600,
      moneda: 'ARS',
      ambiente: 'PRODUCCION',
      fecha: null,
    });
    expect(comprobantePrevioDe({ ...c, fechaEmision: '2026-12-01' }).fecha).toBe('2026-12-01');
  });
  it('una anulada guarda la nota de crédito emitida que la anuló', () => {
    const anulada = comprobanteAnuladoDe(
      {
        ...c,
        fechaEmision: '2026-12-01',
        notas: [
          { estado: 'RECHAZADO', id: 'n0', tipo: 'NOTA_CREDITO_C', numero: 3 },
          { estado: 'EMITIDO', id: 'n1', tipo: 'NOTA_CREDITO_C', numero: 4 },
        ],
      },
      { id: 'n1', fechaEmision: '2026-12-03', importes: { total: '3057600' } },
    );
    expect(anulada.comprobanteId).toBe('f1');
    expect(anulada.fecha).toBe('2026-12-01');
    expect(anulada.notaCredito).toEqual({
      comprobanteId: 'n1',
      tipo: 'NOTA_CREDITO_C',
      numero: '00001-00000004',
      fecha: '2026-12-03',
      total: 3057600,
    });
    expect(comprobanteAnuladoDe({ ...c, estado: 'ANULADO' }).notaCredito).toBe(
      null,
    );
  });
});

describe('adicionalesValidos', () => {
  it('sin adicionales da una lista vacía', () => {
    expect(adicionalesValidos(undefined)).toEqual([]);
  });
  it('limpia y redondea', () => {
    expect(
      adicionalesValidos([{ descripcion: ' Bono ', importe: '100.555' }]),
    ).toEqual([{ descripcion: 'Bono', importe: 100.56 }]);
  });
  it('rechaza lo mal cargado', () => {
    expect(adicionalesValidos([{ descripcion: '', importe: 10 }])).toBeNull();
    expect(
      adicionalesValidos([{ descripcion: 'Bono', importe: 0 }]),
    ).toBeNull();
    expect(adicionalesValidos('Bono')).toBeNull();
  });
});

describe('cuotas', () => {
  it('caen el mismo día de cada mes, y cruzan el año', () => {
    expect(fechaDeCuota('2026-10-05', 1)).toBe('2026-10-05');
    expect(fechaDeCuota('2026-10-05', 3)).toBe('2026-12-05');
    expect(fechaDeCuota('2026-12-05', 2)).toBe('2027-01-05');
  });
  it('un mes más corto usa su último día, sin correr las siguientes', () => {
    expect(fechaDeCuota('2026-01-31', 2)).toBe('2026-02-28');
    expect(fechaDeCuota('2026-01-31', 3)).toBe('2026-03-31');
  });
  const plan = { totalCuotas: 3, firstDate: '2026-10-05' };
  it('genera todas desde el principio, también las de meses que vienen', () => {
    expect(cuotasAGenerar(plan, [])).toEqual([
      { numero: 1, fecha: '2026-10-05' },
      { numero: 2, fecha: '2026-11-05' },
      { numero: 3, fecha: '2026-12-05' },
    ]);
  });
  it('completa las que faltan de un plan creado antes', () => {
    expect(cuotasAGenerar(plan, [1])).toEqual([
      { numero: 2, fecha: '2026-11-05' },
      { numero: 3, fecha: '2026-12-05' },
    ]);
  });
  it('no repite las que ya existen ni se pasa del total', () => {
    expect(cuotasAGenerar(plan, [1, 2, 3])).toEqual([]);
  });
  it('arma el concepto', () => {
    expect(conceptoDeCuota(3, 3, 'módulo de exámenes')).toBe(
      'Cuota 3/3 módulo de exámenes',
    );
  });
});

describe('resolverAjuste', () => {
  it('sin diferencia no hace nada', () => {
    expect(resolverAjuste(100, 100, [])).toBeNull();
  });
  it('crea un ajuste por la diferencia, con signo', () => {
    expect(resolverAjuste(120, 100, [])).toEqual({
      accion: 'crear',
      importe: 20,
    });
    expect(resolverAjuste(80, 100, [])).toEqual({
      accion: 'crear',
      importe: -20,
    });
  });
  it('corrige el ajuste libre en vez de apilar otro', () => {
    expect(
      resolverAjuste(130, 100, [{ id: 'x', importe: 20, imputado: false }]),
    ).toEqual({ accion: 'actualizar', id: 'x', importe: 30 });
  });
  it('borra el ajuste libre si la diferencia desaparece', () => {
    expect(
      resolverAjuste(100, 100, [{ id: 'x', importe: 20, imputado: false }]),
    ).toEqual({ accion: 'borrar', id: 'x' });
  });
  it('no toca un ajuste ya imputado', () => {
    expect(
      resolverAjuste(130, 100, [{ id: 'x', importe: 20, imputado: true }]),
    ).toEqual({ accion: 'crear', importe: 10 });
  });
});

describe('recibo editado', () => {
  const origen = [
    { descripcion: 'Proyecto A', cantidad: '10 h', importe: 100 },
    { descripcion: 'Proyecto B', cantidad: '5 h', importe: 50 },
  ];

  it('sin editar: el detalle del cargo con la cantidad aparte, y los adicionales al final', () => {
    expect(
      lineasDelRecibo(origen, 150, true, 'Pago a cuenta', [
        { descripcion: 'Bono', importe: 20 },
      ]),
    ).toEqual([
      { descripcion: 'Proyecto A', cantidad: '10 h', importe: 100 },
      { descripcion: 'Proyecto B', cantidad: '5 h', importe: 50 },
      { descripcion: 'Bono', cantidad: '', importe: 20 },
    ]);
  });

  it('un pago parcial va en una sola línea', () => {
    expect(lineasDelRecibo(origen, 60, false, 'Pago a cuenta - X')).toEqual([
      { descripcion: 'Pago a cuenta - X', cantidad: '', importe: 60 },
    ]);
  });

  it('valida lo que llega del formulario', () => {
    expect(reciboEditadoValido(undefined)).toBeNull();
    expect(reciboEditadoValido({ lineas: [] })).toHaveProperty('error');
    expect(
      reciboEditadoValido({ lineas: [{ descripcion: ' ', importe: 1 }] }),
    ).toHaveProperty('error');
    expect(
      reciboEditadoValido({ lineas: [{ descripcion: 'x', importe: -1 }] }),
    ).toHaveProperty('error');
    expect(
      reciboEditadoValido({
        nombre: ' Ana ',
        medioPago: 'Transferencia',
        lineas: [{ descripcion: ' Horas ', cantidad: ' 3 h ', importe: '10.005' }],
      }),
    ).toEqual({
      nombre: 'Ana',
      medioPago: 'Transferencia',
      lineas: [{ descripcion: 'Horas', cantidad: '3 h', importe: 10.01 }],
    });
  });

  it('solo se imprime si suma justo el total', () => {
    const editado = {
      lineas: [
        { descripcion: 'a', cantidad: '', importe: 99.99 },
        { descripcion: 'b', cantidad: '', importe: 50.01 },
      ],
    };
    expect(sumaDeLineas(editado.lineas)).toBe(150);
    expect(reciboEditadoQueSeImprime(editado, 150)).toBe(editado);
    expect(reciboEditadoQueSeImprime(editado, 151)).toBeNull();
    expect(reciboEditadoQueSeImprime(null, 150)).toBeNull();
  });
});
