import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { GithubModule } from '../github/github.module';
import { DocumentosModule } from '../documentos/documentos.module';
import { ResendService } from '../common/resend.service';
import {
  CollaboratorEntity,
  ProjectBoardColumnEntity,
  ProjectCollaboratorEntity,
  ProjectEntity,
  ProjectSprintEntity,
  ProjectTicketAttachmentEntity,
  ProjectTicketCommentEntity,
  ProjectTicketDocumentEntity,
  ProjectTicketEntity,
} from '../database/entities';
import { TableroController } from './tablero.controller';
import { SprintAvisosService } from './sprint-avisos.service';
import { TableroService } from './tablero.service';
import { TicketeraController } from './ticketera.controller';
import { TicketeraService } from './ticketera.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectTicketEntity,
      ProjectTicketCommentEntity,
      ProjectTicketAttachmentEntity,
      ProjectTicketDocumentEntity,
      ProjectBoardColumnEntity,
      ProjectSprintEntity,
      ProjectEntity,
      CollaboratorEntity,
      ProjectCollaboratorEntity,
    ]),
    AuthModule,
    GithubModule,
    DocumentosModule,
  ],
  // TableroController primero: sus rutas no tienen que caer en las de :id de TicketeraController.
  controllers: [TableroController, TicketeraController],
  providers: [
    TicketeraService,
    TableroService,
    SprintAvisosService,
    ResendService,
  ],
  // El MCP (src/mcp) usa las mismas reglas y permisos de Tareas.
  exports: [TicketeraService, TableroService],
})
export class TicketeraModule {}
