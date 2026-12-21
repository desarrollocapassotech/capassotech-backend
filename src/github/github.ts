import { createHmac, timingSafeEqual } from 'crypto';

/** Hasta cuántos repositorios se asocian a un proyecto. */
export const MAXIMO_REPOS = 10;

/**
 * "owner/repo" en minúsculas a partir de lo que se pegue: "owner/repo", la URL del repo
 * (https://github.com/owner/repo, con .git o con más ruta) o la de clonar por SSH. Null si no es uno.
 */
export function normalizarRepo(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  let v = valor.trim();
  v = v.replace(/^git@github\.com:/i, '');
  v = v.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  v = v.replace(/[?#].*$/, '');
  const [owner, repo] = v.split('/');
  if (!owner || !repo) return null;
  const nombre = repo.replace(/\.git$/i, '');
  const valido = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
  if (!valido.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(nombre))
    return null;
  return `${owner}/${nombre}`.toLowerCase();
}

/** Códigos de tarea (VTO-612) que aparecen en un texto: mensaje, rama o título. En mayúsculas y sin repetir. */
export function codigosEn(
  ...textos: Array<string | null | undefined>
): string[] {
  const vistos = new Set<string>();
  for (const texto of textos) {
    if (!texto) continue;
    for (const m of texto.matchAll(
      /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{0,9}-\d{1,9})(?![A-Za-z0-9])/g,
    )) {
      vistos.add(m[1].toUpperCase());
    }
  }
  return [...vistos];
}

/** La firma X-Hub-Signature-256 de GitHub coincide con el cuerpo y el secreto. */
export function firmaValida(
  secreto: string,
  cuerpo: Buffer,
  firma: string | undefined,
): boolean {
  if (!secreto || !firma?.startsWith('sha256=')) return false;
  const esperada = Buffer.from(
    `sha256=${createHmac('sha256', secreto).update(cuerpo).digest('hex')}`,
  );
  const recibida = Buffer.from(firma);
  return (
    esperada.length === recibida.length && timingSafeEqual(esperada, recibida)
  );
}

/** Primera línea de un mensaje de commit, recortada. */
export const primeraLinea = (texto: string) =>
  (texto.split('\n')[0] ?? '').trim().slice(0, 300);
