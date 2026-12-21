import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { enviarAUnoPorUno, mailsPorColaborador } from '../common/collaborator-emails';
import { ResendService } from '../common/resend.service';
import {
  CcCashflowAlertEntity,
  CcDueReminderEntity,
  CcPendingDigestSendEntity,
  CcWithdrawalReminderEntity,
  CollaboratorEntity,
  UserRole,
} from '../database/entities';
import { CuentaCorrienteService, hoyArgentina } from './cuenta-corriente.service';
import { sumarMeses } from './proyeccion-de-caja';
import { ARRANQUE_SALDO } from './retiros';
import {
  buildFlujoNegativoHtml,
  buildRetiroHtml,
  buildVencidosHtml,
  buildVencimientosHtml,
  flujoNegativoSubject,
  retiroSubject,
  vencidosSubject,
  vencimientosSubject,
} from './vencimientos-notification.template';

// Aviso interno de vencimientos de la cuenta corriente: el día en que vence un cargo (cobro a un
// cliente o pago a un colaborador) y sigue con algo pendiente, un solo email con todos los del día
// a los admin y contables activos. No le llega nada al cliente ni al colaborador.
//
// Corre una vez por día a las 9 de Argentina. La tabla cc_due_reminders garantiza un solo aviso
// por (cargo, vencimiento) aunque el cron se dispare dos veces (por ejemplo, durante un deploy).
//
// Además, los lunes a las 9 sale un resumen semanal con los cargos vencidos que siguen con saldo
// pendiente (de los dos lados), si hay alguno; lo que vence más adelante no va. cc_pending_digest_sends evita mandarlo dos veces el mismo día.
//
// Solo manda desde producción: QA tiene su propia base (copia de producción) y el backend local
// apunta a la de producción, así que sin esto los mismos avisos saldrían repetidos. Se decide con
// CC_DUE_REMINDERS_ENABLED ('true'/'false') o, si no está, con la rama que despliega Render
// (RENDER_GIT_BRANCH === 'main'). Vale para los tres avisos.
//
// El día 1 de cada mes a las 9 sale el recordatorio para cargar el retiro del dueño (su sueldo) del
// mes que cerró, con el sugerido según el porcentaje fijado, si todavía no se cargó y el mes es de
// ARRANQUE_SALDO en adelante. cc_withdrawal_reminders evita mandarlo dos veces por mes.
//
// Los días 1 y 15 a las 9 (cada dos semanas, más o menos) se revisa el flujo neto proyectado de los
// próximos MESES_FLUJO meses: si alguno da negativo, sale un email a admin y contables con los meses
// revisados. cc_cashflow_alerts evita mandarlo dos veces el mismo día.
/** Cuántos meses para adelante revisa el aviso de flujo negativo. */
export const MESES_FLUJO = 3;

@Injectable()
export class VencimientosService {
  private readonly logger = new Logger(VencimientosService.name);
  private running = false;
  private runningSemanal = false;
  private runningRetiro = false;
  private runningFlujo = false;

  constructor(
    @InjectRepository(CcDueReminderEntity)
    private readonly avisos: Repository<CcDueReminderEntity>,
    @InjectRepository(CcPendingDigestSendEntity)
    private readonly resumenes: Repository<CcPendingDigestSendEntity>,
    @InjectRepository(CcWithdrawalReminderEntity)
    private readonly avisosRetiro: Repository<CcWithdrawalReminderEntity>,
    @InjectRepository(CcCashflowAlertEntity)
    private readonly avisosFlujo: Repository<CcCashflowAlertEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    private readonly cc: CuentaCorrienteService,
    private readonly resend: ResendService,
    private readonly configService: ConfigService,
  ) {}

  isEnabled(): boolean {
    const flag = this.configService.get<string>('CC_DUE_REMINDERS_ENABLED');
    if (flag !== undefined && flag !== '') return flag.toLowerCase() === 'true';
    return this.configService.get<string>('RENDER_GIT_BRANCH') === 'main';
  }

