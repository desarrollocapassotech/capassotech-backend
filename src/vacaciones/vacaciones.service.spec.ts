import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FindOperator, Repository } from 'typeorm';
import { ResendService } from '../common/resend.service';
import {
  ClientFunctionalAnalystEntity,
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectCollaboratorRole,
  ProjectEntity,
  UserRole,
  VacationEntity,
} from '../database/entities';
import { diaDeVuelta, diasHabiles, esFechaValida } from './vacaciones.fechas';
import { VacacionesService } from './vacaciones.service';

// Repositorio en memoria con los operadores que usa el servicio.
type Fila = Record<string, unknown>;
function cumple(fila: Fila, where: Fila): boolean {
  return Object.entries(where).every(([campo, condicion]) => {
    const valor = fila[campo];
    if (condicion instanceof FindOperator) {
      const esperado = condicion.value as unknown;
      switch (condicion.type) {
        case 'in':
          return (esperado as unknown[]).includes(valor);
        case 'moreThanOrEqual':
          return (valor as string) >= (esperado as string);
        case 'lessThanOrEqual':
          return (valor as string) <= (esperado as string);
        case 'isNull':
          return valor === null || valor === undefined;
        default:
          throw new Error(`operador sin soporte: ${condicion.type}`);
      }
    }
    return valor === condicion;
  });
}
function repo<T extends Fila>(filas: T[]) {
  const filtrar = (where?: Fila | Fila[]) =>
    !where
      ? filas
      : filas.filter((f) =>
          Array.isArray(where)
            ? where.some((w) => cumple(f, w))
            : cumple(f, where),
        );
  let siguiente = 1;
  return {
    filas,
    find: jest.fn(async (opciones?: { where?: Fila | Fila[] }) =>
      filtrar(opciones?.where),
    ),
    findOneBy: jest.fn(async (where: Fila) => filtrar(where)[0] ?? null),
    create: (datos: Partial<T>) => ({ ...datos }) as T,
    save: jest.fn(async (fila: T) => {
      const guardada = { id: `v${siguiente++}`, ...fila };
      filas.push(guardada);
      return guardada;
    }),
    update: jest.fn(async (where: Fila, cambios: Partial<T>) => {
      const afectadas = filtrar(where);
      afectadas.forEach((f) => Object.assign(f, cambios));
      return { affected: afectadas.length };
    }),
    delete: jest.fn(async (where: Fila) => {
      const borrar = new Set(filtrar(where));
      filas.splice(0, filas.length, ...filas.filter((f) => !borrar.has(f)));
    }),
  };
}

const colaborador = (id: string, extra: Partial<CollaboratorEntity> = {}) =>
  ({
    id,
    userId: `uid-${id}`,
    name: id[0].toUpperCase() + id.slice(1),
    active: true,
    roles: [UserRole.COLABORADOR],
    workEmail: `${id}@capassotech.com`,
    personalEmail: null,
    ...extra,
  }) as CollaboratorEntity;

const asignacion = (
  projectId: string,
  collaboratorId: string,
  role = ProjectCollaboratorRole.TEAM_MEMBER,
) => ({ projectId, collaboratorId, role }) as ProjectCollaboratorEntity;

// Lunes 21/12/2026 12:00 en Argentina.
const NOW = new Date('2026-12-21T15:00:00Z');
const enDias = (dias: number) => new Date(NOW.getTime() + dias * 86_400_000);

