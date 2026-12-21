import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import type { AuthService } from '../auth/auth.service';
import { ResendService } from '../common/resend.service';
import {
  CollaboratorEntity,
  ProjectCollaboratorEntity,
  ProjectCollaboratorRole,
  ProjectEntity,
  UserRole,
  VacacionesEntity,
} from '../database/entities';
import {
  diaDeVuelta,
  diasHabiles,
  esFechaValida,
  seSuperponen,
} from './vacaciones';
import { VacacionesService } from './vacaciones.service';

// AuthService trae firebase-admin, que jest no puede cargar: acá alcanza con un doble.
jest.mock('../auth/auth.service', () => ({ AuthService: class {} }));

// Repositorio en memoria con lo justo que usa el servicio (find con igualdad, In, Between,
// MoreThanOrEqual e IsNull de TypeORM).
type Fila = Record<string, unknown>;
function cumple(fila: Fila, where: Fila = {}): boolean {
  return Object.entries(where).every(([campo, condicion]) => {
    const valor = fila[campo];
    if (condicion && typeof condicion === 'object' && '_type' in condicion) {
      const op = condicion as { _type: string; _value: unknown };
      switch (op._type) {
        case 'in':
          return (op._value as unknown[]).includes(valor);
        case 'isNull':
          return valor === null || valor === undefined;
        case 'moreThanOrEqual':
          return (valor as string) >= (op._value as string);
        case 'between': {
          const [a, b] = op._value as string[];
          return (valor as string) >= a && (valor as string) <= b;
        }
        default:
          throw new Error(`operador no soportado: ${op._type}`);
      }
    }
    return valor === condicion;
  });
}

function repo<T extends Fila>(filas: T[]) {
  return {
    filas,
    find: jest.fn(async (opts: { where?: Fila } = {}) =>
      filas.filter((f) => cumple(f, opts.where)),
    ),
    findOneBy: jest.fn(
      async (where: Fila) => filas.find((f) => cumple(f, where)) ?? null,
    ),
    create: jest.fn((datos: Fila) => datos),
    save: jest.fn(async (datos: Fila) => {
      const fila = {
        id: `v${filas.length + 1}`,
        createdAt: new Date(),
        ...datos,
      } as unknown as T;
      filas.push(fila);
      return fila;
    }),
    update: jest.fn(async (where: Fila, cambios: Fila) => {
      const afectadas = filas.filter((f) => cumple(f, where));
      afectadas.forEach((f) => Object.assign(f, cambios));
      return { affected: afectadas.length };
    }),
    delete: jest.fn(async (where: Fila) => {
      const quedan = filas.filter((f) => !cumple(f, where));
      filas.splice(0, filas.length, ...quedan);
    }),
  };
}

const colab = (id: string, extra: Partial<CollaboratorEntity> = {}) =>
  ({
    id,
    name: id.toUpperCase(),
    userId: `uid-${id}`,
    active: true,
    roles: [UserRole.COLABORADOR],
    workEmail: `${id}@capassotech.com`,
    personalEmail: null,
    ...extra,
  }) as CollaboratorEntity;

// 21/12/2026 (lunes) a las 12 de Argentina.
const AHORA = new Date('2026-12-21T15:00:00Z');

function setup(
  opciones: {
    env?: Record<string, string>;
    roles?: Record<string, UserRole[]>;
  } = {},
) {
  const env = opciones.env ?? { VACACIONES_AVISOS_ENABLED: 'true' };
  const colaboradores = repo([
    colab('ana'),
    colab('beto'),
    colab('caro'),
    colab('dani', { active: false }),
    colab('eze'),
    colab('admin', { roles: [UserRole.ADMIN] }),
  ] as unknown as Fila[]);
  const proyectos = repo([
    { id: 'p1', name: 'Vialto', active: true },
    { id: 'p2', name: 'Faktia', active: true },
    { id: 'p3', name: 'Viejo', active: false },
  ]);
  const asignaciones = repo([
    {
      projectId: 'p1',
      collaboratorId: 'ana',
      role: ProjectCollaboratorRole.TEAM_MEMBER,
    },
    {
      projectId: 'p1',
      collaboratorId: 'beto',
      role: ProjectCollaboratorRole.MANAGER,
    },
    {
      projectId: 'p1',
      collaboratorId: 'dani',
      role: ProjectCollaboratorRole.TEAM_MEMBER,
    },
    {
      projectId: 'p2',
      collaboratorId: 'ana',
      role: ProjectCollaboratorRole.TEAM_MEMBER,
    },
    {
      projectId: 'p2',
      collaboratorId: 'caro',
      role: ProjectCollaboratorRole.TEAM_MEMBER,
    },
    {
      projectId: 'p2',
      collaboratorId: 'beto',
      role: ProjectCollaboratorRole.TEAM_MEMBER,
    },
    {
      projectId: 'p3',
      collaboratorId: 'ana',
      role: ProjectCollaboratorRole.TEAM_MEMBER,
    },
    {
      projectId: 'p3',
      collaboratorId: 'eze',
      role: ProjectCollaboratorRole.TEAM_MEMBER,
    },
  ]);
  const vacaciones = repo<Fila>([]);
  const resend = { send: jest.fn().mockResolvedValue(true) };
  const roles = opciones.roles ?? {};
  const auth = {
    getProfile: jest.fn(async (uid: string) => ({
      roles:
        roles[uid] ??
        (uid === 'uid-admin' ? [UserRole.ADMIN] : [UserRole.COLABORADOR]),
    })),
  };
  const config = { get: (k: string) => env[k] };
  const service = new VacacionesService(
    vacaciones as unknown as Repository<VacacionesEntity>,
    colaboradores as unknown as Repository<CollaboratorEntity>,
    asignaciones as unknown as Repository<ProjectCollaboratorEntity>,
    proyectos as unknown as Repository<ProjectEntity>,
    auth as unknown as AuthService,
    resend as unknown as ResendService,
    config as unknown as ConfigService,
  );
  return { service, resend, vacaciones };
}

