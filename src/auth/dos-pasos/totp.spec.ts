import { Cifrador } from './cifrado';
import {
  base32,
  codigoDelPaso,
  desdeBase32,
  enlaceOtpauth,
  hashCodigoRespaldo,
  nuevaClave,
  nuevosCodigosRespaldo,
  pareceCodigoRespaldo,
  verificarCodigo,
} from './totp';

// Vectores del RFC 6238 (SHA-1, clave "12345678901234567890"), con los 8 dígitos del RFC.
const CLAVE_RFC = Buffer.from('12345678901234567890');

describe('TOTP', () => {
  it('da los códigos del RFC 6238', () => {
    expect(codigoDelPaso(CLAVE_RFC, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(codigoDelPaso(CLAVE_RFC, Math.floor(1111111109 / 30), 8)).toBe(
      '07081804',
    );
    expect(codigoDelPaso(CLAVE_RFC, Math.floor(1234567890 / 30), 8)).toBe(
      '89005924',
    );
    expect(codigoDelPaso(CLAVE_RFC, Math.floor(20000000000 / 30), 8)).toBe(
      '65353130',
    );
  });

  it('base32 va y vuelve', () => {
    expect(base32(CLAVE_RFC)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(
      desdeBase32('gezd gnbv gy3t qojq gezd gnbv gy3t qojq').equals(CLAVE_RFC),
    ).toBe(true);
    expect(desdeBase32(nuevaClave())).toHaveLength(20);
  });

  it('acepta el código del paso actual y los vecinos, y no repite', () => {
    const clave = nuevaClave();
    const ahora = 1_800_000_000_000;
    const paso = Math.floor(ahora / 30000);
    const codigo = codigoDelPaso(desdeBase32(clave), paso);
    expect(verificarCodigo(clave, codigo, null, ahora)).toBe(paso);
    expect(verificarCodigo(clave, codigo, null, ahora + 30000)).toBe(paso);
    expect(verificarCodigo(clave, codigo, null, ahora + 90000)).toBeNull();
    expect(verificarCodigo(clave, codigo, paso, ahora)).toBeNull();
    expect(verificarCodigo(clave, '12345', null, ahora)).toBeNull();
    expect(verificarCodigo(clave, 'abcdef', null, ahora)).toBeNull();
  });

  it('arma el enlace para el QR', () => {
    const e = enlaceOtpauth('ABC', 'ana@capasso.tech');
    expect(
      e.startsWith('otpauth://totp/CapassoTech%3Aana%40capasso.tech?'),
    ).toBe(true);
    expect(e).toContain('secret=ABC');
    expect(e).toContain('issuer=CapassoTech');
  });
});

describe('códigos de respaldo', () => {
  it('son 10 distintos y se reconocen con o sin guion', () => {
    const codigos = nuevosCodigosRespaldo();
    expect(new Set(codigos).size).toBe(10);
    for (const c of codigos) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    const c = codigos[0];
    expect(pareceCodigoRespaldo(c)).toBe(true);
    expect(hashCodigoRespaldo(c.replace('-', '').toUpperCase())).toBe(
      hashCodigoRespaldo(c),
    );
    expect(pareceCodigoRespaldo('123456')).toBe(false);
  });
});

describe('Cifrador', () => {
  const cifrador = new Cifrador('clave de prueba');

  it('cifra y descifra; otra clave no lo lee', () => {
    const guardado = cifrador.cifrar('JBSWY3DPEHPK3PXP');
    expect(guardado).not.toContain('JBSWY3DPEHPK3PXP');
    expect(cifrador.descifrar(guardado)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => new Cifrador('otra').descifrar(guardado)).toThrow();
  });

  it('firma con vencimiento y rechaza lo tocado', () => {
    const token = cifrador.firmar({ uid: 'u1', venceMs: 2000 });
    expect(
      cifrador.leerFirmado<{ uid: string; venceMs: number }>(token, 1000)?.uid,
    ).toBe('u1');
    expect(cifrador.leerFirmado(token, 3000)).toBeNull();
    const [cuerpo, firma] = token.split('.');
    const otro = Buffer.from(
      JSON.stringify({ uid: 'u2', venceMs: 2000 }),
    ).toString('base64url');
    expect(cifrador.leerFirmado(`${otro}.${firma}`, 1000)).toBeNull();
    expect(cifrador.leerFirmado(`${cuerpo}.x`, 1000)).toBeNull();
    expect(new Cifrador('otra').leerFirmado(token, 1000)).toBeNull();
  });
});
