import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'crypto';

// Funciones puras de la verificación en dos pasos: códigos TOTP (RFC 6238, los de Google
// Authenticator, Authy, 1Password, etc.) y códigos de respaldo. Sin dependencias.

export const TOTP = {
  digitos: 6,
  pasoSeg: 30,
  /** Se acepta el código del paso anterior y del siguiente, por si el reloj del celular corre. */
  tolerancia: 1,
};

const ALFABETO_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(buffer: Buffer): string {
  let bits = 0;
  let valor = 0;
  let salida = '';
  for (const byte of buffer) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO_BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += ALFABETO_BASE32[(valor << (5 - bits)) & 31];
  return salida;
}

export function desdeBase32(texto: string): Buffer {
  const limpio = texto.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const letra of limpio) {
    const i = ALFABETO_BASE32.indexOf(letra);
    if (i < 0) throw new Error('Clave base32 inválida');
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Clave nueva de 160 bits (lo que recomienda el RFC para SHA-1), en base32. */
export function nuevaClave(): string {
  return base32(randomBytes(20));
}

export function pasoActual(ahoraMs = Date.now()): number {
  return Math.floor(ahoraMs / 1000 / TOTP.pasoSeg);
}

/** El código de un paso (HOTP con el contador = paso). */
export function codigoDelPaso(
  clave: Buffer,
  paso: number,
  digitos = TOTP.digitos,
): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const hmac = createHmac('sha1', clave).update(contador).digest();
  const desde = hmac[hmac.length - 1] & 0x0f;
  const numero =
    ((hmac[desde] & 0x7f) << 24) |
    (hmac[desde + 1] << 16) |
    (hmac[desde + 2] << 8) |
    hmac[desde + 3];
  return String(numero % 10 ** digitos).padStart(digitos, '0');
}

/**
 * Devuelve el paso del código si es válido y posterior a `ultimoPasoUsado` (un código no se puede
 * usar dos veces), o null.
 */
export function verificarCodigo(
  claveBase32: string,
  codigo: string,
  ultimoPasoUsado: number | null,
  ahoraMs = Date.now(),
): number | null {
  const limpio = codigo.replace(/\s/g, '');
  if (!/^\d{6}$/.test(limpio)) return null;
  const clave = desdeBase32(claveBase32);
  const actual = pasoActual(ahoraMs);
  for (let d = -TOTP.tolerancia; d <= TOTP.tolerancia; d++) {
    const paso = actual + d;
    if (ultimoPasoUsado !== null && paso <= ultimoPasoUsado) continue;
    const esperado = Buffer.from(codigoDelPaso(clave, paso));
    if (timingSafeEqual(esperado, Buffer.from(limpio))) return paso;
  }
  return null;
}

/** El enlace que leen las apps de autenticación desde el QR. */
export function enlaceOtpauth(
  claveBase32: string,
  cuenta: string,
  emisor = 'CapassoTech',
): string {
  const etiqueta = encodeURIComponent(`${emisor}:${cuenta}`);
  const params = new URLSearchParams({
    secret: claveBase32,
    issuer: emisor,
    algorithm: 'SHA1',
    digits: String(TOTP.digitos),
    period: String(TOTP.pasoSeg),
  });
  return `otpauth://totp/${etiqueta}?${params.toString()}`;
}

// --- Códigos de respaldo ---

export const CANTIDAD_CODIGOS_RESPALDO = 10;
/** Sin 0/o, 1/l/i para que no se confundan al copiarlos a mano. */
const ALFABETO_RESPALDO = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Códigos tipo "k7m2-x9qa", para mostrar una sola vez. */
export function nuevosCodigosRespaldo(
  cantidad = CANTIDAD_CODIGOS_RESPALDO,
): string[] {
  return Array.from({ length: cantidad }, () => {
    let c = '';
    for (let i = 0; i < 8; i++)
      c += ALFABETO_RESPALDO[randomInt(ALFABETO_RESPALDO.length)];
    return `${c.slice(0, 4)}-${c.slice(4)}`;
  });
}

export function normalizarCodigoRespaldo(codigo: string): string {
  return codigo.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Se guardan hasheados: con la base sola no se pueden usar. */
export function hashCodigoRespaldo(codigo: string): string {
  return createHash('sha256')
    .update(`respaldo:${normalizarCodigoRespaldo(codigo)}`)
    .digest('hex');
}

export function pareceCodigoRespaldo(codigo: string): boolean {
  return normalizarCodigoRespaldo(codigo).length === 8;
}
