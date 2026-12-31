// Panel general de proyectos (solo admin): lee GET /admin/resumen de cada proyecto
// (contrato 1, ver el doc "Panel general: contrato de API por proyecto v1") y lo
// normaliza. Acá viven las reglas puras; el servicio pide y guarda.

/** Proyectos del panel. Sumar uno = una línea acá y sus dos variables en Render. */
export const PROYECTOS_PANEL = [
  {
    id: 'faktia',
    nombre: 'Faktia',
    varUrl: 'PANEL_FAKTIA_URL',
    varClave: 'PANEL_FAKTIA_CLAVE',
  },
  {
    id: 'vialto',
    nombre: 'Vialto',
    varUrl: 'PANEL_VIALTO_URL',
    varClave: 'PANEL_VIALTO_CLAVE',
  },
] as const;

export type NivelEstado = 'ok' | 'aviso' | 'caido';
export type GrupoMetrica = 'uso' | 'negocio' | 'tecnico';

export interface ChequeoPanel {
  id: string;
  nombre: string;
  nivel: NivelEstado;
  detalle: string | null;
  latenciaMs: number | null;
}

export interface MetricaPanel {
  id: string;
  nombre: string;
  valor: number;
  unidad: string;
  grupo: GrupoMetrica;
  variacion: number | null;
}

/** Lo que el tracker se queda de la respuesta de un proyecto (nada más pasa al navegador). */
export interface ResumenProyecto {
  generadoEn: string | null;
  estado: {
    nivel: NivelEstado;
    detalle: string | null;
    chequeos: ChequeoPanel[];
  };
  version: {
    commit: string | null;
    rama: string | null;
    desplegadoEn: string | null;
  };
  metricas: MetricaPanel[];
  enlaceAdmin: string | null;
}

/** Cómo se ve un proyecto en el panel. */
export type EstadoTarjeta = NivelEstado | 'sin_respuesta' | 'sin_configurar';

export interface ProyectoPanel {
  id: string;
  nombre: string;
  estado: EstadoTarjeta;
  /** El último resumen que llegó bien (puede ser viejo si ahora no responde). */
  resumen: ResumenProyecto | null;
  /** Cuándo llegó ese resumen. */
  obtenidoEn: string | null;
  /** Por qué no se pudo actualizar, en pocas palabras. */
  error: string | null;
}

const NIVELES: NivelEstado[] = ['ok', 'aviso', 'caido'];
const GRUPOS: GrupoMetrica[] = ['uso', 'negocio', 'tecnico'];
const MAX_CHEQUEOS = 10;
const MAX_METRICAS = 12;

type Json = Record<string, unknown>;

const esObjeto = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const texto = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

const numero = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const nivel = (v: unknown): NivelEstado =>
  NIVELES.includes(v as NivelEstado) ? (v as NivelEstado) : 'aviso';

const fecha = (v: unknown): string | null => {
  const t = texto(v, 40);
  return t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : null;
};

/** Solo un link https: el botón "Abrir" no puede llevar a otra cosa. */
export const enlaceSeguro = (v: unknown): string | null => {
  const t = texto(v, 300);
  if (!t) return null;
  try {
    const u = new URL(t);
    return u.protocol === 'https:' && !u.username && !u.password
      ? u.toString()
      : null;
  } catch {
    return null;
  }
};

/**
 * Normaliza la respuesta de un proyecto. Ignora lo que no conoce y descarta lo que
 * no tiene la forma del contrato. Devuelve null si no es un resumen.
 */
export function normalizarResumen(body: unknown): ResumenProyecto | null {
  if (!esObjeto(body) || !esObjeto(body.estado)) return null;
  const chequeos = (
    Array.isArray(body.estado.chequeos) ? body.estado.chequeos : []
  )
    .filter(esObjeto)
    .slice(0, MAX_CHEQUEOS)
    .map((c) => ({
      id: texto(c.id, 40) ?? 'chequeo',
      nombre: texto(c.nombre, 60) ?? texto(c.id, 60) ?? 'Chequeo',
      nivel: nivel(c.nivel),
      detalle: texto(c.detalle, 160),
      latenciaMs: numero(c.latenciaMs),
    }));
  const metricas = (Array.isArray(body.metricas) ? body.metricas : [])
    .filter(esObjeto)
    .filter((m) => numero(m.valor) !== null && texto(m.id, 60))
    .slice(0, MAX_METRICAS)
    .map((m) => ({
      id: texto(m.id, 60) as string,
      nombre: texto(m.nombre, 80) ?? (texto(m.id, 80) as string),
      valor: m.valor as number,
      unidad: texto(m.unidad, 30) ?? '',
      grupo: GRUPOS.includes(m.grupo as GrupoMetrica)
        ? (m.grupo as GrupoMetrica)
        : 'tecnico',
      variacion: esObjeto(m.variacion) ? numero(m.variacion.valor) : null,
    }));
  const version = esObjeto(body.version) ? body.version : {};
  const enlaces = esObjeto(body.enlaces) ? body.enlaces : {};
  return {
    generadoEn: fecha(body.generadoEn),
    estado: {
      nivel: nivel(body.estado.nivel),
      detalle: texto(body.estado.detalle, 160),
      chequeos,
    },
    version: {
      commit: texto(version.commit, 40),
      rama: texto(version.rama, 60),
      desplegadoEn: fecha(version.desplegadoEn),
    },
    metricas,
    enlaceAdmin: enlaceSeguro(enlaces.admin),
  };
}

/**
 * El link del proyecto: la URL base de su API más /admin/resumen. Solo https (http
 * se acepta para localhost, para probar en la compu).
 */
export function urlResumen(base: string | undefined): string | null {
  const limpia = base?.trim().replace(/\/+$/, '');
  if (!limpia) return null;
  try {
    const u = new URL(`${limpia}/admin/resumen`);
    const local = ['localhost', '127.0.0.1'].includes(u.hostname);
    return u.protocol === 'https:' || (local && u.protocol === 'http:')
      ? u.toString()
      : null;
  } catch {
    return null;
  }
}
