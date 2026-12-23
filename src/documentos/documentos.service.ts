import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { In, Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service';
import {
  enviarAUnoPorUno,
  mailsDeColaborador,
  sinRepetir,
} from '../common/collaborator-emails';
import { ResendService } from '../common/resend.service';
import {
  ClientEntity,
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectDocumentEditEntity,
  ProjectDocumentEntity,
  ProjectDocumentShareEntity,
  ProjectEntity,
  UserRole,
  type CambioDocumento,
} from '../database/entities';
import { avisosDeEdicion, type Interesado } from './aviso-edicion';
import {
  correoDeDocumentoCompartido,
  correoDeDocumentoEditado,
} from './documento-compartido.template';
import {
  CARPETA_IMAGENES,
  MAXIMO_DESTINATARIOS,
  TAMANIO_MAXIMO_IMAGEN,
  contenidoValido,
  correoValido,
  nuevoTokenPublico,
  tipoDeImagen,
  tituloValido,
  tokenPublicoValido,
} from './documentos';

/**
 * Ven los documentos de todos los proyectos, y los escriben, borran y comparten. Los demás también
 * crean, pero solo en sus proyectos, y editan, comparten y borran solo los que crearon.
 */
export const EDITORES = [
  UserRole.ADMIN,
  UserRole.ANALISTA_FUNCIONAL,
  UserRole.QA_TESTER,
];
/** Leen los documentos de los proyectos donde están asignados y crean ahí los suyos. */
export const LECTORES = [UserRole.COLABORADOR, UserRole.PROJECT_MANAGER];
/** Entra a la sección solo para ver y editar los documentos que le compartieron. */
export const INVITADOS = [UserRole.CONTABLE];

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
  /** Lo ve porque se lo compartieron, no por su rol ni su proyecto. */
  compartidoConmigo: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
};

export type DetalleDocumento = ResumenDocumento & {
  contentHtml: string;
  publicToken: string | null;
};

/** Alguien registrado en el tracker a quien se le puede compartir un documento. */
export interface Destinatario {
  email: string;
  nombre: string;
  /** equipo: colaborador activo (lo puede editar). cliente: solo recibe el enlace. */
  tipo: 'equipo' | 'cliente';
}

/** Con quién está compartido un documento. */
export interface Acceso {
  id: string;
  email: string;
  nombre: string;
  puedeEditar: boolean;
  compartidoPor: string;
  fecha: Date;
}

export interface ResultadoCompartir {
  documento: DetalleDocumento;
  accesos: Acceso[];
  /** Correos a los que no se pudo mandar el mail (quedaron compartidos igual). */
  sinEnviar: string[];
}

/**
 * Qué ve alguien que no es editor: los documentos de sus proyectos y los que le compartieron
 * para editar (con su permiso). null = todo.
 */
interface Visibilidad {
  proyectos: Set<string>;
  compartidos: Set<string>;
  /** Los que creó: los ve y edita aunque ya no esté en el proyecto. */
  propios: Set<string>;
}

/** Una entrada del historial de un documento. */
export interface EdicionDocumento {
  id: string;
  quien: string;
  fecha: Date;
  /** Qué cambió; 'creado' es la creación del documento. */
  cambios: Array<CambioDocumento | 'creado'>;
}

/** Cuántas ediciones muestra el historial, de la más nueva a la más vieja. */
const MAXIMO_HISTORIAL = 100;

/** Lo único que ve quien abre el enlace público. */
export interface DocumentoPublico {
  /** Para que alguien con sesión pueda abrirlo en el tracker; sin sesión no da acceso a nada. */
  id: string;
  title: string;
  contentHtml: string;
  updatedAt: Date;
}

@Injectable()
export class DocumentosService {
  private readonly logger = new Logger(DocumentosService.name);

  constructor(
    @InjectRepository(ProjectDocumentEntity)
    private readonly documentos: Repository<ProjectDocumentEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    @InjectRepository(ProjectCollaboratorEntity)
    private readonly asignaciones: Repository<ProjectCollaboratorEntity>,
    @InjectRepository(ClientEntity)
    private readonly clientes: Repository<ClientEntity>,
    @InjectRepository(ProjectDocumentShareEntity)
    private readonly accesos: Repository<ProjectDocumentShareEntity>,
    @InjectRepository(ProjectDocumentEditEntity)
    private readonly ediciones: Repository<ProjectDocumentEditEntity>,
    private readonly auth: AuthService,
    private readonly correo: ResendService,
    private readonly config: ConfigService,
  ) {}

