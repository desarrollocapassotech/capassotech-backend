import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { ResendService } from '../common/resend.service';
import {
  CcDueReminderEntity,
  CcPendingDigestSendEntity,
  CcCashflowAlertEntity,
  CcWithdrawalReminderEntity,
  CollaboratorEntity,
  UserRole,
} from '../database/entities';
import { CuentaCorrienteService } from './cuenta-corriente.service';
import { vencidosSubject, vencimientosSubject } from './vencimientos-notification.template';
import { VencimientosService } from './vencimientos.service';

jest.mock('./cuenta-corriente.service', () => ({
  CuentaCorrienteService: class {},
  hoyArgentina: () => '2026-11-10',
}));

const persona = (overrides: Partial<CollaboratorEntity>): CollaboratorEntity =>
  ({ id: 'x', name: 'X', active: true, roles: [UserRole.COLABORADOR], workEmail: null, personalEmail: null, ...overrides }) as CollaboratorEntity;

const admin = persona({ id: 'admin', roles: [UserRole.ADMIN], workEmail: 'admin@capasso.tech' });
const contable = persona({ id: 'cont', roles: [UserRole.CONTABLE], personalEmail: 'contador@mail.com' });
const dev = persona({ id: 'dev', workEmail: 'dev@capasso.tech' });

const cobro = { id: 'm1', side: 'cliente' as const, cuentaId: 'c1', cuenta: 'Puerto Rico', concepto: 'Servicios Octubre 2026', importe: 1600, pendiente: 1600, moneda: 'USD' as const, vencimiento: '2026-11-10' };
const pago = { ...cobro, id: 'm2', side: 'colaborador' as const, cuenta: 'Ana', concepto: 'Horas Octubre 2026', moneda: 'ARS' as const };

function setup(cargos = [cobro, pago], env: Record<string, string> = { CC_DUE_REMINDERS_ENABLED: 'true' }) {
  const reservados = new Set<string>();
  const avisos = {
    insert: jest.fn(async (k: { movementId: string; dueDate: string }) => {
      const id = `${k.movementId}|${k.dueDate}`;
      if (reservados.has(id)) throw Object.assign(new Error('duplicate'), { code: '23505' });
      reservados.add(id);
    }),
    delete: jest.fn(async (k: { movementId: string; dueDate: string }) => {
      reservados.delete(`${k.movementId}|${k.dueDate}`);
    }),
  };
  const enviados = new Set<string>();
  const resumenes = {
    insert: jest.fn(async (k: { sendDate: string }) => {
      if (enviados.has(k.sendDate)) throw Object.assign(new Error('duplicate'), { code: '23505' });
      enviados.add(k.sendDate);
    }),
    delete: jest.fn(async (k: { sendDate: string }) => {
      enviados.delete(k.sendDate);
    }),
  };
  const mesesAvisados = new Set<string>();
  const avisosRetiro = {
    insert: jest.fn(async (k: { month: string }) => {
      if (mesesAvisados.has(k.month)) throw Object.assign(new Error('duplicate'), { code: '23505' });
      mesesAvisados.add(k.month);
    }),
    delete: jest.fn(async (k: { month: string }) => {
      mesesAvisados.delete(k.month);
    }),
  };
  const diasFlujo = new Set<string>();
  const avisosFlujo = {
    insert: jest.fn(async (k: { sendDate: string }) => {
      if (diasFlujo.has(k.sendDate)) throw Object.assign(new Error('duplicate'), { code: '23505' });
      diasFlujo.add(k.sendDate);
    }),
    delete: jest.fn(async (k: { sendDate: string }) => {
      diasFlujo.delete(k.sendDate);
    }),
  };
  const colaboradores = { find: jest.fn().mockResolvedValue([admin, contable, dev]) };
  const cc = {
    flujoDeLosProximosMeses: jest.fn().mockResolvedValue([
      { mes: '2027-01', ingresos: 9_000_000, egresos: 6_000_000, flujoNeto: 3_000_000 },
      { mes: '2027-02', ingresos: 4_000_000, egresos: 6_500_000, flujoNeto: -2_500_000 },
      { mes: '2027-03', ingresos: 8_000_000, egresos: 6_000_000, flujoNeto: 2_000_000 },
    ]),
    cargosQueVencen: jest.fn().mockResolvedValue(cargos),
    cargosPendientes: jest.fn().mockResolvedValue(cargos),
    resumenParaRetiro: jest.fn(async (mes: string) => ({
      mes,
      ingresos: 10_000_000,
      egresos: 6_000_000,
      flujoNeto: 4_000_000,
      tc: 1500,
      porcentaje: 50,
      sugerido: 2_000_000,
      cargado: null as number | null,
    })),
  };
  const resend = { send: jest.fn().mockResolvedValue(true) };
  const service = new VencimientosService(
    avisos as unknown as Repository<CcDueReminderEntity>,
    resumenes as unknown as Repository<CcPendingDigestSendEntity>,
    avisosRetiro as unknown as Repository<CcWithdrawalReminderEntity>,
    avisosFlujo as unknown as Repository<CcCashflowAlertEntity>,
    colaboradores as unknown as Repository<CollaboratorEntity>,
    cc as unknown as CuentaCorrienteService,
    resend as unknown as ResendService,
    { get: (k: string) => env[k] } as unknown as ConfigService,
  );
  return { service, resend, cc, reservados, enviados, mesesAvisados, diasFlujo };
}