function setup(
  env: Record<string, string> = { VACATION_EMAILS_ENABLED: 'true' },
) {
  const colaboradores = [
    colaborador('ana'),
    colaborador('beto'),
    colaborador('caro', { roles: [UserRole.PROJECT_MANAGER] }),
    colaborador('dani', { roles: [UserRole.ANALISTA_FUNCIONAL] }),
    colaborador('eze', { active: false }),
    colaborador('fede'),
    colaborador('admin', { roles: [UserRole.ADMIN] }),
  ];
  const proyectos = [
    { id: 'p1', name: 'Vialto', active: true, clientId: null },
    { id: 'p2', name: 'Portal Andretich', active: true, clientId: 'andretich' },
    { id: 'p3', name: 'Viejo', active: false, clientId: null },
  ] as ProjectEntity[];
  const asignaciones = [
    asignacion('p1', 'ana'),
    asignacion('p1', 'beto'),
    asignacion('p1', 'caro', ProjectCollaboratorRole.MANAGER),
    asignacion('p2', 'ana'),
    asignacion('p2', 'caro', ProjectCollaboratorRole.MANAGER),
    asignacion('p1', 'eze'),
    asignacion('p3', 'ana'),
    asignacion('p3', 'fede'),
  ];
  const analistas = [
    { clientId: 'andretich', collaboratorId: 'dani' },
  ] as ClientFunctionalAnalystEntity[];

  const vacaciones = repo<VacationEntity & Fila>([]);
  const resend = { send: jest.fn().mockResolvedValue(true) };
  const service = new VacacionesService(
    vacaciones as unknown as Repository<VacationEntity>,
    repo(
      colaboradores as (CollaboratorEntity & Fila)[],
    ) as unknown as Repository<CollaboratorEntity>,
    repo(
      asignaciones as (ProjectCollaboratorEntity & Fila)[],
    ) as unknown as Repository<ProjectCollaboratorEntity>,
    repo(
      analistas as (ClientFunctionalAnalystEntity & Fila)[],
    ) as unknown as Repository<ClientFunctionalAnalystEntity>,
    repo(
      proyectos as (ProjectEntity & Fila)[],
    ) as unknown as Repository<ProjectEntity>,
    resend as unknown as ResendService,
    { get: (key: string) => env[key] } as unknown as ConfigService,
  );
  return { service, resend, vacaciones };
}

const destinatarios = (resend: { send: jest.Mock }) =>
  resend.send.mock.calls.map(([o]) => o.to[0]);

describe('fechas de vacaciones', () => {
  it('cuenta días hábiles y el día de vuelta saltando el fin de semana', () => {
    // Lunes 04/01/2027 a viernes 15/01/2027.
    expect(diasHabiles('2027-01-04', '2027-01-15')).toBe(10);
    expect(diaDeVuelta('2027-01-15')).toBe('2027-01-18');
  });

  it('rechaza fechas que no existen', () => {
    expect(esFechaValida('2027-02-29')).toBe(false);
    expect(esFechaValida('2028-02-29')).toBe(true);
    expect(esFechaValida('04/01/2027')).toBe(false);
  });
});

