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

/** A qué columna lleva un PR a sus tareas. */
export type DestinoPorPR = 'revision' | 'hecho';

/** Ramas donde un PR mergeado da la tarea por terminada. */
const RAMAS_FINALES = ['develop', 'main', 'master'];

/**
 * Qué hace un evento de PR con sus tareas: abrirlo (o sacarlo de borrador) las pasa a revisión y
 * mergearlo a una rama principal las termina. Null: no las mueve (un push más, una edición, un
 * PR cerrado sin mergear), así no se pisa lo que alguien haya movido a mano.
 */
export function destinoPorPR(
  accion: string | undefined,
  pr: { merged?: boolean; draft?: boolean; base?: { ref?: string } },
): DestinoPorPR | null {
  if (accion === 'closed') {
    return pr.merged && RAMAS_FINALES.includes(pr.base?.ref ?? '')
      ? 'hecho'
      : null;
  }
  const abre = ['opened', 'reopened', 'ready_for_review'];
  return accion && abre.includes(accion) && !pr.draft ? 'revision' : null;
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

/** Tipos de commit (feat:, fix:…) que hablan del código y no de lo trabajado para quien lee las horas. */
const TIPOS_INTERNOS = new Set([
  'chore',
  'ci',
  'build',
  'test',
  'tests',
  'style',
  'docs',
  'refactor',
  'perf',
  'lint',
  'deps',
  'release',
  'wip',
]);
const TIPOS_ARREGLO = new Set(['fix', 'bugfix', 'hotfix']);
const TIPOS_NUEVO = new Set(['feat', 'feature']);

/** Mensajes que no dicen nada: no se sugieren. */
const VACIOS =
  /^(wip|fix|fixes|update|updates|cambios?|ajustes?|varios|test|prueba|\.+)$/i;

/** Largo máximo de la sugerencia (es un comentario de horas, no un informe). */
export const MAXIMO_SUGERENCIA = 220;

/**
 * Un mensaje de commit en palabras para quien lee las horas: sin el tipo (feat:, fix(auth):), sin
 * códigos de tarea ni números de PR, sin nombres de archivo. Interna: un commit de mantenimiento
 * (chore, refactor, test…). Null: un merge, un revert o un mensaje que no dice nada.
 */
export function fraseDeCommit(
  mensaje: string,
): { texto: string; interna: boolean } | null {
  let t = primeraLinea(mensaje);
  if (!t || /^(merge|revert)\b/i.test(t)) return null;
  let interna = false;
  let prefijo = '';
  const tipo = /^([A-Za-z]+)(?:\([^)]*\))?!?:\s*/.exec(t);
  const nombre = tipo?.[1].toLowerCase() ?? '';
  if (
    tipo &&
    (TIPOS_INTERNOS.has(nombre) ||
      TIPOS_ARREGLO.has(nombre) ||
      TIPOS_NUEVO.has(nombre))
  ) {
    t = t.slice(tipo[0].length);
    interna = TIPOS_INTERNOS.has(nombre);
    if (TIPOS_ARREGLO.has(nombre)) prefijo = 'Arreglo: ';
  }
  t = t
    // Emojis de GitHub (:sparkles:) y emojis.
    .replace(/:[a-z0-9_+-]+:/gi, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    // Códigos de tarea ([VTO-12], VTO-12) y números de PR (#123).
    .replace(
      /\[?(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]{0,9}-\d{1,9}(?![A-Za-z0-9])\]?/g,
      ' ',
    )
    .replace(/\(?#\d+\)?/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    // Nombres de archivo y rutas.
    .replace(
      /\S+\.(?:tsx?|jsx?|json|css|scss|html|md|ya?ml|py|java|cs|sql|php|go|rb|kt|swift|dart)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;,.\-–—|/]+|[\s:;,\-–—|/]+$/g, '')
    .replace(/\.+$/, '')
    .trim();
  if (t.length < 3 || VACIOS.test(t)) return null;
  t = prefijo + t;
  return { texto: t.charAt(0).toUpperCase() + t.slice(1), interna };
}

/**
 * Comentario sugerido para cargar horas a partir de los mensajes de commit (los más viejos
 * primero): las frases sin repetir, hasta MAXIMO_SUGERENCIA caracteres. Si solo hubo commits de
 * mantenimiento, lo dice en general. Null si no hay nada que sugerir.
 */
export function sugerenciaDeCommits(mensajes: string[]): string | null {
  const visibles: string[] = [];
  const vistas = new Set<string>();
  let internas = 0;
  for (const m of mensajes) {
    const f = fraseDeCommit(m);
    if (!f) continue;
    if (f.interna) {
      internas++;
      continue;
    }
    const clave = f.texto.toLowerCase();
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    visibles.push(f.texto);
  }
  if (!visibles.length)
    return internas ? 'Mejoras internas y mantenimiento.' : null;
  let texto = '';
  for (const frase of visibles) {
    const siguiente = texto ? `${texto} ${frase}.` : `${frase}.`;
    if (siguiente.length > MAXIMO_SUGERENCIA) break;
    texto = siguiente;
  }
  if (!texto) {
    // La primera sola ya es larga: se corta en una palabra.
    const corte = visibles[0].slice(0, MAXIMO_SUGERENCIA - 1);
    texto = `${corte.slice(0, corte.lastIndexOf(' ') > 40 ? corte.lastIndexOf(' ') : corte.length)}…`;
  }
  return texto;
}

/** Fecha (AAAA-MM-DD) de un momento en Argentina. */
export const fechaArgentina = (d: Date) =>
  d.toLocaleDateString('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  });

/**
 * Qué commits usar para el comentario de una carga de horas del día `fecha` (AAAA-MM-DD,
 * Argentina): los de ese día; si ese día no hubo, los últimos 5 hasta ese día. Sin fecha, hoy.
 * Devuelve los mensajes de los más viejos a los más nuevos.
 */
export function commitsParaLaCarga(
  commits: Array<{ title: string; occurredAt: Date }>,
  fecha?: string,
  ahora = new Date(),
): string[] {
  const dia = fecha ?? fechaArgentina(ahora);
  const orden = [...commits].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const delDia = orden.filter((c) => fechaArgentina(c.occurredAt) === dia);
  const elegidos = delDia.length
    ? delDia
    : orden.filter((c) => fechaArgentina(c.occurredAt) <= dia).slice(-5);
  return elegidos.map((c) => c.title);
}
