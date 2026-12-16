import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service';
import {
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectDocumentEntity,
  ProjectEntity,
  UserRole,
} from '../database/entities';
import {
  CARPETA_IMAGENES,
  TAMANIO_MAXIMO_IMAGEN,
  contenidoValido,
  nuevoTokenPublico,
  tipoDeImagen,
  tituloValido,
  tokenPublicoValido,
} from './documentos';

/** Ven los documentos de todos los proyectos, y los escriben, borran y comparten. */
export const EDITORES = [
  UserRole.ADMIN,
  UserRole.ANALISTA_FUNCIONAL,
  UserRole.QA_TESTER,
];
/** Solo leen los documentos de los proyectos donde están asignados. */
export const LECTORES = [UserRole.COLABORADOR, UserRole.PROJECT_MANAGER];

export const esEditor = (roles: UserRole[]) =>
  roles.some((r) => EDITORES.includes(r));

export interface Autor {
  uid: string;
  email: string;
}

export interface DatosDocumento {
  projectId?: unknown;
  title?: unknown;
  contentHtml?: unknown;
}

/** Lo que ve la lista: sin el contenido ni el token del enlace. */
export type ResumenDocumento = Omit<
  ProjectDocumentEntity,
  'contentHtml' | 'publicToken'
> & {
  compartido: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
};

export type DetalleDocumento = ResumenDocumento & {
  contentHtml: string;
  publicToken: string | null;
};

/** Lo único que ve quien abre el enlace público. */
export interface DocumentoPublico {
  title: string;
  contentHtml: string;
  updatedAt: Date;
}

@Injectable()
export class DocumentosService {
  constructor(
    @InjectRepository(ProjectDocumentEntity)
    private readonly documentos: Repository<ProjectDocumentEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    @InjectRepository(ProjectCollaboratorEntity)
    private readonly asignaciones: Repository<ProjectCollaboratorEntity>,
    private readonly auth: AuthService,
  ) {}

  async listar(autor: Autor, projectId?: string): Promise<ResumenDocumento[]> {
    const roles = await this.roles(autor);
    const alcance = await this.alcance(autor, roles);
    let filtro: string | ReturnType<typeof In> | undefined = projectId;
    if (alcance) {
      const ids = projectId
        ? [projectId].filter((id) => alcance.has(id))
        : [...alcance];
      if (ids.length === 0) return [];
      filtro = In(ids);
    }
    const lista = await this.documentos.find({
      where: filtro ? { projectId: filtro } : {},
      order: { updatedAt: 'DESC' },
    });
    return lista.map((d) => this.resumen(d, autor.uid, roles));
  }

  async detalle(id: string, autor: Autor): Promise<DetalleDocumento> {
    const roles = await this.roles(autor);
    const d = await this.cargar(id);
    const alcance = await this.alcance(autor, roles);
    if (alcance && !alcance.has(d.projectId)) {
      throw new NotFoundException('No encontramos ese documento.');
    }
    return this.conContenido(d, autor.uid, roles);
  }

  async crear(datos: DatosDocumento, autor: Autor): Promise<DetalleDocumento> {
    const proyecto = await this.proyectoValido(datos.projectId);
    const title = this.titulo(datos.title);
    const contenido = contenidoValido(datos.contentHtml);
    if ('error' in contenido) throw new BadRequestException(contenido.error);
    const perfil = await this.auth.getProfile(autor.uid, autor.email);

    const d = await this.documentos.save(
      this.documentos.create({
        id: randomUUID(),
        projectId: proyecto.id,
        title,
        contentHtml: contenido.html,
        publicToken: null,
        createdByUid: autor.uid,
        createdByName: perfil.name || autor.email,
        updatedByName: null,
      }),
    );
    return this.conContenido(d, autor.uid, perfil.roles);
  }

  /** Título, proyecto y contenido. Cualquiera de los tres roles. */
  async editar(
    id: string,
    datos: DatosDocumento,
    autor: Autor,
  ): Promise<DetalleDocumento> {
    const d = await this.cargar(id);
    const perfil = await this.auth.getProfile(autor.uid, autor.email);

    if (datos.title !== undefined) d.title = this.titulo(datos.title);
    if (datos.projectId !== undefined && datos.projectId !== d.projectId) {
      d.projectId = (await this.proyectoValido(datos.projectId)).id;
    }
    if (datos.contentHtml !== undefined) {
      const contenido = contenidoValido(datos.contentHtml);
      if ('error' in contenido) throw new BadRequestException(contenido.error);
      d.contentHtml = contenido.html;
    }
    d.updatedByName = perfil.name || autor.email;
    return this.conContenido(
      await this.documentos.save(d),
      autor.uid,
      perfil.roles,
    );
  }

