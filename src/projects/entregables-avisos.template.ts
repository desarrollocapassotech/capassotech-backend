import {
  buildEmailRowsTable,
  buildEmailShell,
  escapeHtml,
} from '../common/email-template.util';
import { fechaLarga } from '../vacaciones/vacaciones.fechas';

/** semana: faltan 7 días · tres-dias: faltan 3 · hoy: vence hoy · vencido: ya venció y sigue sin marcarse. */
export type TipoDeAvisoEntregable = 'semana' | 'tres-dias' | 'hoy' | 'vencido';

export interface DatosAvisoEntregable {
  entregable: string;
  proyecto: string;
  cliente: string | null;
  /** yyyy-MM-dd */
  vence: string;
  /** Días que faltan (negativo si ya venció). */
  dias: number;
  /** Dónde se marca como hecho: el Panel general del PM o el Dashboard del admin. */
  url: string;
}

const deQuien = (d: DatosAvisoEntregable) =>
  d.cliente && d.cliente !== d.proyecto
    ? `${d.cliente} · ${d.proyecto}`
    : d.proyecto;

const atraso = (dias: number) => {
  const n = Math.abs(dias);
  return n === 1 ? 'hace 1 día' : `hace ${n} días`;
};

export function asuntoAvisoEntregable(
  tipo: TipoDeAvisoEntregable,
  d: DatosAvisoEntregable,
): string {
  if (tipo === 'semana')
    return `En una semana vence "${d.entregable}" (${deQuien(d)})`;
  if (tipo === 'tres-dias')
    return `En 3 días vence "${d.entregable}" (${deQuien(d)})`;
  if (tipo === 'hoy') return `Hoy vence "${d.entregable}" (${deQuien(d)})`;
  return `"${d.entregable}" venció ${atraso(d.dias)} y no está marcado como hecho`;
}

export function htmlAvisoEntregable(
  tipo: TipoDeAvisoEntregable,
  d: DatosAvisoEntregable,
): string {
  const intro =
    tipo === 'semana'
      ? 'Falta una semana para la fecha de este entregable. Es un buen momento para ver si llega.'
      : tipo === 'tres-dias'
        ? 'Faltan 3 días para la fecha de este entregable.'
        : tipo === 'hoy'
          ? 'Hoy es la fecha de este entregable. Si ya se entregó, marcalo como hecho en el tracker para que deje de figurar en los vencimientos.'
          : `La fecha de este entregable pasó ${atraso(d.dias)} y sigue sin marcarse. Si ya se entregó, marcalo como hecho; si no, conviene acordar una fecha nueva.`;

  const filas: [string, string][] = [
    ['Entregable', d.entregable],
    ['Proyecto', d.proyecto],
  ];
  if (d.cliente && d.cliente !== d.proyecto) filas.push(['Cliente', d.cliente]);
  filas.push(['Vence', fechaLarga(d.vence)]);

  const boton = `<p style="margin:24px 0 0;"><a href="${escapeHtml(d.url)}" target="_blank" style="display:inline-block; background:#0d1520; color:#ffffff; text-decoration:none; font-weight:600; padding:12px 20px; border-radius:6px;">${
    tipo === 'hoy' || tipo === 'vencido'
      ? 'Marcar como hecho'
      : 'Ver vencimientos'
  }</a></p>`;

  return buildEmailShell({
    eyebrow: 'Vencimientos de proyectos',
    title: asuntoAvisoEntregable(tipo, d),
    intro,
    bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${buildEmailRowsTable(filas)}</table>${boton}`,
  });
}

export interface DatosEntregableHecho {
  entregable: string;
  proyecto: string;
  cliente: string | null;
  /** yyyy-MM-dd */
  vence: string;
  /** Quién lo marcó (el PM). */
  quien: string;
  url: string;
}

export const asuntoEntregableHecho = (d: DatosEntregableHecho) =>
  `${d.quien} marcó como hecho "${d.entregable}"`;

export function htmlEntregableHecho(d: DatosEntregableHecho): string {
  const filas: [string, string][] = [
    ['Entregable', d.entregable],
    ['Proyecto', d.proyecto],
  ];
  if (d.cliente && d.cliente !== d.proyecto) filas.push(['Cliente', d.cliente]);
  filas.push(['Vencía', fechaLarga(d.vence)], ['Lo marcó', d.quien]);
  const boton = `<p style="margin:24px 0 0;"><a href="${escapeHtml(d.url)}" target="_blank" style="display:inline-block; background:#0d1520; color:#ffffff; text-decoration:none; font-weight:600; padding:12px 20px; border-radius:6px;">Ver vencimientos</a></p>`;
  return buildEmailShell({
    eyebrow: 'Vencimientos de proyectos',
    title: asuntoEntregableHecho(d),
    intro: `${d.quien} avisó en el tracker que este entregable ya está hecho, así que dejó de figurar en los vencimientos.`,
    bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${buildEmailRowsTable(filas)}</table>${boton}`,
  });
}

/**
 * Qué aviso le toca hoy a un entregable pendiente, según los días que faltan: 7, 3, 0 o, ya vencido,
 * al día siguiente y después una vez por semana (-1, -8, -15...) hasta que se marque como hecho.
 */
export function avisoDelDia(dias: number): TipoDeAvisoEntregable | null {
  if (dias === 7) return 'semana';
  if (dias === 3) return 'tres-dias';
  if (dias === 0) return 'hoy';
  if (dias < 0 && (-dias - 1) % 7 === 0) return 'vencido';
  return null;
}