const ana = { uid: 'uid-ana', email: 'ana@capassotech.com' };
const esperarMails = () => new Promise((r) => setImmediate(r));

describe('fechas de vacaciones', () => {
  it('cuenta los días hábiles, sin sábados ni domingos', () => {
    // Lunes 4 a viernes 15 de enero de 2027: dos semanas.
    expect(diasHabiles('2027-01-04', '2027-01-15')).toBe(10);
    expect(diasHabiles('2027-01-09', '2027-01-10')).toBe(0);
  });

  it('vuelve el primer día hábil después', () => {
    expect(diaDeVuelta('2027-01-15')).toBe('2027-01-18');
    expect(diaDeVuelta('2027-01-13')).toBe('2027-01-14');
  });

  it('valida fechas que existen', () => {
    expect(esFechaValida('2027-02-28')).toBe(true);
    expect(esFechaValida('2027-02-31')).toBe(false);
    expect(esFechaValida('04/01/2027')).toBe(false);
  });

  it('detecta superposiciones, incluido compartir un solo día', () => {
    expect(
      seSuperponen(
        { desde: '2027-01-04', hasta: '2027-01-08' },
        { desde: '2027-01-08', hasta: '2027-01-10' },
      ),
    ).toBe(true);
    expect(
      seSuperponen(
        { desde: '2027-01-04', hasta: '2027-01-08' },
        { desde: '2027-01-09', hasta: '2027-01-10' },
      ),
    ).toBe(false);
  });
});