  async listar(autor: Autor, projectId?: string): Promise<ResumenDocumento[]> {
    const roles = await this.roles(autor);
    const visible = await this.visibilidad(autor, roles);
    if (!visible) {
      const lista = await this.documentos.find({
        where: projectId ? { projectId } : {},
        order: { updatedAt: 'DESC' },
      });
      return lista.map((d) => this.resumen(d, autor.uid, roles, visible));
    }
    const proyectos = projectId
      ? [projectId].filter((id) => visible.proyectos.has(id))
      : [...visible.proyectos];
    const condiciones: Array<Record<string, unknown>> = [];
    if (proyectos.length) condiciones.push({ projectId: In(proyectos) });
    const porId = new Set([...visible.compartidos, ...visible.propios]);
    if (porId.size) {
      condiciones.push({
        id: In([...porId]),
        ...(projectId ? { projectId } : {}),
      });
    }
    if (condiciones.length === 0) return [];
    const lista = await this.documentos.find({
      where: condiciones,
      order: { updatedAt: 'DESC' },
    });
    return lista.map((d) => this.resumen(d, autor.uid, roles, visible));
  }

  /**
   * De estos documentos, los que puede leer, con las mismas reglas que la sección (para mostrarlos
   * vinculados a una tarea). Los que no existen o no ve no vuelven.
   */
  async legibles(
    ids: string[],
    autor: Autor,
  ): Promise<Map<string, ResumenDocumento>> {
    const resultado = new Map<string, ResumenDocumento>();
    const unicos = [...new Set(ids.filter(Boolean))];
    if (unicos.length === 0) return resultado;
    const [lista, roles] = await Promise.all([
      this.documentos.find({ where: { id: In(unicos) } }),
      this.roles(autor),
    ]);
    if (lista.length === 0) return resultado;
    const visible = await this.visibilidad(autor, roles);
    for (const d of lista) {
      const loVe =
        !visible ||
        visible.proyectos.has(d.projectId) ||
        visible.compartidos.has(d.id) ||
        visible.propios.has(d.id);
      if (loVe) resultado.set(d.id, this.resumen(d, autor.uid, roles, visible));
    }
    return resultado;
  }

  async detalle(id: string, autor: Autor): Promise<DetalleDocumento> {
    const { d, roles, visible } = await this.paraLeer(id, autor);
    return this.conContenido(d, autor.uid, roles, visible);
  }

  async crear(datos: DatosDocumento, autor: Autor): Promise<DetalleDocumento> {
    const proyecto = await this.proyectoValido(datos.projectId);
    const roles = await this.roles(autor);
    const visible = await this.visibilidad(autor, roles);
    if (visible && !visible.proyectos.has(proyecto.id)) {
      throw new ForbiddenException(
        'Solo podés crear documentos en los proyectos donde trabajás.',
      );
    }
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
    if (visible) visible.propios.add(d.id);
    return this.conContenido(d, autor.uid, perfil.roles, visible);
  }

  /**
   * Título y contenido: los editores y quien lo recibió compartido para editar. Cambiar de
   * proyecto, solo los editores.
   */
  async editar(
    id: string,
    datos: DatosDocumento,
    autor: Autor,
  ): Promise<DetalleDocumento> {
    const { d, roles, visible } = await this.paraEditar(id, autor);
    const perfil = await this.auth.getProfile(autor.uid, autor.email);
    const antes = {
      title: d.title,
      contentHtml: d.contentHtml,
      projectId: d.projectId,
    };

    if (datos.title !== undefined) d.title = this.titulo(datos.title);
    if (datos.projectId !== undefined && datos.projectId !== d.projectId) {
      if (!esEditor(roles)) {
        throw new ForbiddenException(
          'Solo admin, analistas funcionales y QA mueven documentos de proyecto.',
        );
      }
      d.projectId = (await this.proyectoValido(datos.projectId)).id;
    }
    if (datos.contentHtml !== undefined) {
      const contenido = contenidoValido(datos.contentHtml);
      if ('error' in contenido) throw new BadRequestException(contenido.error);
      d.contentHtml = contenido.html;
    }
    d.updatedByName = perfil.name || autor.email;
    const guardado = await this.documentos.save(d);
    const cambios: CambioDocumento[] = [];
    if (guardado.title !== antes.title) cambios.push('titulo');
    if (guardado.contentHtml !== antes.contentHtml) cambios.push('contenido');
    if (guardado.projectId !== antes.projectId) cambios.push('proyecto');
    if (cambios.length)
      await this.anotarEdicion(guardado.id, autor, d.updatedByName, cambios);
    // Solo cuenta como edición si cambió el título o el contenido (mover de proyecto no avisa).
    // El aviso no frena la respuesta: si falla, el documento ya quedó guardado.
    if (
      guardado.title !== antes.title ||
      guardado.contentHtml !== antes.contentHtml
    ) {
      void this.avisarEdicion(guardado, autor, d.updatedByName);
    }
    return this.conContenido(guardado, autor.uid, roles, visible);
  }