  @Cron('0 9 * * *', { name: 'cc-due-reminders', timeZone: 'America/Argentina/Buenos_Aires' })
  async avisarVencimientos(fecha: string = hoyArgentina()): Promise<{ sent: number }> {
    if (!this.isEnabled() || this.running) return { sent: 0 };
    this.running = true;
    try {
      const cargos = await this.cc.cargosQueVencen(fecha);
      if (!cargos.length) return { sent: 0 };

      const destinatarios = await this.destinatarios();
      if (!destinatarios.length) {
        this.logger.warn('Vencimientos de la cuenta corriente: no hay admin ni contable con email configurado; se omite el aviso.');
        return { sent: 0 };
      }

      // Se reserva cada aviso ANTES de mandarlo (la PK actúa de lock): lo que ya reservó otra
      // instancia no se repite. Si el email no sale, se liberan las reservas.
      const reservados: typeof cargos = [];
      for (const cargo of cargos) {
        try {
          await this.avisos.insert({ movementId: cargo.id, dueDate: fecha });
          reservados.push(cargo);
        } catch (error) {
          if (!this.isUniqueViolation(error)) throw error;
        }
      }
      if (!reservados.length) return { sent: 0 };

      let sent = false;
      try {
        sent = await enviarAUnoPorUno(this.resend, destinatarios, {
          subject: vencimientosSubject(reservados),
          html: buildVencimientosHtml(fecha, reservados, this.urlFrontend()),
        });
      } catch (error) {
        this.logger.error(`No se pudo mandar el aviso de vencimientos: ${(error as Error).message}`);
      }
      if (!sent) {
        for (const cargo of reservados) {
          await this.avisos.delete({ movementId: cargo.id, dueDate: fecha });
        }
        return { sent: 0 };
      }
      return { sent: reservados.length };
    } catch (error) {
      this.logger.error(`No se pudieron revisar los vencimientos de la cuenta corriente: ${(error as Error).message}`);
      return { sent: 0 };
    } finally {
      this.running = false;
    }
  }

  /** Resumen de los lunes: solo los cargos vencidos con saldo pendiente. Sin vencidos, no manda. */
  @Cron('0 9 * * 1', { name: 'cc-pending-digest', timeZone: 'America/Argentina/Buenos_Aires' })
  async avisarPendientesSemanal(fecha: string = hoyArgentina()): Promise<{ sent: number }> {
    if (!this.isEnabled() || this.runningSemanal) return { sent: 0 };
    this.runningSemanal = true;
    let reservado = false;
    try {
      const cargos = (await this.cc.cargosPendientes(fecha)).filter((c) => c.vencido);
      if (!cargos.length) return { sent: 0 };

      const destinatarios = await this.destinatarios();
      if (!destinatarios.length) {
        this.logger.warn('Pendientes de la cuenta corriente: no hay admin ni contable con email configurado; se omite el resumen.');
        return { sent: 0 };
      }

      // Se reserva el envío del día ANTES de mandarlo (la PK actúa de lock). Si no sale, se libera.
      try {
        await this.resumenes.insert({ sendDate: fecha });
        reservado = true;
      } catch (error) {
        if (this.isUniqueViolation(error)) return { sent: 0 };
        throw error;
      }

      let sent = false;
      try {
        sent = await enviarAUnoPorUno(this.resend, destinatarios, {
          subject: vencidosSubject(cargos),
          html: buildVencidosHtml(fecha, cargos, this.urlFrontend()),
        });
      } catch (error) {
        this.logger.error(`No se pudo mandar el resumen de pendientes: ${(error as Error).message}`);
      }
      if (!sent) {
        await this.resumenes.delete({ sendDate: fecha });
        reservado = false;
        return { sent: 0 };
      }
      return { sent: cargos.length };
    } catch (error) {
      if (reservado) await this.resumenes.delete({ sendDate: fecha }).catch(() => undefined);
      this.logger.error(`No se pudieron revisar los pendientes de la cuenta corriente: ${(error as Error).message}`);
      return { sent: 0 };
    } finally {
      this.runningSemanal = false;
    }
  }

