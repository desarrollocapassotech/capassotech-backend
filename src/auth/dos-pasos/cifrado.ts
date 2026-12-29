import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';

// La clave TOTP de cada persona se guarda cifrada (AES-256-GCM) y el paso intermedio del login
// (contraseña bien, falta el código) viaja firmado (HMAC). Las dos cosas usan una clave del servidor
// que nunca va a la base.

export class Cifrador {
  private readonly claveCifrado: Buffer;
  private readonly claveFirma: Buffer;

  constructor(secreto: string) {
    if (!secreto)
      throw new Error('Falta la clave de la verificación en dos pasos');
    this.claveCifrado = createHash('sha256')
      .update(`dos-pasos:cifrado:${secreto}`)
      .digest();
    this.claveFirma = createHash('sha256')
      .update(`dos-pasos:firma:${secreto}`)
      .digest();
  }

  cifrar(texto: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.claveCifrado, iv);
    const datos = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      'v1',
      iv.toString('base64url'),
      tag.toString('base64url'),
      datos.toString('base64url'),
    ].join('.');
  }

  descifrar(guardado: string): string {
    const [version, iv, tag, datos] = guardado.split('.');
    if (version !== 'v1' || !iv || !tag || !datos)
      throw new Error('Formato cifrado desconocido');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.claveCifrado,
      Buffer.from(iv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(datos, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  firmar(datos: object): string {
    const cuerpo = Buffer.from(JSON.stringify(datos)).toString('base64url');
    return `${cuerpo}.${this.firma(cuerpo)}`;
  }

  /** Los datos si la firma es buena y no venció (`venceMs`), o null. */
  leerFirmado<T extends { venceMs: number }>(
    token: string,
    ahoraMs = Date.now(),
  ): T | null {
    const [cuerpo, firma] = String(token ?? '').split('.');
    if (!cuerpo || !firma) return null;
    const esperada = Buffer.from(this.firma(cuerpo));
    const recibida = Buffer.from(firma);
    if (
      esperada.length !== recibida.length ||
      !timingSafeEqual(esperada, recibida)
    )
      return null;
    try {
      const datos = JSON.parse(
        Buffer.from(cuerpo, 'base64url').toString('utf8'),
      ) as T;
      if (typeof datos?.venceMs !== 'number' || datos.venceMs < ahoraMs)
        return null;
      return datos;
    } catch {
      return null;
    }
  }

  private firma(cuerpo: string): string {
    return createHmac('sha256', this.claveFirma)
      .update(cuerpo)
      .digest('base64url');
  }
}