  /** Activa el enlace público. Si ya estaba, devuelve el mismo. */
  async compartir(id: string, autor: Autor): Promise<DetalleDocumento> {
    const d = await this.cargar(id);
    const roles = await this.roles(autor);
    if (!d.publicToken) {
      d.publicToken = nuevoTokenPublico();
      // update y no save: compartir no cuenta como una edición del documento.
      await this.documentos.update(
        { id: d.id },
        { publicToken: d.publicToken },
      );
    }
    return this.conContenido(d, autor.uid, roles);
  }

  /** Desactiva el enlace: el que se había pasado deja de andar para siempre. */
  async dejarDeCompartir(id: string, autor: Autor): Promise<DetalleDocumento> {
    const d = await this.cargar(id);
    const roles = await this.roles(autor);
    if (d.publicToken) {
      d.publicToken = null;
      await this.documentos.update({ id: d.id }, { publicToken: null });
    }
    return this.conContenido(d, autor.uid, roles);
  }

  async publico(token: string): Promise<DocumentoPublico> {
    const d = tokenPublicoValido(token)
      ? await this.documentos.findOneBy({ publicToken: token })
      : null;
    if (!d)
      throw new NotFoundException(
        'Este enlace no existe o se dejó de compartir.',
      );
    return {
      title: d.title,
      contentHtml: d.contentHtml,
      updatedAt: d.updatedAt,
    };
  }

  /** Admin borra cualquiera; analista y QA, solo los que crearon. */
  async eliminar(id: string, autor: Autor) {
    const d = await this.cargar(id);
    const roles = await this.roles(autor);
    if (!this.puedeEliminar(d, autor.uid, roles)) {
      throw new ForbiddenException(
        'Solo quien lo creó o un admin puede eliminar este documento.',
      );
    }
    await this.documentos.delete({ id: d.id });
  }

  /** Sube una imagen para insertar en un documento y devuelve su dirección. */
  async subirImagen(
    archivo: { buffer: Buffer; size: number } | undefined,
  ): Promise<{ url: string }> {
    if (!archivo?.buffer?.length)
      throw new BadRequestException('Falta la imagen.');
    if (archivo.size > TAMANIO_MAXIMO_IMAGEN)
      throw new BadRequestException('La imagen no puede pesar más de 5 MB.');
    const tipo = tipoDeImagen(archivo.buffer);
    if (!tipo)
      throw new BadRequestException(
        'La imagen tiene que ser PNG, JPG, GIF o WebP.',
      );
    const url = await this.auth.uploadProfileImage(
      archivo.buffer,
      tipo.mime,
      `${CARPETA_IMAGENES}/${randomUUID()}.${tipo.extension}`,
    );
    return { url };
  }

  private async roles(autor: Autor) {
    return (await this.auth.getProfile(autor.uid, autor.email)).roles;
  }

  /**
   * Los proyectos cuyos documentos ve alguien que no es editor: aquellos donde está asignado
   * como colaborador (miembro del equipo o PM). null = todos.
   */
  private async alcance(
    autor: Autor,
    roles: UserRole[],
  ): Promise<Set<string> | null> {
    if (esEditor(roles)) return null;
    const colaborador = await this.colaboradores.findOneBy({
      userId: autor.uid,
    });
    if (!colaborador) return new Set();
    const asignaciones = await this.asignaciones.find({
      where: { collaboratorId: colaborador.id },
    });
    return new Set(asignaciones.map((a) => a.projectId));
  }

  private titulo(valor: unknown) {
    const title = tituloValido(valor);
    if (!title)
      throw new BadRequestException('Poné un título (hasta 200 caracteres).');
    return title;
  }

  private async cargar(id: string) {
    const d = await this.documentos.findOneBy({ id });
    if (!d) throw new NotFoundException('No encontramos ese documento.');
    return d;
  }

  private async proyectoValido(valor: unknown) {
    if (typeof valor !== 'string' || !valor)
      throw new BadRequestException('Elegí un proyecto.');
    const proyecto = await this.proyectos.findOneBy({ id: valor });
    if (!proyecto) throw new BadRequestException('Ese proyecto no existe.');
    return proyecto;
  }

  private puedeEliminar(
    d: ProjectDocumentEntity,
    uid: string,
    roles: UserRole[],
  ) {
    return (
      roles.includes(UserRole.ADMIN) ||
      (esEditor(roles) && d.createdByUid === uid)
    );
  }

  private resumen(
    d: ProjectDocumentEntity,
    uid: string,
    roles: UserRole[],
  ): ResumenDocumento {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { contentHtml, publicToken, ...resto } = d;
    return {
      ...resto,
      compartido: !!publicToken,
      puedeEditar: esEditor(roles),
      puedeEliminar: this.puedeEliminar(d, uid, roles),
    };
  }

  private conContenido(
    d: ProjectDocumentEntity,
    uid: string,
    roles: UserRole[],
  ): DetalleDocumento {
    return {
      ...this.resumen(d, uid, roles),
      contentHtml: d.contentHtml,
      // El enlace lo ve y lo maneja solo quien puede compartir.
      publicToken: esEditor(roles) ? d.publicToken : null,
    };
  }
}
