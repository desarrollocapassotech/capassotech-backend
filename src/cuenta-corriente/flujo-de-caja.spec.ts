import type { CcMovementEntity } from '../database/entities/cuenta-corriente.entity';
import { flujoDeCaja } from './flujo-de-caja';

const pago = (m: Partial<CcMovementEntity>) =>
  ({
    side: 'cliente',
    tipo: 'pago',
    origen: 'manual',
    clientId: null,
    collaboratorId: null,
    currency: 'ARS',
    ...m,
  }) as CcMovementEntity;

describe('flujoDeCaja', () => {
  it('suma los cobros de clientes y los pagos a colaboradores por mes y moneda', () => {
    const r = flujoDeCaja(2026, [
      pago({ clientId: 'c1', date: '2026-03-02', amount: '100.10' }),
      pago({ clientId: 'c1', date: '2026-03-20', amount: '50' }),
      pago({ clientId: 'c1', date: '2026-03-21', amount: '10', currency: 'USD' }),
      pago({ clientId: 'c2', date: '2026-04-01', amount: '7' }),
      pago({ side: 'colaborador', collaboratorId: 'p1', date: '2026-03-05', amount: '30' }),
    ]);
    expect(r.cobros).toEqual([
      { cuentaId: 'c1', mes: '2026-03', moneda: 'ARS', importe: 150.1 },
      { cuentaId: 'c1', mes: '2026-03', moneda: 'USD', importe: 10 },
      { cuentaId: 'c2', mes: '2026-04', moneda: 'ARS', importe: 7 },
    ]);
    expect(r.pagos).toEqual([{ cuentaId: 'p1', mes: '2026-03', moneda: 'ARS', importe: 30 }]);
  });

  it('deja afuera el saldo inicial, los cargos, los créditos y otros años', () => {
    const r = flujoDeCaja(2026, [
      pago({ clientId: 'c1', date: '2026-01-01', amount: '100', origen: 'saldo_inicial' }),
      pago({ clientId: 'c1', date: '2026-01-02', amount: '100', tipo: 'cargo' }),
      pago({ clientId: 'c1', date: '2026-01-03', amount: '100', tipo: 'credito' }),
      pago({ clientId: 'c1', date: '2025-12-31', amount: '100' }),
    ]);
    expect(r.cobros).toEqual([]);
    expect(r.pagos).toEqual([]);
  });
});
