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
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { TAMANIO_MAXIMO_IMAGEN } from '../documentos/documentos';
import { TAMANIO_MAXIMO_ADJUNTO, contentDisposition } from './ticketera';
import {
  ROLES_HABILITADOS,
  ROLES_INTERNOS,
  TicketeraService,
  type DatosTicket,
} from './ticketera.service';

type Usuario = AuthenticatedRequest['user'];

// Tickets de proyecto (tablero estilo Jira). Admin, analistas funcionales y QA trabajan en
// todos los proyectos; colaboradores y PM en los proyectos donde están asignados. Borra un
// ticket solo admin o quien lo creó. Distinto del módulo `tickets` (mesa de ayuda a clientes).
@UseGuards(FirebaseAuthGuard, RolesGuard)
// Quiénes entran: ver ROLES_HABILITADOS.
@Roles(...ROLES_HABILITADOS)
@Controller('ticketera')
export class TicketeraController {
  constructor(private readonly ticketera: TicketeraService) {}

  @Get()
  listar(@CurrentUser() u: Usuario, @Query('projectId') projectId?: string) {
    return this.ticketera.listar(u, projectId || undefined);
  }

  /** Proyectos donde el usuario trabaja con tickets. */
  @Get('proyectos')
  proyectos(@CurrentUser() u: Usuario) {
    return this.ticketera.misProyectos(u);
  }

  @Get('asignables')
  asignables(@CurrentUser() u: Usuario, @Query('projectId') projectId: string) {
    return this.ticketera.asignables(projectId, u);
  }

  /**
   * Busca un ticket por su código (VTO-12) para cargarle horas. Lo usa Registrar horas, así que
   * lo puede pedir cualquier usuario interno aunque no entre a Tareas.
   */
  @Get('codigo/:codigo')
  @Roles(...ROLES_INTERNOS)
  porCodigo(@Param('codigo') codigo: string) {
    return this.ticketera.porCodigo(codigo);
  }

  /** Comentario sugerido para Registrar horas, con los commits de la tarea del día de la carga. */
  @Get('codigo/:codigo/sugerencia')
  @Roles(...ROLES_INTERNOS)
  sugerencia(@Param('codigo') codigo: string, @Query('fecha') fecha?: string) {
    return this.ticketera.sugerenciaPorCodigo(codigo, fecha);
  }

  /** Imagen para la descripción o un comentario. */
  @Post('imagenes')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: TAMANIO_MAXIMO_IMAGEN } }),
  )
  subirImagen(
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() u: Usuario,
  ) {
    return this.ticketera.subirImagen(file, u);
  }

  @Get(':id')
  detalle(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: Usuario) {
    return this.ticketera.detalle(id, u);
  }

  @Post()
  crear(@Body() body: DatosTicket, @CurrentUser() u: Usuario) {
    return this.ticketera.crear(body ?? {}, u);
  }

  @Patch(':id')
  editar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DatosTicket,
    @CurrentUser() u: Usuario,
  ) {
    return this.ticketera.editar(id, body ?? {}, u);
  }

  @Delete(':id')
  @HttpCode(204)
  async eliminar(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.ticketera.eliminar(id, u);
  }

  @Post(':id/comentarios')
  comentar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { bodyHtml?: unknown },
    @CurrentUser() u: Usuario,
  ) {
    return this.ticketera.comentar(id, body ?? {}, u);
  }

  @Patch(':id/comentarios/:comentarioId')
  editarComentario(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('comentarioId', ParseUUIDPipe) comentarioId: string,
    @Body() body: { bodyHtml?: unknown },
    @CurrentUser() u: Usuario,
  ) {
    return this.ticketera.editarComentario(id, comentarioId, body ?? {}, u);
  }

  @Delete(':id/comentarios/:comentarioId')
  @HttpCode(204)
  async borrarComentario(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('comentarioId', ParseUUIDPipe) comentarioId: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.ticketera.borrarComentario(id, comentarioId, u);
  }

  /** Vincula un documento de la sección Documentos que quien pide puede leer. */
  @Post(':id/documentos')
  vincularDocumento(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { documentId?: unknown },
    @CurrentUser() u: Usuario,
  ) {
    return this.ticketera.vincularDocumento(id, body ?? {}, u);
  }

  /** Saca el documento de la tarea; el documento no se borra. */
  @Delete(':id/documentos/:vinculoId')
  @HttpCode(204)
  async quitarDocumento(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('vinculoId', ParseUUIDPipe) vinculoId: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.ticketera.quitarDocumento(id, vinculoId, u);
  }

  @Post(':id/adjuntos')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: TAMANIO_MAXIMO_ADJUNTO } }),
  )
  adjuntar(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() u: Usuario,
  ) {
    return this.ticketera.adjuntar(id, file, u);
  }

  /** Descarga del adjunto: siempre como archivo, nunca se abre en el navegador. */
  @Get(':id/adjuntos/:adjuntoId')
  async archivo(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('adjuntoId', ParseUUIDPipe) adjuntoId: string,
    @CurrentUser() u: Usuario,
    @Res() res: Response,
  ) {
    const r = await this.ticketera.archivo(id, adjuntoId, u);
    res.setHeader('Content-Type', r.tipo);
    res.setHeader('Content-Disposition', contentDisposition(r.nombre));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(r.buffer);
  }

  @Delete(':id/adjuntos/:adjuntoId')
  @HttpCode(204)
  async borrarAdjunto(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('adjuntoId', ParseUUIDPipe) adjuntoId: string,
    @CurrentUser() u: Usuario,
  ) {
    await this.ticketera.borrarAdjunto(id, adjuntoId, u);
  }
}
