import { AppUserEntity } from './app-user.entity';
import { BirthdayReminderEntity } from './birthday-reminder.entity';
import { ClientFunctionalAnalystEntity } from './client-functional-analyst.entity';
import { ClientHoursAlertEntity } from './client-hours-alert.entity';
import { ClientReceiptEntity } from './client-receipt.entity';
import { ClientEntity } from './client.entity';
import { CollaboratorEntity } from './collaborator.entity';
import { CollaboratorProjectRateEntity } from './collaborator-project-rate.entity';
import { CollaboratorReceiptAcknowledgementEntity } from './collaborator-receipt-acknowledgement.entity';
import {
  CcCashflowAlertEntity,
  CcConfigEntity,
  CcDueReminderEntity,
  CcImputationEntity,
  CcInstallmentPlanEntity,
  CcMovementEntity,
  CcOwnerWithdrawalEntity,
  CcPendingDigestSendEntity,
  CcWithdrawalReminderEntity,
} from './cuenta-corriente.entity';
import { ExpenseEntity } from './expense.entity';
import { ExpenseProjectEntity } from './expense-project.entity';
import { ExpenseClientEntity } from './expense-client.entity';
import { HealthCheckEntity } from './health-check.entity';
import { MonthlyExchangeRateEntity } from './monthly-exchange-rate.entity';
import { ProjectBillingTermEntity } from './project-billing-term.entity';
import { ProjectCollaboratorEntity } from './project-collaborator.entity';
import { ProjectDeliverableEntity } from './project-deliverable.entity';
import { ProjectDocumentEntity } from './project-document.entity';
import { ProjectDocumentShareEntity } from './project-document-share.entity';
import { ProjectDocumentEditEntity } from './project-document-edit.entity';
import { ProjectEntity } from './project.entity';
import { ProjectTicketDocumentEntity } from './project-ticket-document.entity';
import {
  ProjectBoardColumnEntity,
  ProjectSprintEntity,
  ProjectTicketAttachmentEntity,
  ProjectTicketCommentEntity,
  ProjectTicketEntity,
  TicketGithubEventEntity,
} from './project-ticket.entity';
import { TimeEntryEntity } from './time-entry.entity';
import { TicketAttachmentEntity } from './ticket-attachment.entity';
import { TicketEntity } from './ticket.entity';
import { TicketMessageEntity } from './ticket-message.entity';
import { TicketStateEntity } from './ticket-state.entity';
import { VacationEntity } from './vacation.entity';
import { McpClientEntity, McpConnectionEntity } from './mcp.entity';
import { UserTwoFactorEntity } from './user-two-factor.entity';
import { DeliverableReminderEntity } from './deliverable-reminder.entity';

export * from './app-user.entity';
export * from './mcp.entity';
export * from './user-two-factor.entity';
export * from './birthday-reminder.entity';
export * from './client-functional-analyst.entity';
export * from './client-hours-alert.entity';
export * from './client-receipt.entity';
export * from './client.entity';
export * from './collaborator.entity';
export * from './collaborator-project-rate.entity';
export * from './collaborator-receipt-acknowledgement.entity';
export * from './cuenta-corriente.entity';
export * from './enums';
export * from './expense.entity';
export * from './expense-project.entity';
export * from './expense-client.entity';
export * from './health-check.entity';
export * from './monthly-exchange-rate.entity';
export * from './project-billing-term.entity';
export * from './project-collaborator.entity';
export * from './project-deliverable.entity';
export * from './project-document.entity';
export * from './project-document-share.entity';
export * from './project-document-edit.entity';
export * from './project.entity';
export * from './time-entry.entity';
export * from './ticket-attachment.entity';
export * from './project-ticket.entity';
export * from './project-ticket-document.entity';
export * from './ticket.entity';
export * from './ticket-message.entity';
export * from './vacation.entity';
export * from './deliverable-reminder.entity';
export * from './ticket-state.entity';

import {
  TicketActivityEntity,
  TicketDependencyEntity,
  TicketLabelEntity,
  TicketCriteriaEntity,
} from './ticket-extras.entity';

export * from './ticket-extras.entity';

export const entities = [
  AppUserEntity,
  BirthdayReminderEntity,
  CollaboratorEntity,
  CollaboratorProjectRateEntity,
  CollaboratorReceiptAcknowledgementEntity,
  ClientEntity,
  ProjectEntity,
  ProjectBillingTermEntity,
  ProjectCollaboratorEntity,
  ProjectDeliverableEntity,
  ProjectDocumentEntity,
  ProjectDocumentShareEntity,
  ProjectDocumentEditEntity,
  ProjectTicketEntity,
  ProjectTicketCommentEntity,
  ProjectTicketAttachmentEntity,
  ProjectTicketDocumentEntity,
  ProjectBoardColumnEntity,
  ProjectSprintEntity,
  TicketGithubEventEntity,
  ClientFunctionalAnalystEntity,
  ClientHoursAlertEntity,
  ClientReceiptEntity,
  CcConfigEntity,
  CcMovementEntity,
  CcImputationEntity,
  CcInstallmentPlanEntity,
  CcDueReminderEntity,
  CcPendingDigestSendEntity,
  CcOwnerWithdrawalEntity,
  CcWithdrawalReminderEntity,
  CcCashflowAlertEntity,
  TimeEntryEntity,
  ExpenseEntity,
  ExpenseProjectEntity,
  ExpenseClientEntity,
  HealthCheckEntity,
  MonthlyExchangeRateEntity,
  TicketEntity,
  TicketMessageEntity,
  TicketAttachmentEntity,
  TicketStateEntity,
  VacationEntity,
  DeliverableReminderEntity,
  McpClientEntity,
  McpConnectionEntity,
  TicketActivityEntity,
  TicketDependencyEntity,
  TicketLabelEntity,
  TicketCriteriaEntity,
  UserTwoFactorEntity,
];
