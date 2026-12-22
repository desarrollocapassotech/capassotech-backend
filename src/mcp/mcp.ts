import { createHash, randomBytes, timingSafeEqual } from 'crypto';

// Funciones puras del MCP del tracker: OAuth (PKCE, tokens, redirecciones) y el pasaje de texto
// entre lo que escribe Claude y el HTML de las tareas.

/** Cuánto dura cada cosa. */
export const DURACION = {
  /** Desde que la app pide permiso hasta que la persona lo aprueba en el tracker. */
  solicitudMs: 15 * 60 * 1000,
  codigoMs: 5 * 60 * 1000,
  accesoSeg: 8 * 60 * 60,
  /** Una conexión que no se usa en este tiempo deja de poder renovarse. */
  sinUsoMs: 90 * 24 * 60 * 60 * 1000,
};

/** Versiones del protocolo MCP que entiende el servidor; la primera es la que usa por defecto. */
export const VERSIONES_MCP = [
  '2025-06-18',
  '2025-11-25',
  '2025-03-26',
  '2024-11-05',
];

export const nuevoSecreto = () => randomBytes(32).toString('base64url');
export const nuevoId = () => randomBytes(16).toString('base64url');
export const hashDe = (valor: string) =>
  createHash('sha256').update(valor).digest('base64url');

/** PKCE S256: el verificador que manda la app al canjear el código coincide con el desafío. */
export function pkceValido(verificador: unknown, desafio: string): boolean {
  if (typeof verificador !== 'string') return false;
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verificador)) return false;
  const a = Buffer.from(hashDe(verificador));
  const b = Buffer.from(desafio);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Adónde puede volver una app después del permiso: https, o http solo en la propia máquina
 * (Claude Code abre un puerto local). Sin fragmento ni usuario.
 */
export function redireccionValida(valor: unknown): string | null {
  if (typeof valor !== 'string' || valor.length > 500) return null;
  let u: URL;
  try {
    u = new URL(valor);
  } catch {
    return null;
  }
  if (u.hash || u.username || u.password) return null;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol === 'https:') return valor;
  if (u.protocol === 'http:' && local) return valor;
  return null;
}

/** La URL a la que vuelve la app con el código (o el error), conservando su query. */
export function urlDeVuelta(
  redirect: string,
  params: Record<string, string | null | undefined>,
): string {
  const u = new URL(redirect);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) u.searchParams.set(k, v);
  }
  return u.toString();
}

/** Nombre de la app que se registró, para mostrarlo en el permiso y en las conexiones. */
export function nombreDeApp(valor: unknown): string {
  const n = typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim() : '';
  return (n || 'Claude').slice(0, 80);
}

// ---------- Tareas ----------

/** Código de tarea (GYM-12) o id (uuid) a partir de lo que se pegue: el código, el link o el id. */
export function referenciaDeTarea(
  valor: unknown,
): { codigo: string } | { id: string } | null {
  if (typeof valor !== 'string') return null;
  const v = valor.trim();
  const uuid =
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(v);
  if (uuid) return { id: uuid[1].toLowerCase() };
  const codigo =
    /(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,9})(?![0-9])/.exec(
      ` ${v}`,
    );
  if (!codigo) return null;
  const n = Number(codigo[2]);
  return n > 0 ? { codigo: `${codigo[1].toUpperCase()}-${n}` } : null;
}

/** Para comparar nombres sin mayúsculas ni acentos. */
export const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const escapar = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Negrita, cursiva, código y links dentro de una línea (ya escapada). */
function enLinea(s: string): string {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_m, texto: string, url: string) =>
        `<a href="${url.replace(/&amp;/g, '&').replace(/"/g, '%22')}">${texto}</a>`,
    );
}

/**
 * Markdown simple (lo que escribe Claude) a HTML para el editor de tareas: párrafos, títulos,
 * listas, casillas, bloques de código, negrita, cursiva, código y links. Después se sanea igual
 * que lo que se carga a mano.
 */
