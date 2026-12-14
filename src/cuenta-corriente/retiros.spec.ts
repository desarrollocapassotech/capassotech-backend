import { ExpensePeriodicity } from '../database/entities';
import { resumenDelMes, retiroSugerido } from './retiros';

describe('resumenDelMes', () => {
  it('suma en ARS cobros, pagos y gastos del mes, con los USD al TC del mes', () => {
    const r = resumenDelMes(
      '2027-01',
      {
        cobros: [
          { cuentaId: 'c1', mes: '2027-01', moneda: 'USD', importe: 1000 },
          { cuentaId: 'c2', mes: '2027-01', moneda: 'ARS', importe: 500_000 },
          { cuentaId: 'c2', mes: '2027-02', moneda: 'ARS', importe: 999 },
        ],
        pagos: [{ cuentaId: 'p1', mes: '2027-01', moneda: 'USD', importe: 200 }],
      },
      [
        { amount: '100000', currency: 'ARS', periodicity: ExpensePeriodicity.MENSUAL, expenseDate: '2026-06-01' },
        { amount: '10', currency: 'USD', periodicity: ExpensePeriodicity.UNICO, expenseDate: '2027-01-15' },
        { amount: '7', currency: 'USD', periodicity: ExpensePeriodicity.UNICO, expenseDate: '2027-02-15' },
      ] as never,
      1500,
    );
    expect(r).toEqual({ mes: '2027-01', ingresos: 2_000_000, egresos: 415_000, flujoNeto: 1_585_000 });
  });
});

describe('retiroSugerido', () => {
  it('es el porcentaje del flujo neto, nunca negativo, y sin porcentaje no hay', () => {
    expect(retiroSugerido(1_585_000, 40)).toBe(634_000);
    expect(retiroSugerido(-50_000, 40)).toBe(0);
    expect(retiroSugerido(1_000, null)).toBeNull();
  });
});