describe('VencimientosService: flujo de caja negativo', () => {
  it('avisa a admin y contables si algún mes de los próximos da negativo', async () => {
    const { service, resend, cc } = setup();
    expect(await service.avisarFlujoNegativo('2026-12-15')).toEqual({ sent: 1 });
    expect(cc.flujoDeLosProximosMeses).toHaveBeenCalledWith(3);
    expect(resend.send).toHaveBeenCalledTimes(2);
    const { subject, html } = resend.send.mock.calls[0][0];
    expect(subject).toBe('Flujo de caja negativo en febrero 2027');
    expect(html).toContain('enero 2027');
  });

  it('no avisa si todos los meses dan positivo', async () => {
    const { service, resend, cc } = setup();
    cc.flujoDeLosProximosMeses.mockResolvedValue([
      { mes: '2027-01', ingresos: 9, egresos: 6, flujoNeto: 3 },
    ]);
    expect(await service.avisarFlujoNegativo('2026-12-15')).toEqual({ sent: 0 });
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('no repite el aviso el mismo día', async () => {
    const { service, resend } = setup();
    await service.avisarFlujoNegativo('2026-12-15');
    expect(await service.avisarFlujoNegativo('2026-12-15')).toEqual({ sent: 0 });
    expect(resend.send).toHaveBeenCalledTimes(2);
  });
});

describe('VencimientosService', () => {
  it('manda un email por persona (admin y contables) con los cobros y pagos del día', async () => {
    const { service, resend, cc } = setup();
    expect(await service.avisarVencimientos('2026-11-10')).toEqual({ sent: 2 });
    expect(cc.cargosQueVencen).toHaveBeenCalledWith('2026-11-10');
    expect(resend.send).toHaveBeenCalledTimes(2);
    const { to, subject, html } = resend.send.mock.calls[0][0];
    expect(to).toEqual(['admin@capasso.tech']);
    expect(resend.send.mock.calls[1][0].to).toEqual(['contador@mail.com']);
    expect(subject).toBe('Hoy vencen 1 cobro y 1 pago de la cuenta corriente');
    expect(html).toContain('Puerto Rico');
    expect(html).toContain('US$ 1.600,00');
    expect(html).toContain('href="https://tracker.capasso.tech/admin/cuenta-corriente"');
    expect(html).toContain('href="https://tracker.capasso.tech/admin/cuenta-corriente?cuenta=c1"');
    expect(html).toContain('href="https://tracker.capasso.tech/admin/cuenta-corriente?lado=colaborador&amp;cuenta=c1"');
  });

  it('usa FRONTEND_PUBLIC_URL para los links', async () => {
    const { service, resend } = setup([pago], { CC_DUE_REMINDERS_ENABLED: 'true', FRONTEND_PUBLIC_URL: 'https://qa.test/' });
    await service.avisarVencimientos('2026-11-10');
    expect(resend.send.mock.calls[0][0].html).toContain('href="https://qa.test/admin/cuenta-corriente?lado=colaborador"');
  });

  it('no repite el aviso si el cron corre dos veces el mismo día', async () => {
    const { service, resend } = setup();
    await service.avisarVencimientos('2026-11-10');
    expect(await service.avisarVencimientos('2026-11-10')).toEqual({ sent: 0 });
    expect(resend.send).toHaveBeenCalledTimes(2);
  });

  it('si el email no sale, libera las reservas para poder reintentar', async () => {
    const { service, resend, reservados } = setup();
    resend.send.mockResolvedValue(false);
    expect(await service.avisarVencimientos('2026-11-10')).toEqual({ sent: 0 });
    expect(reservados.size).toBe(0);
  });

  it('sin nada que venza no manda nada', async () => {
    const { service, resend } = setup([]);
    expect(await service.avisarVencimientos('2026-11-10')).toEqual({ sent: 0 });
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('fuera de producción no revisa nada', async () => {
    const { service, resend, cc } = setup(undefined, { RENDER_GIT_BRANCH: 'qa' });
    expect(await service.avisarVencimientos('2026-11-10')).toEqual({ sent: 0 });
    expect(cc.cargosQueVencen).not.toHaveBeenCalled();
    expect(resend.send).not.toHaveBeenCalled();
  });
});

describe('VencimientosService.avisarPendientesSemanal', () => {
  const vencido = { ...cobro, vencimiento: '2026-11-01', vencido: true };
  const porVencer = { ...pago, vencimiento: '2026-11-12', vencido: false };
  const sinVencimiento = { ...cobro, id: 'm5', cuenta: 'Vialto', vencimiento: null, vencido: false };

  it('manda un email por persona solo con lo vencido de clientes y colaboradores', async () => {
    const pagoVencido = { ...pago, vencimiento: '2026-11-05', vencido: true };
    const { service, resend, cc } = setup([vencido, sinVencimiento, pagoVencido, porVencer] as never);
    expect(await service.avisarPendientesSemanal('2026-11-09')).toEqual({ sent: 2 });
    expect(cc.cargosPendientes).toHaveBeenCalledWith('2026-11-09');
    const { to, subject, html } = resend.send.mock.calls[0][0];
    expect(to).toEqual(['admin@capasso.tech']);
    expect(resend.send.mock.calls[1][0].to).toEqual(['contador@mail.com']);
    expect(subject).toBe('Saldos vencidos: 1 cobro y 1 pago');
    expect(html).toContain('Cobros a clientes');
    expect(html).toContain('Pagos a colaboradores');
    expect(html).toContain('Saldos vencidos');
    expect(html).toContain('>01/11</td>');
    expect(html).toContain('>05/11</td>');
    expect(html).not.toContain('>12/11</td>');
    expect(html).not.toContain('Vialto');
  });

  it('con saldos pendientes pero ninguno vencido no manda nada', async () => {
    const { service, resend, enviados } = setup([porVencer, sinVencimiento] as never);
    expect(await service.avisarPendientesSemanal('2026-11-09')).toEqual({ sent: 0 });
    expect(resend.send).not.toHaveBeenCalled();
    expect(enviados.size).toBe(0);
  });

  it('sin saldos pendientes no manda nada', async () => {
    const { service, resend } = setup([]);
    expect(await service.avisarPendientesSemanal('2026-11-09')).toEqual({ sent: 0 });
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('no lo repite si el cron corre dos veces el mismo día', async () => {
    const { service, resend } = setup([vencido] as never);
    await service.avisarPendientesSemanal('2026-11-09');
    expect(await service.avisarPendientesSemanal('2026-11-09')).toEqual({ sent: 0 });
    expect(resend.send).toHaveBeenCalledTimes(2);
  });

  it('si el email no sale, libera la reserva para poder reintentar', async () => {
    const { service, resend, enviados } = setup([vencido] as never);
    resend.send.mockResolvedValue(false);
    expect(await service.avisarPendientesSemanal('2026-11-09')).toEqual({ sent: 0 });
    expect(enviados.size).toBe(0);
  });

  it('fuera de producción no revisa nada', async () => {
    const { service, resend, cc } = setup([vencido] as never, { RENDER_GIT_BRANCH: 'qa' });
    expect(await service.avisarPendientesSemanal('2026-11-09')).toEqual({ sent: 0 });
    expect(cc.cargosPendientes).not.toHaveBeenCalled();
    expect(resend.send).not.toHaveBeenCalled();
  });
});

describe('vencidosSubject', () => {
  it('nombra solo lo que hay', () => {
    expect(vencidosSubject([{ ...pago, vencido: true }])).toBe('Saldos vencidos: 1 pago');
    expect(
      vencidosSubject([
        { ...cobro, vencido: true },
        { ...cobro, id: 'm6', vencido: true },
        { ...cobro, id: 'm7', vencido: true },
      ]),
    ).toBe('Saldos vencidos: 3 cobros');
  });
});

describe('vencimientosSubject', () => {
  it('nombra solo lo que hay', () => {
    expect(vencimientosSubject([cobro, { ...cobro, id: 'm3' }])).toBe('Hoy vencen 2 cobros de la cuenta corriente');
    expect(vencimientosSubject([pago])).toBe('Hoy vence 1 pago de la cuenta corriente');
  });

  describe('recordatorio del retiro', () => {
    it('el día 1 pide cargar el retiro del mes que cerró, con el sugerido, una sola vez', async () => {
      const { service, resend, cc } = setup();
      expect(await service.avisarRetiroDelMes('2027-02-01')).toEqual({ sent: 1 });
      expect(cc.resumenParaRetiro).toHaveBeenCalledWith('2027-01');
      const { to, subject, html } = resend.send.mock.calls[0][0];
      expect(to).toEqual(['admin@capasso.tech']);
    expect(resend.send.mock.calls[1][0].to).toEqual(['contador@mail.com']);
      expect(subject).toBe('Cargá tu sueldo de enero 2027');
      expect(html).toContain('50% del flujo neto');
      expect(html).toContain('/admin/retiro?mes=2027-01');
      expect(await service.avisarRetiroDelMes('2027-02-01')).toEqual({ sent: 0 });
      expect(resend.send).toHaveBeenCalledTimes(2);
    });

    it('no avisa si el retiro ya se cargó ni antes del arranque', async () => {
      const { service, resend, cc } = setup();
      cc.resumenParaRetiro.mockResolvedValueOnce({ ...(await cc.resumenParaRetiro('2027-01')), cargado: 1 });
      expect(await service.avisarRetiroDelMes('2027-02-01')).toEqual({ sent: 0 });
      expect(await service.avisarRetiroDelMes('2026-12-01')).toEqual({ sent: 0 });
      expect(resend.send).not.toHaveBeenCalled();
    });

    it('si el email no sale, libera el mes para reintentar', async () => {
      const { service, resend, mesesAvisados } = setup();
      resend.send.mockResolvedValue(false);
      expect(await service.avisarRetiroDelMes('2027-03-01')).toEqual({ sent: 0 });
      expect(mesesAvisados.has('2027-02')).toBe(false);
    });
  });
});
