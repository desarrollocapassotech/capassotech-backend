import { buildEmailShell, escapeHtml } from '../common/email-template.util';
import type { CcMoneda, CcSide } from '../database/entities';

export interface CargoQueVence {
  side: CcSide;
  cuentaId: string;
  cuenta: string;
  concepto: string;
  importe: number;
  pendiente: number;
  moneda: CcMoneda;
}

/** Cargo con saldo pendiente: con su vencimiento (si tiene) y si ya venció. */
export interface CargoPendiente extends CargoQueVence {
  vencimiento: string | null;
  vencido: boolean;
}

// Espacio duro (U+00A0) entre el símbolo y el número: algunos clientes de correo ignoran
// white-space:nowrap y cortaban "$" en una línea y el importe en otra.
const dinero = (n: number, moneda: CcMoneda) =>
  `${moneda === 'USD' ? 'US$' : '$'} ${n.toLocaleString('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fechaTexto = (ymd: string) => {
  const [a, m, d] = ymd.split('-');
  return `${d}/${m}/${a}`;
};

/** "2 cobros y 1 pago": solo lo que hay. */
function cobrosYPagos(cargos: CargoQueVence[]): string {
  const cobros = cargos.filter((c) => c.side === 'cliente').length;
  const pagos = cargos.length - cobros;
  return [
    cobros ? `${cobros} ${cobros === 1 ? 'cobro' : 'cobros'}` : '',
    pagos ? `${pagos} ${pagos === 1 ? 'pago' : 'pagos'}` : '',
  ]
    .filter(Boolean)
    .join(' y ');
}

export function vencimientosSubject(cargos: CargoQueVence[]): string {
  return `Hoy ${cargos.length === 1 ? 'vence' : 'vencen'} ${cobrosYPagos(cargos)} de la cuenta corriente`;
}

/** "Saldos vencidos: 3 cobros y 1 pago". */
export function vencidosSubject(cargos: CargoPendiente[]): string {
  return `Saldos vencidos: ${cobrosYPagos(cargos)}`;
}

/** Pantalla Cuenta corriente; con `cuentaId`, abierta en esa cuenta (los mismos parámetros que usa la pantalla). */
export function urlCuentaCorriente(urlBase: string, side?: CcSide, cuentaId?: string): string {
  const params = new URLSearchParams();
  if (side === 'colaborador') params.set('lado', 'colaborador');
  if (cuentaId) params.set('cuenta', cuentaId);
  const query = params.toString();
  return `${urlBase.replace(/\/+$/, '')}/admin/cuenta-corriente${query ? `?${query}` : ''}`;
}

function boton(url: string, texto: string): string {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:8px;">
    <tr>
      <td style="background-color:#111827; border-radius:8px;">
        <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block; padding:12px 24px; font-size:14px; font-weight:600; color:#ffffff; text-decoration:none;">${escapeHtml(texto)}</a>
      </td>
    </tr>
  </table>`;
}

function seccion(titulo: string, cargos: CargoQueVence[], urlBase: string): string {
  if (!cargos.length) return '';
  const celda = 'padding:10px 8px; font-size:14px; color:#111827; border-bottom:1px solid #f3f4f6; vertical-align:top;';
  const cabecera = 'padding:8px; font-size:11px; font-weight:700; letter-spacing:0.06em; text-transform:uppercase; color:#6b7280; border-bottom:1px solid #e5e7eb;';
  const filas = cargos
    .map(
      (c) => `
      <tr>
        <td style="${celda} font-weight:500;"><a href="${escapeHtml(urlCuentaCorriente(urlBase, c.side, c.cuentaId))}" target="_blank" style="color:#111827; text-decoration:underline;">${escapeHtml(c.cuenta)}</a></td>
        <td style="${celda}">${escapeHtml(c.concepto)}</td>
        <td style="${celda} text-align:right; white-space:nowrap; font-weight:600;">${escapeHtml(dinero(c.pendiente, c.moneda))}${
          c.pendiente < c.importe
            ? `<br/><span style="font-size:12px; font-weight:400; color:#6b7280;">de ${escapeHtml(dinero(c.importe, c.moneda))}</span>`
            : ''
        }</td>
      </tr>`,
    )
    .join('');
  return `
  <h2 style="margin:0 0 8px; font-size:15px; color:#111827;">${escapeHtml(titulo)}</h2>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin-bottom:24px;">
    <tr>
      <th align="left" style="${cabecera}">Cuenta</th>
      <th align="left" style="${cabecera}">Concepto</th>
      <th align="right" style="${cabecera}">Pendiente</th>
    </tr>${filas}
  </table>`;
}

