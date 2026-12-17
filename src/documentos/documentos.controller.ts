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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import {
  DocumentosService,
  EDITORES,
  INVITADOS,
  LECTORES,
  type DatosDocumento,
} from './documentos.service';
import { TAMANIO_MAXIMO_IMAGEN } from './documentos';

type Usuario = AuthenticatedRequest['user'];

// Sección Documentos: documentos de texto enriquecido de cada proyecto. Admin, analistas
// funcionales y QA ven, editan y comparten los de cualquier proyecto (solo admin borra los que
// creó otro). Colaboradores y PM leen los de sus proyectos. Además, a cualquiera del equipo
// (contable incluido) le pueden compartir un documento para editarlo; el servicio controla ese
// permiso documento por documento. Los clientes no entran: reciben el enlace público por mail.
// El enlace público se lee en DocumentosPublicosController.
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(...EDITORES, ...LECTORES, ...INVITADOS)
@Controller('documentos')
export class DocumentosController {
  constructor(private readonly documentos: DocumentosService) {}

  @Get()
  listar(@CurrentUser() u: Usuario, @Query('projectId') projectId?: string) {
    return this.documentos.listar(u, projectId || undefined);
  }

  @Get(':id')
  detalle(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: Usuario) {
    return this.documentos.detalle(id, u);
  }

  @Post()
  @Roles(...EDITORES)
  crear(@Body() body: DatosDocumento, @CurrentUser() u: Usuario) {
    return this.documentos.crear(body ?? {}, u);
  }

  /** Imagen para insertar en el texto: se sube a Storage y vuelve su dirección. */
  @Post('imagenes')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: TAMANIO_MAXIMO_IMAGEN } }),
  )
  subirImagen(
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.subirImagen(file, u);
  }

  @Patch(':id')
  editar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DatosDocumento,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.editar(id, body ?? {}, u);
  }

  /** Activa el enlace público del documento. */
  @Post(':id/enlace-publico')
  @HttpCode(200)
  compartir(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: Usuario) {
    return this.documentos.compartir(id, u);
  }

  /** Lo desactiva: el enlace que se pasó deja de andar. */
  @Delete(':id/enlace-publico')
  dejarDeCompartir(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.dejarDeCompartir(id, u);
  }

  /** Gente del tracker a quien se le puede compartir (equipo y clientes). */
  @Get(':id/destinatarios')
  destinatarios(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.destinatarios(id, u);
  }

  /** Quién lo editó y cuándo, de lo más nuevo a lo más viejo. */
  @Get(':id/historial')
  historial(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: Usuario) {
    return this.documentos.historial(id, u);
  }

  /** Con quién está compartido. */
  @Get(':id/accesos')
  accesos(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: Usuario) {
    return this.documentos.accesosDe(id, u);
  }

  /** Lo comparte con esos correos y les manda un mail con el enlace. */
  @Post(':id/accesos')
  @HttpCode(200)
  compartirCon(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { emails?: unknown; mensaje?: unknown },
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.compartirCon(id, body ?? {}, u);
  }

  @Delete(':id/accesos/:accesoId')
  quitarAcceso(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('accesoId', ParseUUIDPipe) accesoId: string,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.quitarAcceso(id, accesoId, u);
  }

  @Delete(':id')
  @Roles(...EDITORES)
  @HttpCode(204)
  async eliminar(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.documentos.eliminar(id, u);
  }
}