  /** Día 1: recordatorio para cargar el retiro del dueño del mes que cerró. */
  @Cron('0 9 1 * *', { name: 'cc-withdrawal-reminder', timeZone: 'America/Argentina/Buenos_Aires' })
  async avisarRetiroDelMes(fecha: string = hoyArgentina()): Promise<{ sent: number }> {
    if (!this.isEnabled() || this.runningRetiro) return { sent: 0 };
    const mes = sumarMeses(fecha.slice(0, 7), -1);
    if (mes < ARRANQUE_SALDO) return { sent: 0 };
    this.runningRetiro = true;
    let reservado = false;
    try {
      const resumen = await this.cc.resumenParaRetiro(mes);
      if (resumen.cargado != null) return { sent: 0 };

      const destinatarios = await this.destinatarios();
      if (!destinatarios.length) {
        this.logger.warn('Retiro del mes: no hay admin ni contable con email configurado; se omite el aviso.');
        return { sent: 0 };
      }

      try {
        await this.avisosRetiro.insert({ month: mes });
        reservado = true;
      } catch (error) {
        if (this.isUniqueViolation(error)) return { sent: 0 };
        throw error;
      }

      let sent = false;
      try {
        sent = await enviarAUnoPorUno(this.resend, destinatarios, {
          subject: retiroSubject(resumen),
          html: buildRetiroHtml(resumen, this.urlFrontend()),
        });
      } catch (error) {
        this.logger.error(`No se pudo mandar el aviso del retiro: ${(error as Error).message}`);
      }
      if (!sent) {
        await this.avisosRetiro.delete({ month: mes });
        reservado = false;
        return { sent: 0 };
      }
      return { sent: 1 };
    } catch (error) {
      if (reservado) await this.avisosRetiro.delete({ month: mes }).catch(() => undefined);
      this.logger.error(`No se pudo revisar el retiro del mes: ${(error as Error).message}`);
      return { sent: 0 };
    } finally {
      this.runningRetiro = false;
    }
  }

  /** Días 1 y 15: avisa si el flujo neto proyectado de algún mes de los próximos da negativo. */
  @Cron('0 9 1,15 * *', { name: 'cc-cashflow-alert', timeZone: 'America/Argentina/Buenos_Aires' })
  async avisarFlujoNegativo(fecha: string = hoyArgentina()): Promise<{ sent: number }> {
    if (!this.isEnabled() || this.runningFlujo) return { sent: 0 };
    this.runningFlujo = true;
    let reservado = false;
    try {
      const meses = await this.cc.flujoDeLosProximosMeses(MESES_FLUJO);
      if (!meses.some((m) => m.flujoNeto < 0)) return { sent: 0 };

      const destinatarios = await this.destinatarios();
      if (!destinatarios.length) {
        this.logger.warn('Flujo negativo: no hay admin ni contable con email configurado; se omite el aviso.');
        return { sent: 0 };
      }

      try {
        await this.avisosFlujo.insert({ sendDate: fecha });
        reservado = true;
      } catch (error) {
        if (this.isUniqueViolation(error)) return { sent: 0 };
        throw error;
      }

      let sent = false;
      try {
        sent = await enviarAUnoPorUno(this.resend, destinatarios, {
          subject: flujoNegativoSubject(meses),
          html: buildFlujoNegativoHtml(meses, this.urlFrontend()),
        });
      } catch (error) {
        this.logger.error(`No se pudo mandar el aviso de flujo negativo: ${(error as Error).message}`);
      }
      if (!sent) {
        await this.avisosFlujo.delete({ sendDate: fecha });
        reservado = false;
        return { sent: 0 };
      }
      return { sent: 1 };
    } catch (error) {
      if (reservado) await this.avisosFlujo.delete({ sendDate: fecha }).catch(() => undefined);
      this.logger.error(`No se pudo revisar el flujo de los próximos meses: ${(error as Error).message}`);
      return { sent: 0 };
    } finally {
      this.runningFlujo = false;
    }
  }

  /** Admin y contables activos: un grupo por persona, con sus dos mails (empresa y personal). */
  private async destinatarios(): Promise<string[][]> {
    return mailsPorColaborador(
      (await this.colaboradores.find()).filter(
        (c) => c.active && (c.roles.includes(UserRole.ADMIN) || c.roles.includes(UserRole.CONTABLE)),
      ),
    );
  }

  /** Dónde está el panel, para los links del email. */
  private urlFrontend(): string {
    return this.configService.get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech';
  }

  private isUniqueViolation(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
  }
}
