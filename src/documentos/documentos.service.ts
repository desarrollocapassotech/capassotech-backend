import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import type { App } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service';
import { FIREBASE_ADMIN } from '../auth/firebase-admin.provider';
import {
  ProjectDocumentEntity,
  ProjectEntity,
  UserRole,
} from '../database/entities';
import {
  categoriaValida,
  contenidoValido,
  nombreDeArchivo,
  TAMANIO_MAXIMO_ARCHIVO,
  TIPO_POR_EXTENSION,
  tipoDeDocumento,
  tituloDesdeArchivo,
  tituloValido,
} from './documentos';

const CARPETA = 'documentos-proyectos';

export interface Autor {
  uid: string;
  email: string;
}

export interface DatosDocumento {
  projectId?: unknown;
  title?: unknown;
  category?: unknown;
  contentHtml?: unknown;
}

/** Lo que ve la lista: sin el contenido ni la ruta del archivo. */
export type ResumenDocumento = Omit<
  ProjectDocumentEntity,
  'contentHtml' | 'filePath'
> & {
  puedeEliminar: boolean;
};

@Injectable()
export class DocumentosService {
  constructor(
    @InjectRepository(ProjectDocumentEntity)
    private readonly documentos: Repository<ProjectDocumentEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    private readonly auth: AuthService,
    @Inject(FIREBASE_ADMIN) private readonly firebaseApp: App,
  ) {}

  async listar(autor: Autor, projectId?: string): Promise<ResumenDocumento[]> {
    const perfil = await this.auth.getProfile(autor.uid, autor.email);
    const lista = await this.documentos.find({
      where: projectId ? { projectId } : {},
      order: { updatedAt: 'DESC' },
    });
    return lista.map((d) => this.resumen(d, autor.uid, perfil.roles));
  }

  async detalle(id: string, autor: Autor) {
    const perfil = await this.auth.getProfile(autor.uid, autor.email);
    const d = await this.cargar(id);
    return {
      ...this.resumen(d, autor.uid, perfil.roles),
      contentHtml: d.contentHtml,
    };
  }

  async crearTexto(datos: DatosDocumento, autor: Autor) {
    const proyecto = await this.proyectoValido(datos.projectId);
    const title = tituloValido(datos.title);
    if (!title)
      throw new BadRequestException('Poné un título (hasta 200 caracteres).');
    const category = this.categoria(datos.category);
    const contenido = contenidoValido(datos.contentHtml);
    if ('error' in contenido) throw new BadRequestException(contenido.error);
    const perfil = await this.auth.getProfile(autor.uid, autor.email);

    const d = await this.documentos.save(
      this.documentos.create({
        id: randomUUID(),
        projectId: proyecto.id,
        kind: 'texto',
        title,
        category,
        contentHtml: contenido.html,
        filePath: null,
        fileName: null,
        fileType: null,
        fileSize: null,
        createdByUid: autor.uid,
        createdByName: perfil.name || autor.email,
        updatedByName: null,
      }),
    );
    return {
      ...this.resumen(d, autor.uid, perfil.roles),
      contentHtml: d.contentHtml,
    };
  }

  async subirArchivo(
    file: Express.Multer.File | undefined,
    datos: DatosDocumento,
    autor: Autor,
  ) {
    if (!file?.buffer?.length)
      throw new BadRequestException('Elegí un archivo PDF o Word.');
    if (file.size > TAMANIO_MAXIMO_ARCHIVO) {
      throw new BadRequestException('El archivo pesa más de 20 MB.');
    }
    const proyecto = await this.proyectoValido(datos.projectId);
    const nombre = nombreDeArchivo(file.originalname);
    const tipo = tipoDeDocumento(file.buffer, nombre);
    if (!tipo) {
      throw new BadRequestException(
        'El archivo tiene que ser PDF o Word (.docx o .doc).',
      );
    }
    const title =
      datos.title === undefined || datos.title === ''
        ? tituloValido(tituloDesdeArchivo(nombre))
        : tituloValido(datos.title);
    if (!title)
      throw new BadRequestException('Poné un título (hasta 200 caracteres).');
    const category = this.categoria(datos.category);
    const perfil = await this.auth.getProfile(autor.uid, autor.email);

    const id = randomUUID();
    const filePath = `${CARPETA}/${proyecto.id}/${id}.${tipo.extension}`;
    // Sin token de descarga: el archivo no tiene URL pública, se baja por el backend.
    await getStorage(this.firebaseApp)
      .bucket()
      .file(filePath)
      .save(file.buffer, { contentType: tipo.contentType });

    try {
      const d = await this.documentos.save(
        this.documentos.create({
          id,
          projectId: proyecto.id,
          kind: 'archivo',
          title,
          category,
          contentHtml: null,
          filePath,
          fileName: nombre,
          fileType: tipo.contentType,
          fileSize: file.size,
          createdByUid: autor.uid,
          createdByName: perfil.name || autor.email,
          updatedByName: null,
        }),
      );
      return this.resumen(d, autor.uid, perfil.roles);
    } catch (error) {
      await this.borrarDeStorage(filePath);
      throw error;
    }
  }

