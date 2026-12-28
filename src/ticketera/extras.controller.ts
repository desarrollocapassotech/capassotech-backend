import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ExtrasService } from './extras.service';
import { ROLES_HABILITADOS } from './ticketera.service';

type Usuario = AuthenticatedRequest['user'];

// Actividad, etiquetas, criterios y dependencias. Va registrado antes que TicketeraController
// para que "actividad" y "etiquetas" no caigan en su ruta :id.
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(...ROLES_HABILITADOS)
@Controller('ticketera')
export class ExtrasController {
  constructor(private readonly extras: ExtrasService) {}

  @Get('actividad')
  actividad(
    @CurrentUser() u: Usuario,
    @Query('projectId') projectId: string,
    @Query('desde') desde: string,
    @Query('hasta') hasta: string,
  ) {
    return this.extras.actividadDelProyecto(projectId, desde, hasta, u);
  }

  @Get('etiquetas')
  etiquetas(@CurrentUser() u: Usuario, @Query('projectId') projectId: string) {
    return this.extras.delProyecto(projectId, u);
  }

  @Get(':id/extras')
  deLaTarea(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: Usuario) {
    return this.extras.deLaTarea(id, u);
  }

  @Put(':id/etiquetas')
  guardarEtiquetas(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Body() body: { etiquetas?: unknown },
  ) {
    return this.extras.guardarEtiquetas(id, body?.etiquetas, u);
  }

  @Put(':id/criterios')
  guardarCriterios(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Body() body: { criterios?: unknown },
  ) {
    return this.extras.guardarCriterios(id, body?.criterios, u);
  }

  @Post(':id/bloqueos')
  @HttpCode(204)
  async bloquear(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Body() body: { tarea?: unknown; tipo?: unknown },
  ) {
    await this.extras.bloquear(id, body?.tarea, body?.tipo, u);
  }

  @Delete(':id/bloqueos/:otra')
  @HttpCode(204)
  async desbloquear(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('otra') otra: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.extras.desbloquear(id, otra, u);
  }
}
