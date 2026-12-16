import { Controller, Get, Header, Param } from '@nestjs/common';
import { DocumentosService } from './documentos.service';

// Sin FirebaseAuthGuard a propósito: es el enlace público de un documento, para quien no tiene
// usuario en el tracker. El acceso lo da el token del enlace (192 bits al azar). Devuelve solo
// el título, el contenido y la fecha: ni el proyecto ni quién lo escribió.
@Controller('public/documentos')
export class DocumentosPublicosController {
  constructor(private readonly documentos: DocumentosService) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  leer(@Param('token') token: string) {
    return this.documentos.publico(token);
  }
}
