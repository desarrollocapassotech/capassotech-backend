import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import {
  TableroService,
  type DatosColumna,
  type DatosSprint,
  type PuedeVer,
} from './tablero.service';
import { ROLES_HABILITADOS, TicketeraService } from './ticketera.service';

type Usuario = AuthenticatedRequest['user'];

// Columnas del tablero y sprints de cada proyecto. Quien trabaja en el proyecto con tareas los
// puede gestionar. Va registrado antes que TicketeraController (rutas con más segmentos).
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(...ROLES_HABILITADOS)
@Controller('ticketera/tablero')
export class TableroController {
  constructor(
    private readonly ticketera: TicketeraService,
    private readonly tablero: TableroService,
  ) {}

  private async permiso(u: Usuario): Promise<PuedeVer> {
    const a = await this.ticketera.acceso(u);
    return (projectId) => this.ticketera.puedeVer(a, projectId);
  }

  @Get('columnas')
  async columnas(
    @CurrentUser() u: Usuario,
    @Query('projectId') projectId: string,
  ) {
    return this.tablero.columnas(projectId ?? '', await this.permiso(u));
  }

  @Post('columnas')
  async crearColumna(
    @CurrentUser() u: Usuario,
    @Body() body: DatosColumna & { projectId?: unknown },
  ) {
    return this.tablero.crearColumna(
      body?.projectId,
      body ?? {},
      await this.permiso(u),
    );
  }

  @Patch('columnas/:id')
  async editarColumna(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Body() body: DatosColumna,
  ) {
    return this.tablero.editarColumna(id, body ?? {}, await this.permiso(u));
  }

  @Delete('columnas/:id')
  @HttpCode(204)
  async eliminarColumna(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Query('moverA') moverA?: string,
  ) {
    await this.tablero.eliminarColumna(
      id,
      moverA || undefined,
      await this.permiso(u),
    );
  }

  @Get('sprints')
  async sprints(
    @CurrentUser() u: Usuario,
    @Query('projectId') projectId: string,
  ) {
    return this.tablero.sprints(projectId ?? '', await this.permiso(u));
  }

  @Post('sprints')
  async crearSprint(
    @CurrentUser() u: Usuario,
    @Body() body: DatosSprint & { projectId?: unknown },
  ) {
    return this.tablero.crearSprint(
      body?.projectId,
      body ?? {},
      await this.permiso(u),
    );
  }

  @Patch('sprints/:id')
  async editarSprint(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Body() body: DatosSprint,
  ) {
    return this.tablero.editarSprint(id, body ?? {}, await this.permiso(u));
  }

  @Post('sprints/:id/iniciar')
  async iniciarSprint(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Body() body: DatosSprint,
  ) {
    return this.tablero.iniciarSprint(id, body ?? {}, await this.permiso(u));
  }

  @Post('sprints/:id/completar')
  async completarSprint(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
    @Body() body: { moverA?: unknown },
  ) {
    const a = await this.ticketera.acceso(u);
    return this.tablero.completarSprint(
      id,
      body?.moverA,
      (projectId) => this.ticketera.puedeVer(a, projectId),
      (projectId) => this.ticketera.puedeCompletarSprint(a, projectId),
      a.nombre,
    );
  }

  @Delete('sprints/:id')
  @HttpCode(204)
  async eliminarSprint(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.tablero.eliminarSprint(id, await this.permiso(u));
  }
}
