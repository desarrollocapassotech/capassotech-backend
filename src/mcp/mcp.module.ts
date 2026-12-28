import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  CollaboratorEntity,
  McpClientEntity,
  McpConnectionEntity,
  ProjectEntity,
  ProjectTicketEntity,
} from '../database/entities';
import { TicketeraModule } from '../ticketera/ticketera.module';
import { DocumentosModule } from '../documentos/documentos.module';
import { TimeEntriesModule } from '../time-entries/time-entries.module';
import { McpController } from './mcp.controller';
import { McpTareasService } from './mcp-tareas.service';
import { ConexionesController, OAuthController } from './oauth.controller';
import { OAuthService } from './oauth.service';

/** MCP del tracker para Claude Code y claude.ai: /mcp, su OAuth y las conexiones de cada usuario. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      McpClientEntity,
      McpConnectionEntity,
      CollaboratorEntity,
      ProjectEntity,
      ProjectTicketEntity,
    ]),
    AuthModule,
    TicketeraModule,
    DocumentosModule,
    TimeEntriesModule,
  ],
  controllers: [OAuthController, ConexionesController, McpController],
  providers: [OAuthService, McpTareasService],
})
export class McpModule {}
