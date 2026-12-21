import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  ClientEntity,
  CollaboratorEntity,
  DeliverableReminderEntity,
  ProjectCollaboratorEntity,
  ProjectDeliverableEntity,
  ProjectEntity,
} from '../database/entities';
import { ResendService } from '../common/resend.service';
import { BillingTermsService } from './billing-terms.service';
import { EntregablesAvisosService } from './entregables-avisos.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectEntity,
      ProjectCollaboratorEntity,
      ProjectDeliverableEntity,
      ClientEntity,
      CollaboratorEntity,
      DeliverableReminderEntity,
    ]),
    AuthModule,
  ],
  controllers: [ProjectsController],
  providers: [
    ProjectsService,
    BillingTermsService,
    EntregablesAvisosService,
    ResendService,
  ],
  exports: [ProjectsService, BillingTermsService],
})
export class ProjectsModule {}
