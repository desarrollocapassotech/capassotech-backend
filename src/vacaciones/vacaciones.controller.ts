import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { type NuevaVacacionDto, VacacionesService } from './vacaciones.service';

// Cualquier usuario con ficha de colaborador carga y borra las suyas. Lo que ve cada uno lo
// decide el servicio (las propias y las de su equipo; admin y contable, todas).
@UseGuards(FirebaseAuthGuard)
@Controller('vacaciones')
export class VacacionesController {
  constructor(
    private readonly vacacionesService: VacacionesService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  async listar(@CurrentUser() user: AuthenticatedRequest['user']) {
    const { roles } = await this.authService.getProfile(user.uid, user.email);
    return this.vacacionesService.listar({ uid: user.uid, roles });
  }

  // Para el calendario de horas: las propias y las del equipo en ese mes.
  @Get('calendario')
  calendario(
    @CurrentUser() user: AuthenticatedRequest['user'],
    @Query('mes') mes: string,
  ) {
    return this.vacacionesService.delCalendario(user.uid, mes);
  }

  // Antes de cargar, a quiénes se les va a avisar.
  @Get('equipo')
  equipo(@CurrentUser() user: AuthenticatedRequest['user']) {
    return this.vacacionesService.miEquipo(user.uid);
  }

  // Para el aviso de Registrar horas: su equipo de vacaciones hoy o en los próximos 7 días.
  @Get('proximas')
  proximas(@CurrentUser() user: AuthenticatedRequest['user']) {
    return this.vacacionesService.proximasDelEquipo(user.uid);
  }

  @Post()
  crear(
    @CurrentUser() user: AuthenticatedRequest['user'],
    @Body() body: NuevaVacacionDto,
  ) {
    return this.vacacionesService.crear(user.uid, body ?? {});
  }

  @Delete(':id')
  @HttpCode(204)
  async eliminar(
    @CurrentUser() user: AuthenticatedRequest['user'],
    @Param('id') id: string,
  ) {
    const { roles } = await this.authService.getProfile(user.uid, user.email);
    await this.vacacionesService.eliminar({ uid: user.uid, roles }, id);
  }
}
