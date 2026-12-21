import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ResendService } from '../common/resend.service';
import {
  ClientFunctionalAnalystEntity,
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectEntity,
  VacationEntity,
} from '../database/entities';
import { VacacionesController } from './vacaciones.controller';
import { VacacionesService } from './vacaciones.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      VacationEntity,
      CollaboratorEntity,
      ProjectCollaboratorEntity,
      ClientFunctionalAnalystEntity,
      ProjectEntity,
    ]),
    AuthModule,
  ],
  controllers: [VacacionesController],
  providers: [VacacionesService, ResendService],
})
export class VacacionesModule {}
