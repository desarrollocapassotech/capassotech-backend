import { createHmac } from 'crypto';
import {
  codigosEn,
  commitsParaLaCarga,
  fraseDeCommit,
  sugerenciaDeCommits,
  MAXIMO_SUGERENCIA,
  firmaValida,
  normalizarRepo,
  primeraLinea,
  destinoPorPR,
} from './github';

describe('normalizarRepo', () => {
  it('acepta owner/repo, URLs y SSH', () => {
    expect(normalizarRepo('Org/Repo')).toBe('org/repo');
    expect(normalizarRepo('https://github.com/Org/Repo.git')).toBe('org/repo');
    expect(normalizarRepo('https://github.com/org/repo/pulls?q=1')).toBe(
      'org/repo',
    );
    expect(normalizarRepo('git@github.com:org/mi.repo.git')).toBe(
      'org/mi.repo',
    );
  });
  it('rechaza lo que no es un repo', () => {
    expect(normalizarRepo('')).toBeNull();
    expect(normalizarRepo('solo-owner')).toBeNull();
    expect(normalizarRepo('https://gitlab.com/x')).toBeNull();
    expect(normalizarRepo(3)).toBeNull();
  });
});

describe('codigosEn', () => {
  it('encuentra códigos en mensajes y ramas, sin repetir', () => {
    expect(
      codigosEn(
        'VTO-612: arreglo',
        'feature/vto-612-carrito',
        'ver FAK-3 y FAK-3',
      ),
    ).toEqual(['VTO-612', 'FAK-3']);
  });
  it('no toma partes de otras palabras', () => {
    expect(codigosEn('utf-8 y abcVTO-1x', 'sha256')).toEqual(['UTF-8']);
  });
});

describe('destinoPorPR', () => {
  const pr = (extra = {}) => ({ base: { ref: 'develop' }, ...extra });

  it('abrir lo pasa a revisión, salvo que sea borrador', () => {
    expect(destinoPorPR('opened', pr())).toBe('revision');
    expect(destinoPorPR('ready_for_review', pr())).toBe('revision');
    expect(destinoPorPR('opened', pr({ draft: true }))).toBeNull();
  });

  it('mergear a una rama principal lo termina', () => {
    expect(destinoPorPR('closed', pr({ merged: true }))).toBe('hecho');
    expect(
      destinoPorPR('closed', { merged: true, base: { ref: 'feature/x' } }),
    ).toBeNull();
  });

  it('cerrar sin mergear o actualizar no mueve nada', () => {
    expect(destinoPorPR('closed', pr({ merged: false }))).toBeNull();
    expect(destinoPorPR('synchronize', pr())).toBeNull();
    expect(destinoPorPR(undefined, pr())).toBeNull();
  });
});

describe('firmaValida', () => {
  const cuerpo = Buffer.from('{"a":1}');
  const firma = `sha256=${createHmac('sha256', 's3creto').update(cuerpo).digest('hex')}`;
  it('acepta la firma correcta y rechaza el resto', () => {
    expect(firmaValida('s3creto', cuerpo, firma)).toBe(true);
    expect(firmaValida('otro', cuerpo, firma)).toBe(false);
    expect(firmaValida('s3creto', cuerpo, undefined)).toBe(false);
    expect(firmaValida('', cuerpo, firma)).toBe(false);
  });
});

it('primeraLinea', () => {
  expect(primeraLinea('Título\n\ncuerpo')).toBe('Título');
});

describe('fraseDeCommit', () => {
  it('saca el tipo, los códigos, los PR y los archivos', () => {
    expect(
      fraseDeCommit('feat(CAP-10): actividad y etiquetas en Tareas'),
    ).toEqual({
      texto: 'Actividad y etiquetas en Tareas',
      interna: false,
    });
    expect(
      fraseDeCommit('fix: login con código en `auth.service.ts` (#42)')?.texto,
    ).toBe('Arreglo: login con código en');
    expect(fraseDeCommit('[VTO-12] Carrito con descuentos.')?.texto).toBe(
      'Carrito con descuentos',
    );
    expect(
      fraseDeCommit('Tareas: autoguardado\n\ndetalle técnico')?.texto,
    ).toBe('Tareas: autoguardado');
  });
  it('marca el mantenimiento y descarta merges y mensajes vacíos', () => {
    expect(fraseDeCommit('chore: bump deps')?.interna).toBe(true);
    expect(fraseDeCommit('Merge pull request #183 from x/y')).toBeNull();
    expect(fraseDeCommit('Revert "algo"')).toBeNull();
    expect(fraseDeCommit('wip')).toBeNull();
    expect(fraseDeCommit('VTO-12')).toBeNull();
  });
});

describe('sugerenciaDeCommits', () => {
  it('une las frases sin repetir', () => {
    expect(
      sugerenciaDeCommits([
        'feat: pantalla de pagos',
        'Merge branch develop',
        'feat: pantalla de pagos',
        'fix(pagos): el total con descuento',
        'test: pagos',
      ]),
    ).toBe('Pantalla de pagos. Arreglo: el total con descuento.');
  });
  it('solo mantenimiento: lo dice en general; nada: null', () => {
    expect(sugerenciaDeCommits(['chore: lint', 'refactor: x'])).toBe(
      'Mejoras internas y mantenimiento.',
    );
    expect(sugerenciaDeCommits(['Merge x'])).toBeNull();
    expect(sugerenciaDeCommits([])).toBeNull();
  });
  it('no pasa del largo máximo', () => {
    const largas = Array.from(
      { length: 10 },
      (_, i) =>
        `feat: cambio número ${i} en la pantalla de clientes y proveedores`,
    );
    expect(sugerenciaDeCommits(largas)!.length).toBeLessThanOrEqual(
      MAXIMO_SUGERENCIA,
    );
    const una = sugerenciaDeCommits([`feat: ${'palabra '.repeat(60)}`])!;
    expect(una.length).toBeLessThanOrEqual(MAXIMO_SUGERENCIA);
    expect(una.endsWith('…')).toBe(true);
  });
});

describe('commitsParaLaCarga', () => {
  const c = (title: string, iso: string) => ({
    title,
    occurredAt: new Date(iso),
  });
  const commits = [
    c('b', '2026-12-29T15:00:00Z'),
    c('a', '2026-12-28T12:00:00Z'),
    // 30/12 a la 1 de la mañana UTC es todavía 29/12 en Argentina.
    c('c', '2026-12-30T01:00:00Z'),
    c('d', '2026-12-31T12:00:00Z'),
  ];
  it('los del día de la carga, en hora argentina y en orden', () => {
    expect(commitsParaLaCarga(commits, '2026-12-29')).toEqual(['b', 'c']);
  });
  it('si ese día no hubo, los últimos hasta ese día', () => {
    expect(commitsParaLaCarga(commits, '2026-12-30')).toEqual(['a', 'b', 'c']);
    expect(commitsParaLaCarga(commits, '2026-12-01')).toEqual([]);
  });
});
