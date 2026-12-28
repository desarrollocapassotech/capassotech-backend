import { BadRequestException } from '@nestjs/common';
import { McpTareasService } from './mcp-tareas.service';
import { hoyArgentina } from './mcp';

// El servicio real arrastra Firebase (módulos ES que Jest no carga); acá se le pasa uno falso.
jest.mock('../ticketera/ticketera.service', () => ({
  TicketeraService: class {},
}));

const sprints = [
  { id: 's1', nombre: 'BMK Sprint 1', estado: 'cerrado' },
  { id: 's2', nombre: 'BMK Sprint 2', estado: 'activo' },
  { id: 's3', nombre: 'BMK Sprint 3', estado: 'planificado' },
].map((s) => ({ objetivo: '', inicio: null, fin: null, ...s }));

const autor = { uid: 'u1', email: 'a@b.com' };

jest.mock('../documentos/documentos.service', () => ({
  DocumentosService: class {},
}));

jest.mock('../ticketera/extras.service', () => ({
  ExtrasService: class {},
}));

jest.mock('../time-entries/time-entries.service', () => ({
  TimeEntriesService: class {},
}));

function armar(proyectos: Set<string> | null = null) {
  const acceso = { proyectos, colaboradorId: 'c1' };
  const adjunto = (id: string, fileName: string, contentType: string) => ({
    id,
    fileName,
    contentType,
    sizeBytes: 10,
  });
  const ticketera = {
    acceso: jest.fn().mockResolvedValue(acceso),
    detalle: jest.fn().mockResolvedValue({
      documentosLista: [
        { id: 'v1', documentId: 'd1', title: 'Especificación' },
      ],
      adjuntosLista: [
        adjunto('a1', 'captura.png', 'image/png'),
        adjunto('a2', 'manual.pdf', 'application/pdf'),
      ],
    }),
    archivo: jest.fn().mockResolvedValue({ buffer: Buffer.from('img') }),
    vincularDocumento: jest.fn(),
    puedeVer: jest.fn().mockReturnValue(true),
    puedeCompletarSprint: jest.fn().mockReturnValue(true),
    asignables: jest.fn().mockResolvedValue([
      { id: 'c1', nombre: 'Ana', enProyecto: true },
      { id: 'c2', nombre: 'Beto', enProyecto: false },
    ]),
  };
  const documentos = {
    detalle: jest.fn().mockResolvedValue({
      title: 'Especificación',
      contentHtml: '<p>' + 'a'.repeat(13000) + '</p>',
    }),
    crear: jest.fn().mockResolvedValue({ id: 'd9', title: 'Notas' }),
  };
  const extras = {
    deLaTarea: jest.fn().mockResolvedValue({
      criterios: [
        { texto: 'uno', hecho: true },
        { texto: 'dos', hecho: false },
      ],
    }),
    guardarCriterios: jest.fn(),
    bloquear: jest.fn(),
  };
  const horas = { create: jest.fn() };
  const tablero = {
    columnas: jest
      .fn()
      .mockResolvedValue([{ nombre: 'Por hacer', categoria: 'por_hacer' }]),
    sprints: jest.fn().mockResolvedValue(sprints),
    iniciarSprint: jest.fn().mockResolvedValue(sprints[2]),
    completarSprint: jest.fn().mockResolvedValue({
      sprint: sprints[1],
      terminadas: 2,
      movidas: 1,
    }),
    nombresDeColumnas: jest.fn().mockResolvedValue(new Map()),
  };
  const qb = {
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([]),
  };
  const svc = new McpTareasService(
    ticketera as never,
    tablero as never,
    {
      createQueryBuilder: () => qb,
      findOneBy: jest
        .fn()
        .mockResolvedValue({ id: 't1', codigo: 'BMK-1', projectId: 'p1' }),
    } as never,
    {
      find: jest
        .fn()
        .mockResolvedValue([{ id: 'p1', name: 'Bambuk', ticketKey: 'BMK' }]),
    } as never,
    { find: jest.fn().mockResolvedValue([]) } as never,
    documentos as never,
    extras as never,
    horas as never,
  );
  const condiciones = () =>
    qb.andWhere.mock.calls.map((c: unknown[]) => String(c[0])).join(' | ');
  return { svc, tablero, ticketera, documentos, extras, horas, condiciones };
}

