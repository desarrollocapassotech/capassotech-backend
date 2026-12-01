import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { ResendService } from '../common/resend.service';
import { CcDueReminderEntity, CcPendingDigestSendEntity, CollaboratorEntity, UserRole } from '../database/entities';
import { CuentaCorrienteService } from './cuenta-corriente.service';
import { pendientesSubject, vencimientosSubject } from './vencimientos-notification.template';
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
  const colaboradores = { find: jest.fn().mockResolvedValue([admin, contable, dev]) };
  const cc = {
    cargosQueVencen: jest.fn().mockResolvedValue(cargos),
    cargosPendientes: jest.fn().mockResolvedValue(cargos),
  };
  const resend = { send: jest.fn().mockResolvedValue(true) };
  const service = new VencimientosService(
    avisos as unknown as Repository<CcDueReminderEntity>,
    resumenes as unknown as Repository<CcPendingDigestSendEntity>,
    colaboradores as unknown as Repository<CollaboratorEntity>,
    cc as unknown as CuentaCorrienteService,
    resend as unknown as ResendService,
    { get: (k: string) => env[k] } as unknown as ConfigService,
  );
  return { service, resend, cc, reservados, enviados };
}

describe('VencimientosService', () => {
  it('manda un solo email con los cobros y pagos del día a admin y contables', async () => {
    const { service, resend, cc } = setup();
    expect(await service.avisarVencimientos('2026-11-10')).toEqual({ sent: 2 });
    expect(cc.cargosQueVencen).toHaveBeenCalledWith('2026-11-10');
    expect(resend.send).toHaveBeenCalledTimes(1);
    const { to, subject, html } = resend.send.mock.calls[0][0];
    expect(to).toEqual(['admin@capasso.tech', 'contador@mail.com']);
    expect(subject).toBe('Hoy vencen 1 cobro y 1 pago de la cuenta corriente');
    expect(html).toContain('Puerto Rico');
    expect(html).toContain('US$ 1.600,00');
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
    expect(resend.send).toHaveBeenCalledTimes(1);
  });

  it('si el email no sale, libera las reservas para poder reintentar', async () => {
    const { service, resend, reservados } = setup();
    resend.send.mockResolvedValueOnce(false);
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

  it('manda un solo email con lo pendiente de clientes y colaboradores, vencido o no', async () => {
    const { service, resend, cc } = setup([vencido, sinVencimiento, porVencer] as never);
    expect(await service.avisarPendientesSemanal('2026-11-09')).toEqual({ sent: 3 });
    expect(cc.cargosPendientes).toHaveBeenCalledWith('2026-11-09');
    const { to, subject, html } = resend.send.mock.calls[0][0];
    expect(to).toEqual(['admin@capasso.tech', 'contador@mail.com']);
    expect(subject).toBe('Resumen semanal: 2 cobros y 1 pago pendientes (1 vencido) en la cuenta corriente');
    expect(html).toContain('Cobros a clientes');
    expect(html).toContain('Pagos a colaboradores');
    expect(html).toContain('01/11/2026');
    expect(html).toContain('Vencido hace 8 días');
    expect(html).toContain('Vence en 3 días');
    expect(html).toContain('Sin vencimiento');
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
    expect(resend.send).toHaveBeenCalledTimes(1);
  });

  it('si el email no sale, libera la reserva para poder reintentar', async () => {
    const { service, resend, enviados } = setup([vencido] as never);
    resend.send.mockResolvedValueOnce(false);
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

describe('pendientesSubject', () => {
  it('nombra solo lo que hay y aclara los vencidos', () => {
    expect(pendientesSubject([{ ...pago, vencimiento: null, vencido: false }])).toBe(
      'Resumen semanal: 1 pago pendiente en la cuenta corriente',
    );
    expect(
      pendientesSubject([
        { ...cobro, vencido: true },
        { ...cobro, id: 'm6', vencido: true },
      ]),
    ).toBe('Resumen semanal: 2 cobros pendientes (2 vencidos) en la cuenta corriente');
  });
});

describe('vencimientosSubject', () => {
  it('nombra solo lo que hay', () => {
    expect(vencimientosSubject([cobro, { ...cobro, id: 'm3' }])).toBe('Hoy vencen 2 cobros de la cuenta corriente');
    expect(vencimientosSubject([pago])).toBe('Hoy vence 1 pago de la cuenta corriente');
  });
});
