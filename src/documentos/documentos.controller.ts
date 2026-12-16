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
  LECTORES,
  type DatosDocumento,
} from './documentos.service';
import { TAMANIO_MAXIMO_IMAGEN } from './documentos';

type Usuario = AuthenticatedRequest['user'];

// Sección Documentos: documentos de texto enriquecido de cada proyecto. Admin, analistas
// funcionales y QA ven, editan y comparten los de cualquier proyecto (solo admin borra los que
// creó otro). Colaboradores y PM solo leen los de sus proyectos. Contable y cliente no entran.
// El enlace público se lee en DocumentosPublicosController.
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(...EDITORES, ...LECTORES)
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
  @Roles(...EDITORES)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: TAMANIO_MAXIMO_IMAGEN } }),
  )
  subirImagen(@UploadedFile() file: Express.Multer.File | undefined) {
    return this.documentos.subirImagen(file);
  }

  @Patch(':id')
  @Roles(...EDITORES)
  editar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DatosDocumento,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.editar(id, body ?? {}, u);
  }

  /** Activa el enlace público del documento. */
  @Post(':id/enlace-publico')
  @Roles(...EDITORES)
  @HttpCode(200)
  compartir(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: Usuario) {
    return this.documentos.compartir(id, u);
  }

  /** Lo desactiva: el enlace que se pasó deja de andar. */
  @Delete(':id/enlace-publico')
  @Roles(...EDITORES)
  dejarDeCompartir(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.dejarDeCompartir(id, u);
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
