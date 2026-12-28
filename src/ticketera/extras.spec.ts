import {
  criteriosValidos,
  etiquetasValidas,
  formaCiclo,
  sinTablas,
} from './extras';

describe('tareas: etiquetas y criterios', () => {
  it('limpia las etiquetas y saca las repetidas', () => {
    expect(etiquetasValidas([' Front ', 'front', '', 'API'])).toEqual([
      'front',
      'api',
    ]);
    expect(etiquetasValidas('front')).toBeNull();
    expect(etiquetasValidas(['x'.repeat(31)])).toBeNull();
  });

  it('valida los criterios', () => {
    expect(criteriosValidos([{ texto: ' uno ' }])).toEqual([
      { texto: 'uno', hecho: false },
    ]);
    expect(criteriosValidos([{ texto: '' }])).toBeNull();
    expect(criteriosValidos([null])).toBeNull();
  });

  it('reconoce que falta la migración', () => {
    expect(sinTablas({ code: '42P01' })).toBe(true);
    expect(sinTablas(new Error('otra'))).toBe(false);
  });
});

describe('tareas: dependencias', () => {
  // a depende de b, b depende de c.
  const grafo: Record<string, string[]> = { a: ['b'], b: ['c'] };
  const de = (ids: string[]) =>
    Promise.resolve(ids.flatMap((id) => grafo[id] ?? []));

  it('no deja que dos tareas queden esperándose', async () => {
    await expect(formaCiclo('c', 'a', de)).resolves.toBe(true);
    await expect(formaCiclo('a', 'c', de)).resolves.toBe(false);
    await expect(formaCiclo('d', 'a', de)).resolves.toBe(false);
  });
});