describe('VacacionesService', () => {
  it('el equipo son los de sus proyectos activos y los analistas de esos clientes', async () => {
    const { service } = setup();
    const equipo = await service.equipoDe('ana');
    expect(equipo.map((c) => [c.colaborador.id, c.proyectos])).toEqual([
      ['beto', ['Vialto']],
      ['caro', ['Portal Andretich', 'Vialto']],
      ['dani', ['Portal Andretich']],
    ]);
  });

  it('muestra antes de cargar a quiénes se les va a avisar', async () => {
    const { service } = setup();
    const equipo = await service.miEquipo('uid-ana');
    expect(
      equipo.map((c) => [c.nombre, c.proyectos.length, c.tieneEmail]),
    ).toEqual([
      ['Beto', 1, true],
      ['Caro', 2, true],
      ['Dani', 1, true],
    ]);
    expect(await service.miEquipo('uid-desconocido')).toEqual([]);
  });

  it('al cargarlas avisa a cada uno del equipo, con los proyectos en común', async () => {
    const { service, resend } = setup();
    const { avisados } = await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15', nota: 'Me voy a la costa' },
      NOW,
    );
    await service.esperarEnvios();

    expect(avisados).toEqual(['Beto', 'Caro', 'Dani']);
    expect(destinatarios(resend)).toEqual([
      'beto@capassotech.com',
      'caro@capassotech.com',
      'dani@capassotech.com',
    ]);
    expect(resend.send.mock.calls[0][0].subject).toBe(
      'Ana se toma vacaciones del 04/01 al 15/01',
    );
    expect(resend.send.mock.calls[1][0].html).toContain(
      'Portal Andretich, Vialto',
    );
    expect(resend.send.mock.calls[0][0].html).toContain('Me voy a la costa');
  });

  it('se puede elegir a quién avisar, y el recordatorio va a los mismos', async () => {
    const { service, resend } = setup();
    const { avisados } = await service.crear(
      'uid-ana',
      {
        desde: '2027-01-04',
        hasta: '2027-01-15',
        avisarA: ['caro', 'fede', 'ana'],
      },
      NOW,
    );
    await service.esperarEnvios();
    expect(avisados).toEqual(['Caro', 'Fede']);
    expect(destinatarios(resend)).toEqual([
      'caro@capassotech.com',
      'fede@capassotech.com',
    ]);
    // Fede no comparte proyectos activos: su email no lleva esa fila.
    expect(resend.send.mock.calls[1][0].html).not.toContain(
      'Proyectos en común',
    );

    resend.send.mockClear();
    await service.mandarRecordatorios(enDias(7));
    expect(destinatarios(resend)).toEqual([
      'caro@capassotech.com',
      'fede@capassotech.com',
    ]);
  });

  it('sin nadie elegido no avisa, y rechaza inactivos', async () => {
    const { service, resend } = setup();
    const { avisados } = await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15', avisarA: [] },
      NOW,
    );
    await service.esperarEnvios();
    expect(avisados).toEqual([]);
    expect(resend.send).not.toHaveBeenCalled();
    await expect(
      service.crear(
        'uid-ana',
        { desde: '2027-02-01', hasta: '2027-02-05', avisarA: ['eze'] },
        NOW,
      ),
    ).rejects.toThrow(/no es un colaborador activo/);
  });

  it('una semana antes manda el recordatorio, una sola vez', async () => {
    const { service, resend } = setup();
    await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15' },
      NOW,
    );
    await service.esperarEnvios();
    resend.send.mockClear();

    // 13 días antes no avisa; 7 días antes (28/12) sí.
    expect(await service.mandarRecordatorios(enDias(1))).toEqual({ sent: 0 });
    expect(await service.mandarRecordatorios(enDias(7))).toEqual({ sent: 1 });
    expect(resend.send.mock.calls[0][0].subject).toBe(
      'Ana se va de vacaciones en una semana',
    );
    expect(resend.send).toHaveBeenCalledTimes(3);

    await service.mandarRecordatorios(enDias(8));
    expect(resend.send).toHaveBeenCalledTimes(3);
  });

  it('si faltaba una semana o menos al cargarlas, no manda recordatorio aparte', async () => {
    const { service, resend } = setup();
    await service.crear(
      'uid-ana',
      { desde: '2026-12-28', hasta: '2026-12-30' },
      NOW,
    );
    await service.esperarEnvios();
    resend.send.mockClear();
    expect(await service.mandarRecordatorios(enDias(1))).toEqual({ sent: 0 });
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('si el recordatorio no sale, lo reintenta al día siguiente', async () => {
    const { service, resend } = setup();
    await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15' },
      NOW,
    );
    await service.esperarEnvios();
    resend.send.mockReset().mockResolvedValue(false);
    expect(await service.mandarRecordatorios(enDias(7))).toEqual({ sent: 0 });
    resend.send.mockResolvedValue(true);
    expect(await service.mandarRecordatorios(enDias(8))).toEqual({ sent: 1 });
    expect(resend.send.mock.calls.at(-1)![0].subject).toBe(
      'Ana se va de vacaciones en 6 días',
    );
  });

  it('no manda emails fuera de producción, pero las guarda igual', async () => {
    const { service, resend, vacaciones } = setup({});
    await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15' },
      NOW,
    );
    await service.esperarEnvios();
    expect(await service.mandarRecordatorios(enDias(7))).toEqual({ sent: 0 });
    expect(resend.send).not.toHaveBeenCalled();
    expect(vacaciones.filas).toHaveLength(1);
  });

  it('valida las fechas y que no se pisen con otras', async () => {
    const { service } = setup();
    await expect(
      service.crear(
        'uid-ana',
        { desde: '2026-12-20', hasta: '2026-12-22' },
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.crear(
        'uid-ana',
        { desde: '2027-01-10', hasta: '2027-01-04' },
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
    await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15' },
      NOW,
    );
    await expect(
      service.crear(
        'uid-ana',
        { desde: '2027-01-15', hasta: '2027-01-20' },
        NOW,
      ),
    ).rejects.toThrow(/se pisan/);
    // Otra persona en las mismas fechas, sí.
    await expect(
      service.crear(
        'uid-beto',
        { desde: '2027-01-04', hasta: '2027-01-15' },
        NOW,
      ),
    ).resolves.toBeDefined();
  });

  it('cada uno ve las suyas y las de su equipo; admin ve todas', async () => {
    const { service } = setup();
    await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15' },
      NOW,
    );
    await service.crear(
      'uid-fede',
      { desde: '2027-02-01', hasta: '2027-02-05' },
      NOW,
    );
    await service.esperarEnvios();

    const deBeto = await service.listar(
      { uid: 'uid-beto', roles: [UserRole.COLABORADOR] },
      NOW,
    );
    expect(deBeto.map((v) => [v.colaboradorNombre, v.mia])).toEqual([
      ['Ana', false],
    ]);
    const deAdmin = await service.listar(
      { uid: 'uid-admin', roles: [UserRole.ADMIN] },
      NOW,
    );
    expect(deAdmin.map((v) => v.colaboradorNombre)).toEqual(['Ana', 'Fede']);
  });

  it('el calendario trae las propias y las del equipo del mes, también las pasadas', async () => {
    const { service } = setup();
    await service.crear(
      'uid-ana',
      { desde: '2026-12-28', hasta: '2027-01-08' },
      NOW,
    );
    await service.crear(
      'uid-beto',
      { desde: '2027-01-25', hasta: '2027-02-02' },
      NOW,
    );
    await service.crear(
      'uid-fede',
      { desde: '2027-01-11', hasta: '2027-01-12' },
      NOW,
    );
    await service.esperarEnvios();

    const enero = await service.delCalendario('uid-ana', '2027-01');
    expect(enero.map((v) => [v.colaboradorNombre, v.mia])).toEqual([
      ['Ana', true],
      ['Beto', false],
    ]);
    // Un mes sin vacaciones de nadie da vacío.
    expect(await service.delCalendario('uid-ana', '2026-11')).toEqual([]);
    await expect(service.delCalendario('uid-ana', '2027-13')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('el aviso trae al equipo de vacaciones hoy o que sale en 7 días, nada más', async () => {
    const { service } = setup();
    // Beto ya salió (el 22), Caro sale el 28, Ana (yo) y Fede (otro equipo) no cuentan.
    await service.crear(
      'uid-beto',
      { desde: '2026-12-22', hasta: '2027-01-04' },
      NOW,
    );
    await service.crear(
      'uid-caro',
      { desde: '2026-12-28', hasta: '2026-12-31' },
      NOW,
    );
    await service.crear(
      'uid-ana',
      { desde: '2026-12-23', hasta: '2026-12-24' },
      NOW,
    );
    await service.crear(
      'uid-fede',
      { desde: '2026-12-23', hasta: '2026-12-24' },
      NOW,
    );
    // Dani sale en más de 7 días: todavía no.
    await service.crear(
      'uid-dani',
      { desde: '2027-01-11', hasta: '2027-01-15' },
      NOW,
    );
    await service.esperarEnvios();

    // Martes 22: Beto ya está de vacaciones; Caro sale el lunes 28.
    const aviso = await service.proximasDelEquipo('uid-ana', enDias(1));
    expect(aviso.map((v) => [v.colaboradorNombre, v.desde, v.hasta])).toEqual([
      ['Beto', '2026-12-22', '2027-01-04'],
      ['Caro', '2026-12-28', '2026-12-31'],
    ]);
    // Cuando ya volvieron, no aparecen.
    expect(await service.proximasDelEquipo('uid-ana', enDias(30))).toEqual([]);
    // Sin ficha de colaborador, nada.
    expect(await service.proximasDelEquipo('uid-nadie', NOW)).toEqual([]);
  });

  it('solo se borran las propias que no empezaron, y se avisa la cancelación', async () => {
    const { service, resend } = setup();
    const { vacacion } = await service.crear(
      'uid-ana',
      { desde: '2027-01-04', hasta: '2027-01-15' },
      NOW,
    );
    await service.esperarEnvios();
    resend.send.mockClear();

    await expect(
      service.eliminar(
        { uid: 'uid-beto', roles: [UserRole.COLABORADOR] },
        vacacion.id,
        NOW,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.eliminar(
        { uid: 'uid-ana', roles: [UserRole.COLABORADOR] },
        vacacion.id,
        new Date('2027-01-05T15:00:00Z'),
      ),
    ).rejects.toThrow(/ya empezaron/);

    await service.eliminar(
      { uid: 'uid-ana', roles: [UserRole.COLABORADOR] },
      vacacion.id,
      NOW,
    );
    await service.esperarEnvios();
    expect(resend.send).toHaveBeenCalledTimes(3);
    expect(resend.send.mock.calls[0][0].subject).toBe(
      'Ana canceló sus vacaciones del 04/01 al 15/01',
    );
  });
});
