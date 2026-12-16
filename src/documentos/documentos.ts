import sanitizeHtml from 'sanitize-html';
import {
  PROJECT_DOCUMENT_CATEGORIES,
  type ProjectDocumentCategory,
} from '../database/entities/project-document.entity';

// Reglas de la sección Documentos que no dependen de la base ni de Storage (con tests).

export const TAMANIO_MAXIMO_ARCHIVO = 20 * 1024 * 1024;
/** El HTML de un documento de texto, ya saneado. Sin imágenes, alcanza y sobra. */
export const TAMANIO_MAXIMO_HTML = 1024 * 1024;
export const LARGO_MAXIMO_TITULO = 200;

export interface TipoDeDocumento {
  extension: 'pdf' | 'docx' | 'doc';
  contentType: string;
}

const PDF: TipoDeDocumento = {
  extension: 'pdf',
  contentType: 'application/pdf',
};
const DOCX: TipoDeDocumento = {
  extension: 'docx',
  contentType:
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const DOC: TipoDeDocumento = {
  extension: 'doc',
  contentType: 'application/msword',
};

export const TIPO_POR_EXTENSION: Record<string, string> = {
  pdf: PDF.contentType,
  docx: DOCX.contentType,
  doc: DOC.contentType,
};

/**
 * Qué es el archivo según sus primeros bytes, no según lo que dice el navegador. Un .docx es un
 * zip: se acepta solo si el nombre termina en .docx, para no tomar cualquier zip como Word.
 */
export function tipoDeDocumento(
  buffer: Buffer,
  nombre: string,
): TipoDeDocumento | null {
  if (buffer.length < 8) return null;
  const extension = nombre.toLowerCase().split('.').pop() ?? '';
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return PDF;
  const esZip =
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  if (esZip && extension === 'docx' && buffer.includes(Buffer.from('word/')))
    return DOCX;
  const esOle = buffer
    .subarray(0, 8)
    .equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (esOle && extension === 'doc') return DOC;
  return null;
}

/** multer entrega el nombre en latin1. Sin barras ni caracteres de control. */
export function nombreDeArchivo(original: string): string {
  const utf8 = Buffer.from(original, 'latin1').toString('utf8');
  const limpio = Array.from(utf8)
    .filter((c) => {
      const codigo = c.charCodeAt(0);
      return codigo > 0x1f && codigo !== 0x7f && c !== '/' && c !== '\\';
    })
    .join('')
    .trim();
  return limpio.slice(0, 200) || 'documento';
}

/** El título sin el nombre de la extensión, para cuando se sube un archivo sin título. */
export function tituloDesdeArchivo(nombre: string): string {
  return nombre.replace(/\.(pdf|docx?|PDF|DOCX?)$/, '').trim() || nombre;
}

export function tituloValido(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const titulo = valor.replace(/\s+/g, ' ').trim();
  if (!titulo || titulo.length > LARGO_MAXIMO_TITULO) return null;
  return titulo;
}

export function categoriaValida(
  valor: unknown,
): ProjectDocumentCategory | null {
  if (valor === undefined || valor === null || valor === '') return 'general';
  return PROJECT_DOCUMENT_CATEGORIES.includes(valor as ProjectDocumentCategory)
    ? (valor as ProjectDocumentCategory)
    : null;
}

/**
 * Deja solo lo que produce el editor (títulos, listas, tareas, tablas, código, links). Saca
 * scripts, estilos, eventos e imágenes: lo que se guarda se muestra a otros usuarios.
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
    },
    allowedStyles: { col: { 'min-width': [/^\d+px$/], width: [/^\d+px$/] } },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href'],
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

/** Nombre del archivo para el encabezado Content-Disposition (con acentos). */
export function contentDisposition(
  nombre: string,
  modo: 'inline' | 'attachment',
): string {
  const ascii = nombre.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  return `${modo}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nombre)}`;
}
