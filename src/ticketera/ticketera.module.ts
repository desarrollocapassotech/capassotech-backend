import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ResendService } from '../common/resend.service';
import {
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectEntity,
  ProjectTicketAttachmentEntity,
  ProjectTicketCommentEntity,
  ProjectTicketEntity,
} from '../database/entities';
import { TicketeraController } from './ticketera.controller';
import { TicketeraService } from './ticketera.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectTicketEntity,
      ProjectTicketCommentEntity,
      ProjectTicketAttachmentEntity,
      ProjectEntity,
      CollaboratorEntity,
      ProjectCollaboratorEntity,
    ]),
    AuthModule,
  ],
  controllers: [TicketeraController],
  providers: [TicketeraService, ResendService],
})
export class TicketeraModule {}
