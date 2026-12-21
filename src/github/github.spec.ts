import { createHmac } from 'crypto';
import { codigosEn, firmaValida, normalizarRepo, primeraLinea } from './github';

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
