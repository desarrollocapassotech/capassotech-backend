import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectDocumentEntity,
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
    ]),
    AuthModule,
  ],
  controllers: [DocumentosController, DocumentosPublicosController],
  providers: [DocumentosService],
})
export class DocumentosModule {}