  /** Título, categoría, proyecto y, en los de texto, el contenido. Cualquiera de los tres roles. */
  async editar(id: string, datos: DatosDocumento, autor: Autor) {
    const d = await this.cargar(id);
    const perfil = await this.auth.getProfile(autor.uid, autor.email);

    if (datos.title !== undefined) {
      const title = tituloValido(datos.title);
      if (!title)
        throw new BadRequestException('Poné un título (hasta 200 caracteres).');
      d.title = title;
    }
    if (datos.category !== undefined)
      d.category = this.categoria(datos.category);
    if (datos.projectId !== undefined && datos.projectId !== d.projectId) {
      if (d.kind === 'archivo') {
        throw new BadRequestException(
          'Un archivo no se puede pasar a otro proyecto: subilo de nuevo ahí.',
        );
      }
      d.projectId = (await this.proyectoValido(datos.projectId)).id;
    }
    if (datos.contentHtml !== undefined) {
      if (d.kind !== 'texto')
        throw new BadRequestException('Un archivo no tiene texto para editar.');
      const contenido = contenidoValido(datos.contentHtml);
      if ('error' in contenido) throw new BadRequestException(contenido.error);
      d.contentHtml = contenido.html;
    }
    d.updatedByName = perfil.name || autor.email;
    const guardado = await this.documentos.save(d);
    return {
      ...this.resumen(guardado, autor.uid, perfil.roles),
      contentHtml: guardado.contentHtml,
    };
  }

  /** Admin borra cualquiera; analista y QA, solo los que crearon. */
  async eliminar(id: string, autor: Autor) {
    const d = await this.cargar(id);
    const perfil = await this.auth.getProfile(autor.uid, autor.email);
    if (!this.puedeEliminar(d, autor.uid, perfil.roles)) {
      throw new ForbiddenException(
        'Solo quien lo subió o un admin puede eliminar este documento.',
      );
    }
    await this.documentos.delete({ id: d.id });
    if (d.filePath) await this.borrarDeStorage(d.filePath);
  }

  async archivo(id: string) {
    const d = await this.cargar(id);
    if (d.kind !== 'archivo' || !d.filePath) {
      throw new NotFoundException('Ese documento no tiene archivo.');
    }
    const [buffer] = await getStorage(this.firebaseApp)
      .bucket()
      .file(d.filePath)
      .download();
    return {
      buffer,
      nombre: d.fileName ?? `${d.title}.${d.filePath.split('.').pop()}`,
      tipo:
        d.fileType ??
        TIPO_POR_EXTENSION[d.filePath.split('.').pop() ?? ''] ??
        'application/octet-stream',
    };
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

  private categoria(valor: unknown) {
    const categoria = categoriaValida(valor);
    if (!categoria)
      throw new BadRequestException(
        'La categoría tiene que ser funcional, qa o general.',
      );
    return categoria;
  }

  private puedeEliminar(
    d: ProjectDocumentEntity,
    uid: string,
    roles: UserRole[],
  ) {
    return roles.includes(UserRole.ADMIN) || d.createdByUid === uid;
  }

  private resumen(
    d: ProjectDocumentEntity,
    uid: string,
    roles: UserRole[],
  ): ResumenDocumento {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { contentHtml, filePath, ...resto } = d;
    return { ...resto, puedeEliminar: this.puedeEliminar(d, uid, roles) };
  }

  private async borrarDeStorage(path: string) {
    try {
      await getStorage(this.firebaseApp)
        .bucket()
        .file(path)
        .delete({ ignoreNotFound: true });
    } catch {
      // Si no se pudo borrar, queda huérfano en Storage pero ya no se ve en ningún lado.
    }
  }
}
