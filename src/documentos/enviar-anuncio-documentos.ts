// Email de una sola vez: presenta la sección Documentos a los colaboradores activos.
//
//   Prueba, a las direcciones que se pasen:
//     npx ts-node --transpile-only src/documentos/enviar-anuncio-documentos.ts alguien@ejemplo.com
//   A quién le llegaría, sin mandar nada:
//     npx ts-node --transpile-only src/documentos/enviar-anuncio-documentos.ts --todos --ver
//   A todos los colaboradores activos (un email por persona):
//     npx ts-node --transpile-only src/documentos/enviar-anuncio-documentos.ts --todos
//
// Lee la base de DATABASE_URL (solo para --todos) y no guarda nada.
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { enviarAUnoPorUno, mailsPorColaborador } from '../common/collaborator-emails';
import { LOGO_URL } from '../common/email-template.util';
import { ResendService } from '../common/resend.service';
import { CollaboratorEntity } from '../database/entities';

const ASUNTO = 'Nueva sección de Documentos en el tracker';

// Colores de la marca (los mismos de la app).
const CARBON = '#0d1520';
const CELESTE = '#49b5e6';
const GRIS = '#5b6573';

const funciones: { icono: string; titulo: string; texto: string }[] = [
  { icono: '📝', titulo: 'Con formato', texto: 'Títulos, listas, tablas e imágenes.' },
  { icono: '📁', titulo: 'Por proyecto', texto: 'Cada documento queda en su proyecto y lo ve el equipo.' },
  { icono: '🔗', titulo: 'Para compartir', texto: 'Por mail o con un link, también a gente de afuera.' },
  { icono: '📄', titulo: 'Para descargar', texto: 'En Word o PDF.' },
];

const pasos = [
  'Entrá a <strong>Documentos</strong> desde el menú.',
  'Tocá <strong>Nuevo documento</strong> y elegí el proyecto.',
  'Escribí y guardá.',
];

function html(url: string): string {
  const tarjetas = funciones
    .map(
      (f) => `
        <td width="50%" valign="top" style="padding:6px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f9fb; border:1px solid #e3ebf1; border-radius:12px;">
            <tr><td style="padding:18px 18px 16px;">
              <div style="font-size:26px; line-height:1;">${f.icono}</div>
              <p style="margin:12px 0 4px; font-size:15px; font-weight:700; color:${CARBON};">${f.titulo}</p>
              <p style="margin:0; font-size:13px; line-height:1.5; color:${GRIS};">${f.texto}</p>
            </td></tr>
          </table>
        </td>`,
    )
    .reduce<string[]>((filas, celda, i) => {
      if (i % 2 === 0) filas.push(celda);
      else filas[filas.length - 1] += celda;
      return filas;
    }, [])
    .map((fila) => `<tr>${fila}</tr>`)
    .join('');

  const listaPasos = pasos
    .map(
      (p, i) => `
        <tr>
          <td width="40" valign="top" style="padding:0 0 14px;">
            <div style="width:28px; height:28px; border-radius:999px; background:${CARBON}; color:#ffffff; font-size:13px; font-weight:700; line-height:28px; text-align:center;">${i + 1}</div>
          </td>
          <td valign="top" style="padding:4px 0 14px; font-size:14px; line-height:1.5; color:${CARBON};">${p}</td>
        </tr>`,
    )
    .join('');

  return `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background-color:#eef2f5; padding:32px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px; margin:0 auto; background:#ffffff; border-radius:16px; overflow:hidden; border:1px solid #e3e8ee;">
    <tr>
      <td style="background-color:${CARBON}; background-image:linear-gradient(135deg, ${CARBON} 0%, #14324a 100%); padding:28px 32px 36px;">
        <img src="${LOGO_URL}" alt="CapassoTech" height="32" style="display:block; height:32px; width:auto; background:#ffffff; border-radius:6px; padding:4px 8px;" />
        <h1 style="margin:28px 0 0; font-size:30px; line-height:1.15; color:#ffffff;">Nueva sección de Documentos</h1>
        <p style="margin:12px 0 0; font-size:15px; line-height:1.55; color:#c9d6e1;">Ahora podés escribir los documentos de cada proyecto en el tracker: minutas, requerimientos, manuales.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px;">
          <tr><td style="border-radius:10px; background:${CELESTE};">
            <a href="${url}" style="display:inline-block; padding:13px 26px; font-size:15px; font-weight:700; color:${CARBON}; text-decoration:none;">Ver Documentos</a>
          </td></tr>
        </table>
      </td>
    </tr>

    <tr><td style="padding:32px 26px 8px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${tarjetas}</table>
    </td></tr>

    <tr><td style="padding:20px 32px 32px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e3ebf1; border-radius:12px;">
        <tr><td style="padding:22px 22px 8px;">
          <p style="margin:0 0 16px; font-size:16px; font-weight:700; color:${CARBON};">Cómo crear uno</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${listaPasos}</table>
        </td></tr>
      </table>
    </td></tr>

    <tr>
      <td style="padding:16px 32px; background-color:#f6f8fa; border-top:1px solid #e3e8ee;">
        <p style="margin:0; font-size:12px; color:#9aa3ad;">TimeTracker de CapassoTech.</p>
      </td>
    </tr>
  </table>
</div>`.trim();
}

async function colaboradoresActivos(): Promise<CollaboratorEntity[]> {
  // Recién acá: la prueba no necesita la base.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fuente = (require('../database/data-source') as typeof import('../database/data-source')).default;
  await fuente.initialize();
  try {
    return await fuente.getRepository(CollaboratorEntity).find({ where: { active: true }, order: { name: 'ASC' } });
  } finally {
    await fuente.destroy();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const config = new ConfigService();
  const url = `${config.get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech'}/documentos`;
  const resend = new ResendService(config);

  if (args.includes('--todos')) {
    const grupos = mailsPorColaborador(await colaboradoresActivos());
    console.log(`Colaboradores activos con email: ${grupos.length}`);
    if (args.includes('--ver')) {
      grupos.forEach((g) => console.log(`  ${g.join(', ')}`));
      return;
    }
    const ok = await enviarAUnoPorUno(resend, grupos, { subject: ASUNTO, html: html(url) });
    console.log(ok ? 'Enviado.' : 'No salió ninguno.');
    return;
  }

  const to = args.filter((a) => a.includes('@'));
  if (!to.length) throw new Error('Pasá una dirección de email, o --todos.');
  const ok = await resend.send({ to, subject: `[Prueba] ${ASUNTO}`, html: html(url) });
  console.log(ok ? `Enviado a ${to.join(', ')}.` : 'No se envió.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