describe('MCP: filtros de buscar', () => {
  it('filtra vencidas, sin asignar, prioridad y backlog', async () => {
    const { svc, condiciones } = armar();
    await svc.buscar(
      { vencidas: true, responsable: '', prioridad: 'alta', sprint: 'backlog' },
      autor,
    );
    expect(condiciones()).toContain('t.due_date < :hoy');
    expect(condiciones()).toContain('t.assignee_id IS NULL');
    expect(condiciones()).toContain('t.priority = :prioridad');
    expect(condiciones()).toContain('t.sprint_id IS NULL');
  });

  it('busca el texto también en la descripción', async () => {
    const { svc, condiciones } = armar();
    await svc.buscar({ texto: 'login' }, autor);
    expect(condiciones()).toContain('t.description_html');
  });

  it('el nombre de un sprint necesita proyecto', async () => {
    const { svc } = armar();
    await expect(svc.buscar({ sprint: 'Sprint 2' }, autor)).rejects.toThrow(
      'indicá el proyecto',
    );
  });

  it('calcula hoy con la hora de Argentina', () => {
    expect(hoyArgentina(new Date('2026-03-02T01:00:00Z'))).toBe('2026-03-01');
  });
});

describe('MCP: tablero y sprints', () => {
  it('muestra columnas, sprints abiertos y personas', async () => {
    const { svc } = armar();
    const r = await svc.verTablero({ proyecto: 'BMK' }, autor);
    expect(r).toContain('Columnas: Por hacer [por_hacer]');
    expect(r).toContain('BMK Sprint 2 (activo)');
    expect(r).not.toContain('BMK Sprint 1');
    expect(r).toContain('Del proyecto: Ana');
    expect(r).toContain('Otras personas: Beto');
    expect(r).not.toContain('@');
  });

  it('completa el sprint activo y pasa lo pendiente al elegido', async () => {
    const { svc, tablero } = armar();
    const r = await svc.sprint(
      { proyecto: 'BMK', accion: 'completar', moverA: 'Sprint 3' },
      autor,
    );
    expect(tablero.completarSprint).toHaveBeenCalledWith(
      's2',
      's3',
      expect.any(Function),
      expect.any(Function),
      undefined,
    );
    expect(r).toContain('2 terminadas, 1 pasaron a Sprint 3');
  });

  it('inicia un sprint por nombre y rechaza uno ambiguo', async () => {
    const { svc, tablero } = armar();
    await svc.sprint(
      { proyecto: 'BMK', accion: 'iniciar', sprint: 'sprint 3' },
      autor,
    );
    expect(tablero.iniciarSprint).toHaveBeenCalledWith(
      's3',
      expect.anything(),
      expect.any(Function),
    );
    await expect(
      svc.sprint(
        { proyecto: 'BMK', accion: 'iniciar', sprint: 'sprint' },
        autor,
      ),
    ).rejects.toThrow('No hay un único sprint');
  });
});

describe('MCP: documentos y adjuntos', () => {
  it('lee un documento largo en tramos', async () => {
    const { svc } = armar();
    const r = await svc.leer({ tarea: 'BMK-1', nombre: 'especific' }, autor);
    expect(r.texto).toContain('(sigue: desde=12000)');
  });

  it('devuelve las imágenes y avisa lo que no puede leer', async () => {
    const { svc, ticketera } = armar();
    const imagen = await svc.leer(
      { tarea: 'BMK-1', nombre: 'captura.png' },
      autor,
    );
    expect(imagen.imagen?.mimeType).toBe('image/png');
    const pdf = await svc.leer({ tarea: 'BMK-1', nombre: 'manual' }, autor);
    expect(pdf.error).toBe(true);
    expect(ticketera.archivo).toHaveBeenCalledTimes(1);
  });

  it('crea el documento en el proyecto de la tarea y lo vincula', async () => {
    const { svc, documentos, ticketera } = armar();
    await svc.documento(
      { tarea: 'BMK-1', accion: 'crear', titulo: 'Notas', contenido: 'hola' },
      autor,
    );
    expect(documentos.crear).toHaveBeenCalledWith(
      { projectId: 'p1', title: 'Notas', contentHtml: '<p>hola</p>' },
      autor,
    );
    expect(ticketera.vincularDocumento).toHaveBeenCalledWith(
      't1',
      { documentId: 'd9' },
      autor,
    );
  });
});

