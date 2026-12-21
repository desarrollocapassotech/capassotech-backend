import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { CollaboratorsModule } from '../collaborators/collaborators.module';
import {
  CcCashflowAlertEntity,
  CcConfigEntity,
  CcOwnerWithdrawalEntity,
  CcWithdrawalReminderEntity,
  CcDueReminderEntity,
  CcImputationEntity,
  CcInstallmentPlanEntity,
  CcMovementEntity,
  CcPendingDigestSendEntity,
  ClientEntity,
  CollaboratorEntity,
  CollaboratorProjectRateEntity,
  CollaboratorReceiptAcknowledgementEntity,
  TimeEntryEntity,
  ExpenseEntity,
  ExpenseClientEntity,
  ExpenseProjectEntity,
} from '../database/entities';
import { ExchangeRateModule } from '../exchange-rate/exchange-rate.module';
import { FacturacionModule } from '../facturacion/facturacion.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CuentaCorrienteController } from './cuenta-corriente.controller';
import { CuentaCorrienteService } from './cuenta-corriente.service';
import { VencimientosService } from './vencimientos.service';
import { ResendService } from '../common/resend.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CcConfigEntity,
      CcOwnerWithdrawalEntity,
      CcWithdrawalReminderEntity,
      CcCashflowAlertEntity,
      CcDueReminderEntity,
      CcPendingDigestSendEntity,
      CcMovementEntity,
      CcImputationEntity,
      CcInstallmentPlanEntity,
      ClientEntity,
      CollaboratorEntity,
      CollaboratorProjectRateEntity,
      CollaboratorReceiptAcknowledgementEntity,
      TimeEntryEntity,
      ExpenseEntity,
      ExpenseClientEntity,
      ExpenseProjectEntity,
    ]),
    AuthModule,
    CollaboratorsModule,
    ExchangeRateModule,
    FacturacionModule,
    IntegrationsModule,
  ],
  controllers: [CuentaCorrienteController],
  providers: [CuentaCorrienteService, VencimientosService, ResendService],
  exports: [CuentaCorrienteService],
})
export class CuentaCorrienteModule {}