  /** Guarda la edición en el historial. Si falla (por ejemplo, sin la migración), no frena el guardado. */
  private async anotarEdicion(
    documentId: string,
    autor: Autor,
    quien: string,
    cambios: CambioDocumento[],
  ): Promise<void> {
    try {
      await this.ediciones.insert({
        id: randomUUID(),
        documentId,
        userId: autor.uid,
        userName: quien,
        changes: cambios,
      });
    } catch (e) {
      this.logger.warn(
        `No se pudo anotar la edición del documento ${documentId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Historial de ediciones, de la más nueva a la más vieja, con la creación al final. Los
   * documentos editados antes de que existiera el historial muestran al menos la última edición.
   */
  async historial(id: string, autor: Autor): Promise<EdicionDocumento[]> {
    const { d } = await this.paraLeer(id, autor);
    let filas: ProjectDocumentEditEntity[] = [];
    try {
      filas = await this.ediciones.find({
        where: { documentId: d.id },
        order: { createdAt: 'DESC' },
        take: MAXIMO_HISTORIAL,
      });
    } catch (e) {
      this.logger.warn(
        `No se pudo leer el historial del documento ${d.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const lista: EdicionDocumento[] = filas.map((f) => ({
      id: f.id,
      quien: f.userName,
      fecha: f.createdAt,
      cambios: f.changes,
    }));
    const editadoDespues =
      d.updatedByName && d.updatedAt.getTime() - d.createdAt.getTime() > 1000;
    if (lista.length === 0 && editadoDespues) {
      lista.push({
        id: `${d.id}-ultima`,
        quien: d.updatedByName as string,
        fecha: d.updatedAt,
        cambios: [],
      });
    }
    if (lista.length < MAXIMO_HISTORIAL) {
      lista.push({
        id: `${d.id}-creado`,
        quien: d.createdByName,
        fecha: d.createdAt,
        cambios: ['creado'],
      });
    }
    return lista;
  }

  /** Avisa por mail al creador y a los compartidos que alguien editó el documento. */
  private async avisarEdicion(
    d: ProjectDocumentEntity,
    autor: Autor,
    quien: string,
  ): Promise<void> {
    try {
      const accesos = await this.accesos.find({ where: { documentId: d.id } });
      const uids = [
        ...new Set(
          [d.createdByUid, ...accesos.map((a) => a.userId)].filter(
            (uid): uid is string => !!uid,
          ),
        ),
      ];
      const equipo = uids.length
        ? await this.colaboradores.find({ where: { userId: In(uids) } })
        : [];
      const mailsDe = (uid: string | null) => {
        const c = uid ? equipo.find((e) => e.userId === uid) : undefined;
        return c ? mailsDeColaborador(c) : [];
      };
      const interesados: Interesado[] = [
        {
          uid: d.createdByUid,
          mails: mailsDe(d.createdByUid),
          puedeEditar: true,
        },
        ...accesos.map((a) => ({
          uid: a.userId,
          // Del equipo: a sus mails (empresa y, si aplica, personal). Si no, al correo compartido.
          mails: a.canEdit ? [a.email, ...mailsDe(a.userId)] : [a.email],
          puedeEditar: a.canEdit,
        })),
      ];
      const avisos = avisosDeEdicion({
        interesados,
        editor: { uid: autor.uid, email: autor.email ?? '' },
        hayEnlacePublico: !!d.publicToken,
      });
      for (const puedeEditar of [true, false]) {
        const grupos = avisos
          .filter((a) => a.puedeEditar === puedeEditar)
          .map((a) => a.to);
        if (!grupos.length) continue;
        await enviarAUnoPorUno(this.correo, grupos, {
          subject: `${quien} editó «${d.title}»`,
          html: correoDeDocumentoEditado({
            quien,
            titulo: d.title,
            puedeEditar,
            enlace: puedeEditar
              ? `${this.urlFrontend()}/documentos/${d.id}`
              : `${this.urlFrontend()}/d/${d.publicToken}`,
          }),
        });
      }
    } catch (error) {
      this.logger.error(
        `No se pudo avisar la edición del documento ${d.id}: ${(error as Error).message}`,
      );
    }
  }

  /** Activa el enlace público. Si ya estaba, devuelve el mismo. */
  async compartir(id: string, autor: Autor): Promise<DetalleDocumento> {
    const { d, roles, visible } = await this.paraEditar(id, autor);
    await this.asegurarEnlace(d);
    return this.conContenido(d, autor.uid, roles, visible);
  }

  /** Desactiva el enlace: el que se había pasado deja de andar para siempre. */
  async dejarDeCompartir(id: string, autor: Autor): Promise<DetalleDocumento> {
    const { d, roles, visible } = await this.paraEditar(id, autor);
    if (d.publicToken) {
      d.publicToken = null;
      await this.documentos.update({ id: d.id }, { publicToken: null });
    }
    return this.conContenido(d, autor.uid, roles, visible);
  }

  /**
   * La gente registrada en el tracker a quien se le puede compartir: colaboradores activos
   * (equipo) y clientes con acceso. Solo para quien puede compartir ese documento.
   */
  async destinatarios(id: string, autor: Autor): Promise<Destinatario[]> {
    await this.paraEditar(id, autor);
    const [equipo, clientes] = await Promise.all([
      this.colaboradores.find({ where: { active: true } }),
      this.clientes.find(),
    ]);
    const porEmail = new Map<string, Destinatario>();
    for (const c of equipo) {
      const email = c.userId ? correoValido(c.workEmail) : null;
      if (email) porEmail.set(email, { email, nombre: c.name, tipo: 'equipo' });
    }
    for (const c of clientes) {
      const email = c.userId ? correoValido(c.email) : null;
      if (email && !porEmail.has(email)) {
        porEmail.set(email, { email, nombre: c.name, tipo: 'cliente' });
      }
    }
    porEmail.delete(autor.email.toLowerCase());
    return [...porEmail.values()].sort((a, b) =>
      a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }),
    );
  }

  async accesosDe(id: string, autor: Autor): Promise<Acceso[]> {
    await this.paraEditar(id, autor);
    return this.listarAccesos(id);
  }

  /**
   * Comparte el documento con una o más direcciones: activa el enlace público si no estaba y le
   * manda a cada una un mail con el enlace. Quien es del equipo (colaborador activo del tracker)
   * además lo puede editar desde el tracker; clientes y correos de afuera, solo verlo.
   */
  async compartirCon(
    id: string,
    datos: { emails?: unknown; mensaje?: unknown },
    autor: Autor,
  ): Promise<ResultadoCompartir> {
    const { d, roles, visible } = await this.paraEditar(id, autor);
    const emails = this.correos(datos.emails);
    const mensaje =
      typeof datos.mensaje === 'string'
        ? datos.mensaje.trim().slice(0, 1000)
        : '';
    const perfil = await this.auth.getProfile(autor.uid, autor.email);
    const quien = perfil.name || autor.email;

    await this.asegurarEnlace(d);
    const registrados = await this.registrados(emails);
    const sinEnviar: string[] = [];
    // A alguien del equipo le llega a sus dos mails (empresa y personal). Si se eligieron los
    // dos mails de la misma persona, el aviso sale una sola vez.
    const yaAvisados = new Set<string>();
    for (const email of emails) {
      const r = registrados.get(email);
      const puedeEditar = r?.tipo === 'equipo';
      const existente = await this.accesos.findOneBy({
        documentId: d.id,
        email,
      });
      await this.accesos.save(
        this.accesos.create({
          id: existente?.id ?? randomUUID(),
          documentId: d.id,
          email,
          userId: r?.uid ?? null,
          name: r?.nombre ?? '',
          // Si ya lo podía editar, sigue pudiendo.
          canEdit: puedeEditar || !!existente?.canEdit,
          sharedByName: quien,
        }),
      );
      const para = puedeEditar
        ? sinRepetir([email, ...(r?.mails ?? [])]).filter(
            (m) => !yaAvisados.has(m.toLowerCase()),
          )
        : [email];
      if (para.length === 0) continue;
      para.forEach((m) => yaAvisados.add(m.toLowerCase()));
      const enviado = await this.correo.send({
        to: para,
        subject: `${quien} te compartió «${d.title}»`,
        html: correoDeDocumentoCompartido({
          quien,
          titulo: d.title,
          mensaje,
          enlacePublico: `${this.urlFrontend()}/d/${d.publicToken}`,
          enlaceTracker: puedeEditar
            ? `${this.urlFrontend()}/documentos/${d.id}?editar=1`
            : undefined,
        }),
      });
      if (!enviado) sinEnviar.push(email);
    }
    return {
      documento: this.conContenido(d, autor.uid, roles, visible),
      accesos: await this.listarAccesos(d.id),
      sinEnviar,
    };
  }

  /**
   * Le saca a alguien el permiso de editar desde el tracker. El enlace público que recibió
   * sigue andando hasta que se desactive el enlace.
   */
  async quitarAcceso(
    id: string,
    accesoId: string,
    autor: Autor,
  ): Promise<Acceso[]> {
    await this.paraEditar(id, autor);
    await this.accesos.delete({ id: accesoId, documentId: id });
    return this.listarAccesos(id);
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
      id: d.id,
      title: d.title,
      contentHtml: d.contentHtml,
      updatedAt: d.updatedAt,
    };
  }

