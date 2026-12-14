import type { CcMovementEntity } from '../database/entities/cuenta-corriente.entity';
import { proyeccionDeCaja, sumarMeses } from './proyeccion-de-caja';

const cargo = (m: Partial<CcMovementEntity>) =>
  ({
    side: 'cliente',
    tipo: 'cargo',
    origen: 'manual',
    clientId: 'c1',
    collaboratorId: null,
    parentId: null,
    month: null,
    dueDate: null,
    currency: 'ARS',
    ...m,
  }) as CcMovementEntity;

const PERIODO = { mesActual: '2026-12', hasta: '2027-03' };

describe('sumarMeses', () => {
  it('cruza de año para los dos lados', () => {
    expect(sumarMeses('2026-12', 1)).toBe('2027-01');
    expect(sumarMeses('2027-01', -1)).toBe('2026-12');
    expect(sumarMeses('2026-05', 0)).toBe('2026-05');
  });
});

describe('proyeccionDeCaja', () => {
  it('pone lo pendiente en su vencimiento y lo vencido en el primer mes proyectado', () => {
    const r = proyeccionDeCaja(
      PERIODO,
      [
        cargo({ id: 'a', date: '2026-10-01', dueDate: '2026-10-10', amount: '100' }),
        cargo({ id: 'b', date: '2027-02-01', dueDate: '2027-02-15', amount: '50' }),
        cargo({ id: 'c', date: '2027-06-01', amount: '70' }),
        cargo({ id: 'd', date: '2026-11-01', amount: '40' }),
        cargo({ id: 'e', tipo: 'credito', parentId: 'd', date: '2026-11-02', amount: '10' }),
      ],
      [{ cargoId: 'a', amount: '30' }],
    );
    expect(r.cobros).toEqual([
      { cuentaId: 'c1', mes: '2027-01', moneda: 'ARS', importe: 100 },
      { cuentaId: 'c1', mes: '2027-02', moneda: 'ARS', importe: 50 },
    ]);
  });

  it('estima los cargos del mes que faltan con el promedio de los últimos 3', () => {
    const r = proyeccionDeCaja(
      { mesActual: '2026-12', hasta: '2027-02' },
      [
        cargo({ id: '1', origen: 'mes', month: '2026-09', date: '2026-10-01', amount: '100' }),
        cargo({ id: '2', origen: 'mes', month: '2026-10', date: '2026-11-01', amount: '200' }),
        cargo({ id: '3', origen: 'mes', month: '2026-11', date: '2026-12-01', amount: '300' }),
        cargo({ id: '4', origen: 'mes', month: '2026-08', date: '2026-09-01', amount: '9999' }),
        cargo({
          id: '5',
          side: 'colaborador',
          clientId: null,
          collaboratorId: 'p1',
          origen: 'mes',
          month: '2026-11',
          date: '2026-12-01',
          amount: '80',
        }),
      ],
      [
        { cargoId: '1', amount: '100' },
        { cargoId: '2', amount: '200' },
        { cargoId: '3', amount: '300' },
        { cargoId: '4', amount: '9999' },
        { cargoId: '5', amount: '80' },
      ],
    );
    expect(r.cobros).toEqual([
      { cuentaId: 'c1', mes: '2027-01', moneda: 'ARS', importe: 200 },
      { cuentaId: 'c1', mes: '2027-02', moneda: 'ARS', importe: 200 },
    ]);
    expect(r.pagos).toEqual([
      { cuentaId: 'p1', mes: '2027-01', moneda: 'ARS', importe: 80 },
      { cuentaId: 'p1', mes: '2027-02', moneda: 'ARS', importe: 80 },
    ]);
  });

  it('no proyecta cuentas que dejaron de facturar ni la moneda vieja si la condición cambió', () => {
    const r = proyeccionDeCaja(
      { mesActual: '2026-12', hasta: '2027-01' },
      [
        // Cambió de ARS a USD en noviembre.
        cargo({ id: '1', origen: 'mes', month: '2026-10', date: '2026-11-01', amount: '3000000' }),
        cargo({ id: '2', origen: 'mes', month: '2026-11', date: '2026-12-01', amount: '1890', currency: 'USD' }),
        // Facturó en octubre y no en noviembre.
        cargo({ id: '3', clientId: 'c2', origen: 'mes', month: '2026-10', date: '2026-11-01', amount: '500' }),
      ],
      [
        { cargoId: '1', amount: '3000000' },
        { cargoId: '2', amount: '1890' },
        { cargoId: '3', amount: '500' },
      ],
    );
    expect(r.cobros).toEqual([{ cuentaId: 'c1', mes: '2027-01', moneda: 'USD', importe: 1890 }]);
  });

  it('no proyecta nada si `hasta` no pasa del mes actual', () => {
    const r = proyeccionDeCaja({ mesActual: '2026-12', hasta: '2026-12' }, [cargo({ id: 'a', date: '2026-10-01', amount: '1' })], []);
    expect(r).toEqual({ cobros: [], pagos: [] });
  });
});