describe('VacacionesService', () => {
  it('al cargarlas avisa a cada compañero activo de sus proyectos activos, por separado', async () => {
    const { service, resend } = setup();
    const r = await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15', nota: 'Me voy a la costa' },
      AHORA,
    );
    await esperarMails();

    expect(r.avisados).toBe(2);
    // beto (p1 y p2, una sola vez) y caro (p2). No dani (inactiva), ni eze (proyecto inactivo), ni ana.
    expect(resend.send.mock.calls.map(([o]) => o.to)).toEqual([
      ['beto@capassotech.com'],
      ['caro@capassotech.com'],
    ]);
    expect(resend.send.mock.calls[0][0].subject).toBe(
      'ANA se va de vacaciones del 04/01/2027 al 15/01/2027',
    );
    expect(resend.send.mock.calls[0][0].html).toContain('Me voy a la costa');
    expect(resend.send.mock.calls[0][0].html).toContain('Faktia, Vialto');
  });

  it('una semana antes manda el recordatorio una sola vez', async () => {
    const { service, resend } = setup();
    await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15' },
      AHORA,
    );
    await esperarMails();
    resend.send.mockClear();

    // 27/12: faltan 8 días, todavía no.
    expect(
      (await service.avisarProximas(new Date('2026-12-27T15:00:00Z'))).enviados,
    ).toBe(0);
    // 28/12: faltan 7.
    expect(
      (await service.avisarProximas(new Date('2026-12-28T15:00:00Z'))).enviados,
    ).toBe(1);
    expect(resend.send.mock.calls[0][0].subject).toBe(
      'En una semana ANA se va de vacaciones',
    );
    // Al día siguiente no se repite.
    expect(
      (await service.avisarProximas(new Date('2026-12-29T15:00:00Z'))).enviados,
    ).toBe(0);
    expect(resend.send).toHaveBeenCalledTimes(2);
  });

  it('si el cron no corrió el día justo, el recordatorio sale al día siguiente', async () => {
    const { service } = setup();
    await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15' },
      AHORA,
    );
    expect(
      (await service.avisarProximas(new Date('2026-12-30T15:00:00Z'))).enviados,
    ).toBe(1);
  });

  it('cargadas con una semana o menos de anticipación, no manda recordatorio aparte', async () => {
    const { service, resend } = setup();
    await service.crear(
      ana,
      { desde: '2026-12-28', hasta: '2026-12-31' },
      AHORA,
    );
    await esperarMails();
    expect(resend.send).toHaveBeenCalledTimes(2);
    expect(
      (await service.avisarProximas(new Date('2026-12-22T15:00:00Z'))).enviados,
    ).toBe(0);
  });

  it('si el recordatorio no sale, lo reintenta al día siguiente', async () => {
    const { service, resend } = setup();
    await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15' },
      AHORA,
    );
    await esperarMails();
    resend.send.mockResolvedValue(false);
    expect(
      (await service.avisarProximas(new Date('2026-12-28T15:00:00Z'))).enviados,
    ).toBe(0);
    resend.send.mockResolvedValue(true);
    expect(
      (await service.avisarProximas(new Date('2026-12-29T15:00:00Z'))).enviados,
    ).toBe(1);
  });

  it('no deja cargar vacaciones superpuestas ni con fechas al revés', async () => {
    const { service } = setup();
    await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15' },
      AHORA,
    );
    await expect(
      service.crear(ana, { desde: '2027-01-15', hasta: '2027-01-20' }, AHORA),
    ).rejects.toThrow('superponen');
    await expect(
      service.crear(ana, { desde: '2027-02-10', hasta: '2027-02-01' }, AHORA),
    ).rejects.toThrow('anterior');
  });

  it('solo un admin le carga vacaciones a otro', async () => {
    const { service } = setup();
    await expect(
      service.crear(
        ana,
        { desde: '2027-01-04', hasta: '2027-01-08', collaboratorId: 'beto' },
        AHORA,
      ),
    ).rejects.toThrow('admin');
    const r = await service.crear(
      { uid: 'uid-admin', email: 'admin@capassotech.com' },
      { desde: '2027-01-04', hasta: '2027-01-08', collaboratorId: 'beto' },
      AHORA,
    );
    expect(r.vacaciones.collaboratorId).toBe('beto');
  });

  it('al cancelarlas avisa al equipo; uno no borra las de otro', async () => {
    const { service, resend } = setup();
    const { vacaciones } = await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15' },
      AHORA,
    );
    await esperarMails();
    resend.send.mockClear();
    await expect(
      service.eliminar(
        { uid: 'uid-beto', email: 'beto@capassotech.com' },
        vacaciones.id,
        AHORA,
      ),
    ).rejects.toThrow('propias');
    expect((await service.eliminar(ana, vacaciones.id, AHORA)).avisados).toBe(
      2,
    );
    await esperarMails();
    expect(resend.send.mock.calls[0][0].subject).toBe(
      'ANA canceló sus vacaciones del 04/01/2027 al 15/01/2027',
    );
  });

  it('las vacaciones ya pasadas se registran sin avisar', async () => {
    const { service, resend } = setup();
    const r = await service.crear(
      ana,
      { desde: '2026-11-02', hasta: '2026-11-06' },
      AHORA,
    );
    await esperarMails();
    expect(r.avisados).toBe(0);
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('cada uno ve las próximas de su equipo, no las de otros equipos', async () => {
    const { service } = setup();
    await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15' },
      AHORA,
    );
    const beto = await service.delEquipo({ uid: 'uid-beto', email: '' }, AHORA);
    const eze = await service.delEquipo({ uid: 'uid-eze', email: '' }, AHORA);
    expect(beto.map((v) => v.nombre)).toEqual(['ANA']);
    expect(beto[0].puedeEliminar).toBe(false);
    expect(eze).toEqual([]);
    expect(
      await service.delEquipo({ uid: 'uid-admin', email: '' }, AHORA),
    ).toHaveLength(1);
  });

  it('sin el flag, fuera de producción no manda mails pero guarda igual', async () => {
    const { service, resend } = setup({
      env: { RENDER_GIT_BRANCH: 'develop' },
    });
    const r = await service.crear(
      ana,
      { desde: '2027-01-04', hasta: '2027-01-15' },
      AHORA,
    );
    await esperarMails();
    expect(r.avisados).toBe(0);
    expect(resend.send).not.toHaveBeenCalled();
    expect(await service.mias(ana)).toHaveLength(1);
  });
});