export function buildVencimientosHtml(fecha: string, cargos: CargoQueVence[], urlBase: string): string {
  // Si todo es de colaboradores, el botón abre esa pestaña.
  const soloColaboradores = cargos.every((c) => c.side === 'colaborador');
  return buildEmailShell({
    eyebrow: 'Cuenta corriente',
    title: vencimientosSubject(cargos),
    intro: `Cargos que vencen hoy, ${fechaTexto(fecha)}, y siguen con saldo pendiente. Cada importe está en la moneda del cargo. Tocá el nombre de una cuenta para abrirla.`,
    bodyHtml:
      seccion('Cobros a clientes', cargos.filter((c) => c.side === 'cliente'), urlBase) +
      seccion('Pagos a colaboradores', cargos.filter((c) => c.side === 'colaborador'), urlBase) +
      boton(urlCuentaCorriente(urlBase, soloColaboradores ? 'colaborador' : undefined), 'Ver cuenta corriente'),
  });
}

/** dd/mm, con el año solo si no es el de `hoy`. */
function fechaCorta(ymd: string, hoy: string): string {
  const [a, m, d] = ymd.split('-');
  return a === hoy.slice(0, 4) ? `${d}/${m}` : `${d}/${m}/${a.slice(2)}`;
}

/** Tabla compacta del resumen semanal: una línea por cargo, la fecha en rojo si ya venció. */
function tablaPendientes(titulo: string, cargos: CargoPendiente[], urlBase: string, hoy: string): string {
  if (!cargos.length) return '';
  const celda = 'padding:7px 6px; font-size:13px; color:#111827; border-bottom:1px solid #f3f4f6;';
  const cabecera = 'padding:6px; font-size:10px; font-weight:700; letter-spacing:0.06em; text-transform:uppercase; color:#9ca3af; border-bottom:1px solid #e5e7eb;';
  const filas = cargos
    .map(
      (c) => `
      <tr>
        <td style="${celda}"><a href="${escapeHtml(urlCuentaCorriente(urlBase, c.side, c.cuentaId))}" target="_blank" style="color:#111827; text-decoration:none; font-weight:600;">${escapeHtml(c.cuenta)}</a></td>
        <td style="${celda} color:#4b5563;">${escapeHtml(c.concepto)}</td>
        <td style="${celda} white-space:nowrap; ${c.vencido ? 'color:#b91c1c; font-weight:600;' : 'color:#6b7280;'}">${
          c.vencimiento ? escapeHtml(fechaCorta(c.vencimiento, hoy)) : '—'
        }</td>
        <td style="${celda} text-align:right; white-space:nowrap; font-weight:600;">${escapeHtml(dinero(c.pendiente, c.moneda))}</td>
      </tr>`,
    )
    .join('');
  return `
  <p style="margin:0 0 4px; font-size:13px; font-weight:700; color:#111827;">${escapeHtml(titulo)}</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin-bottom:20px;">
    <tr>
      <th align="left" style="${cabecera}">Cuenta</th>
      <th align="left" style="${cabecera}">Concepto</th>
      <th align="left" style="${cabecera}">Vence</th>
      <th align="right" style="${cabecera}">Pendiente</th>
    </tr>${filas}
  </table>`;
}

/** Resumen semanal: solo los cargos vencidos que siguen con saldo pendiente, del más viejo al más nuevo. */
export function buildVencidosHtml(fecha: string, cargos: CargoPendiente[], urlBase: string): string {
  const soloColaboradores = cargos.every((c) => c.side === 'colaborador');
  return buildEmailShell({
    eyebrow: 'Resumen semanal',
    title: 'Saldos vencidos',
    intro: '',
    bodyHtml:
      tablaPendientes('Cobros a clientes', cargos.filter((c) => c.side === 'cliente'), urlBase, fecha) +
      tablaPendientes('Pagos a colaboradores', cargos.filter((c) => c.side === 'colaborador'), urlBase, fecha) +
      boton(urlCuentaCorriente(urlBase, soloColaboradores ? 'colaborador' : undefined), 'Ver cuenta corriente'),
  });
}

// ── Aviso mensual del retiro del dueño ──────────────────────────────────────