  /** Admin borra cualquiera; el resto, solo los que crearon. */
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
    autor: Autor,
  ): Promise<{ url: string }> {
    const roles = await this.roles(autor);
    const visible = await this.visibilidad(autor, roles);
    if (
      visible &&
      visible.compartidos.size === 0 &&
      visible.proyectos.size === 0 &&
      visible.propios.size === 0
    ) {
      throw new ForbiddenException('No podés editar documentos.');
    }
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

  /** Qué documentos ve quien no es editor. null = todos. */
  private async visibilidad(
    autor: Autor,
    roles: UserRole[],
  ): Promise<Visibilidad | null> {
    if (esEditor(roles)) return null;
    const proyectos = new Set<string>();
    // Contable, solo, no ve los de ningún proyecto: solo los que le compartieron.
    if (roles.some((r) => LECTORES.includes(r))) {
      const colaborador = await this.colaboradores.findOneBy({
        userId: autor.uid,
      });
      if (colaborador) {
        const asignaciones = await this.asignaciones.find({
          where: { collaboratorId: colaborador.id },
        });
        asignaciones.forEach((a) => proyectos.add(a.projectId));
      }
    }
    const condiciones: Array<Record<string, unknown>> = [
      { userId: autor.uid, canEdit: true },
    ];
    if (autor.email) {
      condiciones.push({ email: autor.email.toLowerCase(), canEdit: true });
    }
    const compartidos = await this.accesos
      .find({ where: condiciones })
      .catch((e: unknown): ProjectDocumentShareEntity[] => {
        // Si todavía no se corrió la migración de los compartidos, la sección sigue andando.
        if ((e as { code?: string })?.code === '42P01') return [];
        throw e;
      });
    const propios = await this.documentos.find({
      where: { createdByUid: autor.uid },
      select: { id: true },
    });
    return {
      proyectos,
      compartidos: new Set(compartidos.map((a) => a.documentId)),
      propios: new Set(propios.map((d) => d.id)),
    };
  }

  private async paraLeer(id: string, autor: Autor) {
    const roles = await this.roles(autor);
    const d = await this.cargar(id);
    const visible = await this.visibilidad(autor, roles);
    if (
      visible &&
      !visible.proyectos.has(d.projectId) &&
      !visible.compartidos.has(d.id) &&
      !visible.propios.has(d.id)
    ) {
      throw new NotFoundException('No encontramos ese documento.');
    }
    return { d, roles, visible };
  }

  private async paraEditar(id: string, autor: Autor) {
    const leido = await this.paraLeer(id, autor);
    if (!this.puedeEditar(leido.d, leido.roles, leido.visible)) {
      throw new ForbiddenException('Solo podés leer este documento.');
    }
    return leido;
  }

  private puedeEditar(
    d: ProjectDocumentEntity,
    roles: UserRole[],
    visible: Visibilidad | null,
  ) {
    return (
      esEditor(roles) ||
      !!visible?.compartidos.has(d.id) ||
      !!visible?.propios.has(d.id)
    );
  }

  private async asegurarEnlace(d: ProjectDocumentEntity) {
    if (d.publicToken) return;
    d.publicToken = nuevoTokenPublico();
    // update y no save: compartir no cuenta como una edición del documento.
    await this.documentos.update({ id: d.id }, { publicToken: d.publicToken });
  }

  private correos(valor: unknown): string[] {
    const lista = Array.isArray(valor) ? valor : [];
    const emails = [...new Set(lista.map((e) => correoValido(e)))];
    if (emails.some((e) => !e)) {
      throw new BadRequestException('Hay un correo que no es válido.');
    }
    if (emails.length === 0) {
      throw new BadRequestException('Agregá al menos una persona o un correo.');
    }
    if (emails.length > MAXIMO_DESTINATARIOS) {
      throw new BadRequestException(
        `Podés compartirlo con hasta ${MAXIMO_DESTINATARIOS} personas a la vez.`,
      );
    }
    return emails as string[];
  }

  /** Los correos que son de alguien del tracker, con su uid y si es del equipo o cliente. */
  private async registrados(emails: string[]) {
    const resultado = new Map<
      string,
      {
        uid: string;
        nombre: string;
        tipo: 'equipo' | 'cliente';
        mails?: string[];
      }
    >();
    const [equipo, clientes] = await Promise.all([
      this.colaboradores.find({ where: { active: true } }),
      this.clientes.find(),
    ]);
    for (const c of clientes) {
      const email = correoValido(c.email);
      if (c.userId && email && emails.includes(email)) {
        resultado.set(email, {
          uid: c.userId,
          nombre: c.name,
          tipo: 'cliente',
        });
      }
    }
    // Si un correo es a la vez de un colaborador y de un cliente, manda el colaborador.
    for (const c of equipo) {
      for (const valor of [c.workEmail, c.personalEmail]) {
        const email = correoValido(valor);
        if (c.userId && email && emails.includes(email)) {
          resultado.set(email, {
            uid: c.userId,
            nombre: c.name,
            tipo: 'equipo',
            mails: mailsDeColaborador(c),
          });
        }
      }
    }
    return resultado;
  }

  private async listarAccesos(documentId: string): Promise<Acceso[]> {
    const lista = await this.accesos.find({
      where: { documentId },
      order: { createdAt: 'ASC' },
    });
    return lista.map((a) => ({
      id: a.id,
      email: a.email,
      nombre: a.name,
      puedeEditar: a.canEdit,
      compartidoPor: a.sharedByName,
      fecha: a.updatedAt,
    }));
  }

  private urlFrontend() {
    return (
      this.config.get<string>('FRONTEND_PUBLIC_URL') ||
      'https://tracker.capasso.tech'
    ).replace(/\/+$/, '');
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
    return roles.includes(UserRole.ADMIN) || d.createdByUid === uid;
  }

  private resumen(
    d: ProjectDocumentEntity,
    uid: string,
    roles: UserRole[],
    visible: Visibilidad | null,
  ): ResumenDocumento {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { contentHtml, publicToken, ...resto } = d;
    return {
      ...resto,
      compartido: !!publicToken,
      compartidoConmigo:
        !!visible &&
        visible.compartidos.has(d.id) &&
        !visible.proyectos.has(d.projectId) &&
        !visible.propios.has(d.id),
      puedeEditar: this.puedeEditar(d, roles, visible),
      puedeEliminar: this.puedeEliminar(d, uid, roles),
    };
  }

  private conContenido(
    d: ProjectDocumentEntity,
    uid: string,
    roles: UserRole[],
    visible: Visibilidad | null,
  ): DetalleDocumento {
    const resumen = this.resumen(d, uid, roles, visible);
    return {
      ...resumen,
      contentHtml: d.contentHtml,
      // El enlace lo ve y lo maneja solo quien puede compartir.
      publicToken: resumen.puedeEditar ? d.publicToken : null,
    };
  }
}
