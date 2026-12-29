import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientEntity, CollaboratorEntity, UserTwoFactorEntity } from '../database/entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DosPasosController } from './dos-pasos/dos-pasos.controller';
import { DosPasosService } from './dos-pasos/dos-pasos.service';
import { firebaseAdminProvider } from './firebase-admin.provider';
import { RolesGuard } from './guards/roles.guard';
import { IdentityToolkitClient } from './identity-toolkit.client';

@Module({
  imports: [TypeOrmModule.forFeature([CollaboratorEntity, ClientEntity, UserTwoFactorEntity])],
  controllers: [AuthController, DosPasosController],
  providers: [firebaseAdminProvider, IdentityToolkitClient, AuthService, DosPasosService, RolesGuard],
  exports: [firebaseAdminProvider, AuthService, RolesGuard],
})
export class AuthModule {}
