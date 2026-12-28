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

function armar(proyectos: Set<string> | null = null) {
  const acceso = { proyectos, colaboradorId: 'c1' };
  const ticketera = {
    acceso: jest.fn().mockResolvedValue(acceso),
    puedeVer: jest.fn().mockReturnValue(true),
    puedeCompletarSprint: jest.fn().mockReturnValue(true),
    asignables: jest.fn().mockResolvedValue([
      { id: 'c1', nombre: 'Ana', enProyecto: true },
      { id: 'c2', nombre: 'Beto', enProyecto: false },
    ]),
  };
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
    { createQueryBuilder: () => qb } as never,
    {
      find: jest
        .fn()
        .mockResolvedValue([{ id: 'p1', name: 'Bambuk', ticketKey: 'BMK' }]),
    } as never,
    { find: jest.fn().mockResolvedValue([]) } as never,
  );
  const condiciones = () =>
    qb.andWhere.mock.calls.map((c: unknown[]) => String(c[0])).join(' | ');
  return { svc, tablero, condiciones };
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
