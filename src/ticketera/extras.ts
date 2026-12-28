// Funciones puras de etiquetas, criterios y dependencias de las tareas.
import type { Criterio } from '../database/entities';

export const MAXIMO_ETIQUETAS = 10;
export const LARGO_ETIQUETA = 30;
export const MAXIMO_CRITERIOS = 50;
export const LARGO_CRITERIO = 500;

/** La tabla todavía no existe: falta correr la migración. */
export const sinTablas = (e: unknown) =>
  (e as { code?: string } | null)?.code === '42P01';

/** Etiquetas limpias, en minúsculas y sin repetir. Null si no es una lista válida. */
export function etiquetasValidas(valor: unknown): string[] | null {
  if (!Array.isArray(valor)) return null;
  const limpias = new Set<string>();
  for (const x of valor) {
    if (typeof x !== 'string') return null;
    const e = x.replace(/\s+/g, ' ').trim().toLowerCase();
    if (e.length > LARGO_ETIQUETA) return null;
    if (e) limpias.add(e);
  }
  return limpias.size > MAXIMO_ETIQUETAS ? null : [...limpias];
}

export function criteriosValidos(valor: unknown): Criterio[] | null {
  if (!Array.isArray(valor) || valor.length > MAXIMO_CRITERIOS) return null;
  const lista: Criterio[] = [];
  for (const x of valor as Array<Partial<Criterio> | null>) {
    if (typeof x?.texto !== 'string') return null;
    const texto = x.texto.trim();
    if (!texto || texto.length > LARGO_CRITERIO) return null;
    lista.push({ texto, hecho: x.hecho === true });
  }
  return lista;
}

/**
 * Si `bloqueante` ya depende (directa o indirectamente) de `bloqueada`, agregar la dependencia
 * dejaría a las dos esperándose. `bloqueantesDe` da de quiénes depende cada tarea.
 */
export async function formaCiclo(
  bloqueada: string,
  bloqueante: string,
  bloqueantesDe: (ids: string[]) => Promise<string[]>,
): Promise<boolean> {
  const vistas = new Set<string>();
  let frente = [bloqueante];
  while (frente.length) {
    if (frente.includes(bloqueada)) return true;
    frente.forEach((id) => vistas.add(id));
    frente = (await bloqueantesDe(frente)).filter((id) => !vistas.has(id));
  }
  return false;
}