const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const mesLargo = (mes: string) => `${MESES_LARGOS[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;

export interface ResumenRetiro {
  mes: string;
  ingresos: number;
  egresos: number;
  flujoNeto: number;
  porcentaje: number | null;
  sugerido: number | null;
}

export function retiroSubject(r: ResumenRetiro): string {
  return `Cargá tu sueldo de ${mesLargo(r.mes)}`;
}

/** Recordatorio para cargar el retiro del mes que cerró, con el sugerido según el porcentaje fijado. */
export function buildRetiroHtml(r: ResumenRetiro, urlBase: string): string {
  const fila = (texto: string, valor: string, fuerte = false) => `
    <tr>
      <td style="padding:6px 0; font-size:14px; color:#374151;${fuerte ? ' font-weight:700;' : ''}">${escapeHtml(texto)}</td>
      <td style="padding:6px 0; font-size:14px; text-align:right; white-space:nowrap; color:#111827;${fuerte ? ' font-weight:700;' : ''}">${escapeHtml(valor)}</td>
    </tr>`;
  const sugerencia =
    r.sugerido == null
      ? `<p style="margin:16px 0 0; font-size:14px; color:#374151;">No hay un porcentaje fijado para sugerir el retiro: se fija en la fila "Retiro para sueldo" del Flujo de caja del Panel.</p>`
      : `<p style="margin:16px 0 0; font-size:15px; color:#111827;">Sugerido (${r.porcentaje}% del flujo neto): <strong>${escapeHtml(dinero(r.sugerido, 'ARS'))}</strong></p>`;
  const url = `${urlBase.replace(/\/$/, '')}/admin/retiro?${new URLSearchParams({ mes: r.mes })}`;
  return buildEmailShell({
    eyebrow: 'Flujo de caja',
    title: `Sueldo de ${mesLargo(r.mes)}`,
    intro: `Todavía no se cargó cuánto sacás para tu sueldo de ${mesLargo(r.mes)}. Lo que no retires queda para la empresa y pasa al mes siguiente.`,
    bodyHtml:
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb;">` +
      fila('Ingresos', dinero(r.ingresos, 'ARS')) +
      fila('Egresos', dinero(r.egresos, 'ARS')) +
      fila('Flujo neto del mes', dinero(r.flujoNeto, 'ARS'), true) +
      `</table>` +
      sugerencia +
      boton(url, 'Cargar el retiro'),
  });
}

/** Un mes del flujo de los próximos meses, en ARS. */
export interface FlujoDelMes {
  mes: string;
  ingresos: number;
  egresos: number;
  flujoNeto: number;
}

export function flujoNegativoSubject(meses: FlujoDelMes[]): string {
  const negativos = meses.filter((m) => m.flujoNeto < 0).map((m) => mesLargo(m.mes));
  return negativos.length === 1
    ? `Flujo de caja negativo en ${negativos[0]}`
    : `Flujo de caja negativo en ${negativos.slice(0, -1).join(', ')} y ${negativos[negativos.length - 1]}`;
}

/** Aviso de que el flujo proyectado de algún mes que viene da negativo, con los meses revisados. */
export function buildFlujoNegativoHtml(meses: FlujoDelMes[], urlBase: string): string {
  const celda = (valor: string, estilo = '') =>
    `<td style="padding:8px 0 8px 12px; font-size:14px; text-align:right; white-space:nowrap; color:#111827;${estilo}">${escapeHtml(valor)}</td>`;
  const filas = meses
    .map((m) => {
      const negativo = m.flujoNeto < 0;
      return `
    <tr style="border-bottom:1px solid #f3f4f6;${negativo ? ' background:#fef2f2;' : ''}">
      <td style="padding:8px 0 8px ${negativo ? 8 : 0}px; font-size:14px; color:#374151; text-transform:capitalize;">${escapeHtml(mesLargo(m.mes))}</td>
      ${celda(dinero(m.ingresos, 'ARS'))}
      ${celda(dinero(m.egresos, 'ARS'))}
      ${celda(dinero(m.flujoNeto, 'ARS'), negativo ? ' color:#b91c1c; font-weight:700; padding-right:8px;' : ' font-weight:600;')}
    </tr>`;
    })
    .join('');
  const encabezado = (texto: string, derecha = true) =>
    `<th style="padding:0 0 8px ${derecha ? 12 : 0}px; font-size:11px; font-weight:600; letter-spacing:0.06em; text-transform:uppercase; color:#9ca3af; text-align:${derecha ? 'right' : 'left'};">${texto}</th>`;
  return buildEmailShell({
    eyebrow: 'Flujo de caja',
    title: flujoNegativoSubject(meses),
    intro: 'Según lo proyectado, en estos meses sale más plata de la que entra. Montos en pesos, al TC de cada mes.',
    bodyHtml:
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">` +
      `<tr style="border-bottom:1px solid #e5e7eb;">${encabezado('Mes', false)}${encabezado('Ingresos')}${encabezado('Egresos')}${encabezado('Flujo neto')}</tr>` +
      filas +
      `</table>` +
      boton(`${urlBase.replace(/\/$/, '')}/admin`, 'Ver el flujo de caja'),
  });
}