export function markdownAHtml(texto: unknown): string {
  if (typeof texto !== 'string' || !texto.trim()) return '';
  const lineas = texto.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let parrafo: string[] = [];
  type Lista = { tipo: 'ul' | 'ol' | 'tareas'; items: string[] };
  let lista = null as Lista | null;

  const cerrarParrafo = () => {
    if (parrafo.length) out.push(`<p>${parrafo.join('<br>')}</p>`);
    parrafo = [];
  };
  const cerrarLista = () => {
    if (!lista) return;
    if (lista.tipo === 'tareas') {
      out.push(`<ul data-type="taskList">${lista.items.join('')}</ul>`);
    } else {
      out.push(
        `<${lista.tipo}>${lista.items.map((i) => `<li><p>${i}</p></li>`).join('')}</${lista.tipo}>`,
      );
    }
    lista = null;
  };

  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i];
    if (/^\s*```/.test(linea)) {
      cerrarParrafo();
      cerrarLista();
      const codigo: string[] = [];
      i++;
      while (i < lineas.length && !/^\s*```/.test(lineas[i]))
        codigo.push(lineas[i++]);
      out.push(`<pre><code>${escapar(codigo.join('\n'))}</code></pre>`);
      continue;
    }
    if (!linea.trim()) {
      cerrarParrafo();
      cerrarLista();
      continue;
    }
    const titulo = /^\s*(#{1,4})\s+(.*)$/.exec(linea);
    if (titulo) {
      cerrarParrafo();
      cerrarLista();
      const nivel = Math.min(4, titulo[1].length + 1);
      out.push(`<h${nivel}>${enLinea(escapar(titulo[2]))}</h${nivel}>`);
      continue;
    }
    const casilla = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(linea);
    const vineta = /^\s*[-*•]\s+(.*)$/.exec(linea);
    const numero = /^\s*\d+[.)]\s+(.*)$/.exec(linea);
    if (casilla || vineta || numero) {
      cerrarParrafo();
      const tipo: Lista['tipo'] = casilla ? 'tareas' : vineta ? 'ul' : 'ol';
      if (lista?.tipo !== tipo) cerrarLista();
      lista ??= { tipo, items: [] };
      if (casilla) {
        const hecho = casilla[1] !== ' ';
        lista.items.push(
          `<li data-type="taskItem" data-checked="${hecho}"><p>${enLinea(escapar(casilla[2]))}</p></li>`,
        );
      } else {
        lista.items.push(enLinea(escapar((vineta ?? numero)![1])));
      }
      continue;
    }
    cerrarLista();
    parrafo.push(enLinea(escapar(linea.trim())));
  }
  cerrarParrafo();
  cerrarLista();
  return out.join('');
}

const ENTIDADES: Record<string, string> = {
  nbsp: ' ',
  lt: '<',
  gt: '>',
  quot: '"',
  amp: '&',
  '#39': "'",
  apos: "'",
};

/**
 * HTML de una tarea o comentario a texto plano corto para Claude: conserva renglones, listas,
 * links y código; las imágenes quedan como [imagen]. Recorta en `largo` caracteres.
 */
export function htmlATexto(
  html: string | null | undefined,
  largo = 6000,
): string {
  if (!html) return '';
  let s = html
    .replace(/<\/p>\s*<\/li>/gi, '</li>')
    .replace(
      /<pre[^>]*>([\s\S]*?)<\/pre>/gi,
      (_m, c: string) => `\n\`\`\`\n${c.replace(/<[^>]+>/g, '')}\n\`\`\`\n`,
    )
    .replace(/<img[^>]*>/gi, '[imagen]')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(
      /<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, url: string, texto: string) => {
        const t = texto.replace(/<[^>]+>/g, '').trim();
        return t && t !== url ? `${t} (${url})` : url;
      },
    )
    .replace(/<li[^>]*data-checked="true"[^>]*>/gi, '\n- [x] ')
    .replace(/<li[^>]*data-checked="false"[^>]*>/gi, '\n- [ ] ')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<h[1-4][^>]*>/gi, '\n# ')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-4]|tr|ul|ol|blockquote|div)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(
      /&(#39|[a-z]+);/gi,
      (m, e: string) => ENTIDADES[e.toLowerCase()] ?? m,
    )
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)));
  s = s
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n(- (?:\[[ x]\] )?)\n/g, '\n$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s.length > largo ? `${s.slice(0, largo - 1)}…` : s;
}

/** Fecha corta (AAAA-MM-DD) para las respuestas. */
export const dia = (d: Date | string | null | undefined) =>
  d ? new Date(d).toISOString().slice(0, 10) : '';
