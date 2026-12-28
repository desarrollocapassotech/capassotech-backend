import { GithubService } from './github.service';

function armar(abiertos: number) {
  const consulta = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([{ id: 'p1' }]),
  };
  const eventos = {
    upsert: jest.fn(),
    countBy: jest.fn().mockResolvedValue(abiertos),
  };
  const svc = new GithubService(
    { createQueryBuilder: () => consulta } as never,
    { find: jest.fn().mockResolvedValue([{ id: 't1' }]) } as never,
    eventos as never,
  );
  const mover = jest.fn().mockResolvedValue(undefined);
  svc.alCambiarPR(mover);
  return { svc, mover };
}

const merge = {
  action: 'closed',
  repository: { full_name: 'org/repo' },
  pull_request: {
    number: 7,
    title: 'feat(BMK-1): algo',
    state: 'closed',
    merged: true,
    base: { ref: 'develop' },
  },
};

describe('GitHub mueve las tareas', () => {
  it('termina la tarea al mergear', async () => {
    const { svc, mover } = armar(0);
    await svc.recibir('pull_request', merge);
    expect(mover).toHaveBeenCalledWith('t1', 'hecho');
  });

  it('no la termina si le queda otro PR abierto', async () => {
    const { svc, mover } = armar(1);
    await svc.recibir('pull_request', merge);
    expect(mover).not.toHaveBeenCalled();
  });

  it('un error al mover no hace fallar el webhook', async () => {
    const { svc, mover } = armar(0);
    mover.mockRejectedValue(new Error('sin base'));
    await expect(svc.recibir('pull_request', merge)).resolves.toEqual({
      guardados: 1,
    });
  });
});
