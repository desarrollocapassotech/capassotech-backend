import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../auth/auth.types';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { VacacionesService, type DatosVacaciones } from './vacaciones.service';

type Usuario = AuthenticatedRequest['user'];

// Vacaciones: todos los que trabajan en la empresa (no los clientes) cargan y ven las suyas y las
// de su equipo. Admin además se las carga o borra a cualquiera.
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(
  UserRole.ADMIN,
  UserRole.CONTABLE,
  UserRole.PROJECT_MANAGER,
  UserRole.COLABORADOR,
  UserRole.ANALISTA_FUNCIONAL,
  UserRole.QA_TESTER,
)
@Controller('vacaciones')
export class VacacionesController {
  constructor(private readonly vacaciones: VacacionesService) {}

  @Get('mias')
  mias(@CurrentUser() u: Usuario) {
    return this.vacaciones.mias(u);
  }

  @Get('equipo')
  delEquipo(@CurrentUser() u: Usuario) {
    return this.vacaciones.delEquipo(u);
  }

  @Post()
  crear(@CurrentUser() u: Usuario, @Body() datos: DatosVacaciones) {
    return this.vacaciones.crear(u, datos ?? {});
  }

  @Delete(':id')
  eliminar(@CurrentUser() u: Usuario, @Param('id', ParseUUIDPipe) id: string) {
    return this.vacaciones.eliminar(u, id);
  }
}
