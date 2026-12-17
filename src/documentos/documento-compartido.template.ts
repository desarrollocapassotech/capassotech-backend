import { buildEmailShell, escapeHtml } from '../common/email-template.util';

function boton(url: string, texto: string, oscuro = true): string {
  const fondo = oscuro ? '#111827' : '#ffffff';
  const color = oscuro ? '#ffffff' : '#111827';
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:8px;">
    <tr>
      <td style="background-color:${fondo}; border:1px solid #111827; border-radius:8px;">
        <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block; padding:12px 24px; font-size:14px; font-weight:600; color:${color}; text-decoration:none;">${escapeHtml(texto)}</a>
      </td>
    </tr>
  </table>`;
}

/**
 * Mail que recibe alguien cuando le comparten un documento: el enlace público para verlo y,
 * si es del equipo, el acceso para editarlo en el tracker.
 */
export function correoDeDocumentoCompartido(datos: {
  quien: string;
  titulo: string;
  mensaje: string;
  enlacePublico: string;
  enlaceTracker?: string;
}): string {
  const mensaje = datos.mensaje
    ? `<p style="margin:0 0 20px; padding:12px 16px; background:#f9fafb; border-left:3px solid #d1d5db; font-size:14px; color:#374151; white-space:pre-line;">${escapeHtml(datos.mensaje)}</p>`
    : '';
  const edicion = datos.enlaceTracker
    ? `<p style="margin:24px 0 0; font-size:14px; color:#374151;">Como estás en el tracker, también lo podés editar:</p>
       ${boton(datos.enlaceTracker, 'Editar en el tracker', false)}`
    : '';
  return buildEmailShell({
    eyebrow: 'Documentos',
    title: datos.titulo,
    intro: `${datos.quien} te compartió este documento.`,
    bodyHtml: `${mensaje}${boton(datos.enlacePublico, 'Ver documento')}${edicion}`,
  });
}

/** Mail que reciben el creador y los compartidos cuando alguien edita el documento. */
export function correoDeDocumentoEditado(datos: {
  quien: string;
  titulo: string;
  enlace: string;
  puedeEditar: boolean;
}): string {
  return buildEmailShell({
    eyebrow: 'Documentos',
    title: datos.titulo,
    intro: `${datos.quien} editó este documento.`,
    bodyHtml: boton(
      datos.enlace,
      datos.puedeEditar ? 'Abrir en el tracker' : 'Ver documento',
    ),
  });
}