describe('MCP: criterios y dependencias', () => {
  it('marca un criterio sin perder los ya cumplidos', async () => {
    const { svc, extras } = armar();
    const r = await svc.actualizar({ tarea: 'BMK-1', marcar: [2] }, autor);
    expect(extras.guardarCriterios).toHaveBeenCalledWith(
      't1',
      [
        { texto: 'uno', hecho: true },
        { texto: 'dos', hecho: true },
      ],
      autor,
    );
    expect(r).toBe('BMK-1: actualizada.');
  });

  it('rechaza un número de criterio que no existe', async () => {
    const { svc } = armar();
    await expect(
      svc.actualizar({ tarea: 'BMK-1', marcar: [5] }, autor),
    ).rejects.toThrow('No hay un criterio 5');
  });

  it('suma dependencias', async () => {
    const { svc, extras } = armar();
    await svc.actualizar({ tarea: 'BMK-1', bloqueadaPor: ['BMK-2'] }, autor);
    expect(extras.bloquear).toHaveBeenCalledWith(
      't1',
      'BMK-2',
      'bloqueada_por',
      autor,
    );
  });
});

describe('MCP: crear con etiquetas', () => {
  it('si fallan las etiquetas, avisa que la tarea ya se creó', async () => {
    const { svc, ticketera, extras } = armar();
    Object.assign(ticketera, {
      crear: jest.fn().mockResolvedValue({
        id: 't9',
        codigo: 'BMK-9',
        type: 'desarrollo',
        title: 'Nueva',
      }),
    });
    Object.assign(extras, {
      guardarEtiquetas: jest
        .fn()
        .mockRejectedValue(new BadRequestException('falta la migración')),
    });
    const r = await svc.crear(
      { proyecto: 'BMK', tareas: [{ titulo: 'Nueva', etiquetas: ['api'] }] },
      autor,
    );
    expect(r.error).toBe(true);
    expect(r.texto).toContain('BMK-9');
  });
});

describe('MCP: horas propias', () => {
  const pedido = { tarea: 'BMK-1', horas: 2, tipoHora: 'feature' };

  it('no carga nada sin confirmar', async () => {
    const { svc, horas } = armar();
    const r = await svc.horas(pedido, autor);
    expect(r).toContain('Todavía no se cargó nada');
    expect(horas.create).not.toHaveBeenCalled();
  });

  it('carga a nombre propio y sin privilegios', async () => {
    const { svc, horas } = armar();
    await svc.horas(
      { ...pedido, fecha: '2026-03-02', confirmar: true, colaboradorId: 'c2' },
      autor,
    );
    expect(horas.create).toHaveBeenCalledWith(
      expect.objectContaining({ colaboradorId: 'c1', date: '2026-03-02' }),
      { uid: 'u1', roles: [] },
    );
  });

  it('rechaza horas, tipo o fecha que no sirven', async () => {
    const { svc } = armar();
    await expect(svc.horas({ ...pedido, horas: 30 }, autor)).rejects.toThrow(
      'entre 0 y 24',
    );
    await expect(
      svc.horas({ ...pedido, tipoHora: 'otra' }, autor),
    ).rejects.toThrow('tipoHora');
    await expect(
      svc.horas({ ...pedido, fecha: '2026-02-30' }, autor),
    ).rejects.toThrow('AAAA-MM-DD');
  });
});
