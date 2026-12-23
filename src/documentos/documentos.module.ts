import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ResendService } from '../common/resend.service';
import {
  ClientEntity,
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectDocumentEditEntity,
  ProjectDocumentEntity,
  ProjectDocumentShareEntity,
  ProjectEntity,
} from '../database/entities';
import { DocumentosPublicosController } from './documentos-publicos.controller';
import { DocumentosController } from './documentos.controller';
import { DocumentosService } from './documentos.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectDocumentEntity,
      ProjectEntity,
      CollaboratorEntity,
      ProjectCollaboratorEntity,
      ClientEntity,
      ProjectDocumentShareEntity,
      ProjectDocumentEditEntity,
    ]),
    AuthModule,
  ],
  controllers: [DocumentosController, DocumentosPublicosController],
  providers: [DocumentosService, ResendService],
  // Tareas muestra los documentos vinculados con estas mismas reglas.
  exports: [DocumentosService],
})
export class DocumentosModule {}
