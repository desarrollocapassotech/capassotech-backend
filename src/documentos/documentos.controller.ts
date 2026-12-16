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
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { UserRole } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { contentDisposition, TAMANIO_MAXIMO_ARCHIVO } from './documentos';
import { DocumentosService, type DatosDocumento } from './documentos.service';

type Usuario = AuthenticatedRequest['user'];

// Sección Documentos: documentos de texto y archivos PDF/Word de cada proyecto. Para admin,
// analistas funcionales y QA; todos ven y editan los de cualquier proyecto, y solo admin borra
// los que subió otro.
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.ANALISTA_FUNCIONAL, UserRole.QA_TESTER)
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

  /** El archivo de un documento, para verlo (PDF) o bajarlo (?descargar=1). */
  @Get(':id/archivo')
  async archivo(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('descargar') descargar: string | undefined,
    @Res() res: Response,
  ) {
    const a = await this.documentos.archivo(id);
    res.setHeader('Content-Type', a.tipo);
    res.setHeader(
      'Content-Disposition',
      contentDisposition(a.nombre, descargar ? 'attachment' : 'inline'),
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(a.buffer);
  }

  @Post()
  crearTexto(@Body() body: DatosDocumento, @CurrentUser() u: Usuario) {
    return this.documentos.crearTexto(body ?? {}, u);
  }

  /** Multipart: file + projectId, title (opcional: si falta, el nombre del archivo) y category. */
  @Post('archivos')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: TAMANIO_MAXIMO_ARCHIVO } }),
  )
  subirArchivo(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: DatosDocumento,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.subirArchivo(file, body ?? {}, u);
  }

  @Patch(':id')
  editar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DatosDocumento,
    @CurrentUser() u: Usuario,
  ) {
    return this.documentos.editar(id, body ?? {}, u);
  }

  @Delete(':id')
  @HttpCode(204)
  async eliminar(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.documentos.eliminar(id, u);
  }
}
