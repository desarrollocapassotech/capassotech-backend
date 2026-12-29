import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../decorators/current-user.decorator';
import { Roles } from '../decorators/roles.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../guards/firebase-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { UserRole } from '../auth.types';
import { DosPasosService } from './dos-pasos.service';

type Usuario = AuthenticatedRequest['user'];

interface CodigoDto {
  code: string;
}

/**
 * Verificación en dos pasos con app de autenticación. Es opcional: cada uno la activa desde su
 * perfil. El login con código está en AuthController (/auth/login/2fa).
 */
@Controller('auth/2fa')
@UseGuards(FirebaseAuthGuard)
export class DosPasosController {
  constructor(private readonly dosPasos: DosPasosService) {}

  @Get()
  estado(@CurrentUser() user: Usuario) {
    return this.dosPasos.estado(user.uid);
  }

  @Post('setup')
  @HttpCode(200)
  empezar(@CurrentUser() user: Usuario) {
    return this.dosPasos.empezar(user.uid, user.email);
  }

  @Post('enable')
  @HttpCode(200)
  activar(@CurrentUser() user: Usuario, @Body() body: CodigoDto) {
    return this.dosPasos.activar(user.uid, body?.code);
  }

  @Post('disable')
  @HttpCode(200)
  async desactivar(@CurrentUser() user: Usuario, @Body() body: CodigoDto) {
    await this.dosPasos.desactivar(user.uid, body?.code);
    return { success: true };
  }

  @Post('backup-codes')
  @HttpCode(200)
  nuevosCodigos(@CurrentUser() user: Usuario, @Body() body: CodigoDto) {
    return this.dosPasos.nuevosCodigos(user.uid, body?.code);
  }

  // Admin: ver y resetear el de un colaborador o cliente (por ejemplo, si perdió el celular).
  @Get('accounts/:type/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async estadoDeCuenta(@Param('type') tipo: string, @Param('id') id: string) {
    const { activa, desde } = await this.dosPasos.estado(
      await this.dosPasos.uidDeCuenta(tipo, id),
    );
    return { activa, desde };
  }

  @Delete('accounts/:type/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async resetear(@Param('type') tipo: string, @Param('id') id: string) {
    await this.dosPasos.resetear(await this.dosPasos.uidDeCuenta(tipo, id));
    return { success: true };
  }
}
