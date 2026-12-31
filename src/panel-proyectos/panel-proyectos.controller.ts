import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../auth/auth.types';
import { FirebaseAuthGuard } from '../auth/guards/firebase-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PanelProyectosService } from './panel-proyectos.service';

/** Panel general de proyectos: estado y números de cada producto. Solo admin. */
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('panel-proyectos')
export class PanelProyectosController {
  constructor(private readonly panel: PanelProyectosService) {}

  @Get()
  listar(@Query('actualizar') actualizar?: string) {
    return this.panel.listar(actualizar === '1' || actualizar === 'true');
  }
}
