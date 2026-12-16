import { randomBytes } from 'crypto';
import sanitizeHtml from 'sanitize-html';

// Reglas de la sección Documentos que no dependen de la base (con tests).

/** El HTML de un documento, ya saneado. Las imágenes van por URL, así que alcanza y sobra. */
export const TAMANIO_MAXIMO_HTML = 1024 * 1024;
export const LARGO_MAXIMO_TITULO = 200;
export const TAMANIO_MAXIMO_IMAGEN = 5 * 1024 * 1024;

/** Carpeta de Firebase Storage donde van las imágenes de los documentos. */
export const CARPETA_IMAGENES = 'documentos/imagenes';

/** El tipo de una imagen por sus primeros bytes (no por el nombre). Sin SVG: puede traer scripts. */
export function tipoDeImagen(
  bytes: Buffer,
): { mime: string; extension: string } | null {
  const empieza = (...b: number[]) => b.every((x, i) => bytes[i] === x);
  if (empieza(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return { mime: 'image/png', extension: 'png' };
  if (empieza(0xff, 0xd8, 0xff))
    return { mime: 'image/jpeg', extension: 'jpg' };
  if (empieza(0x47, 0x49, 0x46, 0x38))
    return { mime: 'image/gif', extension: 'gif' };
  if (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  )
    return { mime: 'image/webp', extension: 'webp' };
  return null;
}

const IMAGEN_PROPIA = new RegExp(
  '^https://firebasestorage\\.googleapis\\.com/v0/b/[a-z0-9._-]+/o/documentos%2Fimagenes%2F' +
    '[0-9a-f-]{36}\\.(png|jpg|gif|webp)\\?alt=media&(amp;)?token=[0-9a-f-]{36}$',
);

/** Solo se muestran imágenes que se subieron desde el editor (no de otros sitios). */
export const esImagenDeDocumento = (src: unknown) =>
  typeof src === 'string' && IMAGEN_PROPIA.test(src);

export function tituloValido(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const titulo = valor.replace(/\s+/g, ' ').trim();
  if (!titulo || titulo.length > LARGO_MAXIMO_TITULO) return null;
  return titulo;
}

/**
 * Deja solo lo que produce el editor (títulos, listas, tareas, tablas, código, links e imágenes
 * subidas desde el editor). Saca scripts, estilos, eventos e imágenes de afuera: lo que se guarda
 * se muestra a otros usuarios y en el enlace público.
 */
export function sanearHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      'p',
      'br',
      'hr',
      'h1',
      'h2',
      'h3',
      'h4',
      'strong',
      'b',
      'em',
      'i',
      'u',
      's',
      'mark',
      'ul',
      'ol',
      'li',
      'label',
      'input',
      'div',
      'blockquote',
      'code',
      'pre',
      'a',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'colgroup',
      'col',
      'img',
    ],
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      ul: ['data-type'],
      li: ['data-type', 'data-checked'],
      input: ['type', 'checked', 'disabled'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
      ol: ['start'],
      col: ['style'],
      img: ['src', 'alt', 'title'],
    },
    allowedStyles: { col: { 'min-width': [/^\d+px$/], width: [/^\d+px$/] } },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    allowedSchemesByTag: { img: ['https'] },
    exclusiveFilter: (frame) =>
      frame.tag === 'img' && !esImagenDeDocumento(frame.attribs.src),
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
      }),
      // En una lista de tareas solo puede haber casillas, y desactivadas al mostrarse.
      input: (_tag, attribs) => ({
        tagName: attribs.type === 'checkbox' ? 'input' : 'span',
        attribs:
          attribs.type === 'checkbox'
            ? {
                type: 'checkbox',
                disabled: 'disabled',
                ...('checked' in attribs ? { checked: 'checked' } : {}),
              }
            : {},
      }),
    },
  }).trim();
}

/** HTML saneado, o el motivo por el que no se puede guardar. */
export function contenidoValido(
  valor: unknown,
): { html: string } | { error: string } {
  if (valor === undefined || valor === null) return { html: '' };
  if (typeof valor !== 'string')
    return { error: 'El contenido tiene que ser texto.' };
  if (valor.length > TAMANIO_MAXIMO_HTML * 2) {
    return { error: 'El documento es demasiado largo. Dividilo en dos.' };
  }
  const html = sanearHtml(valor);
  if (html.length > TAMANIO_MAXIMO_HTML) {
    return { error: 'El documento es demasiado largo. Dividilo en dos.' };
  }
  return { html };
}

/** Token del enlace público: 32 caracteres al azar (192 bits), no se puede adivinar. */
export function nuevoTokenPublico(): string {
  return randomBytes(24).toString('base64url');
}

export function tokenPublicoValido(valor: unknown): valor is string {
  return typeof valor === 'string' && /^[A-Za-z0-9_-]{32}$/.test(valor);
}

/** Con cuántas direcciones se puede compartir un documento de una vez. */
export const MAXIMO_DESTINATARIOS = 20;

const CORREO =
  /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

/** El correo en minúsculas y sin espacios, o null si no parece un correo. */
export function correoValido(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const email = valor.trim().toLowerCase();
  return email.length <= 254 && CORREO.test(email) ? email : null;
}
