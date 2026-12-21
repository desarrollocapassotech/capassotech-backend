// Manda un ejemplo de cada aviso de vencimiento de entregables (una semana antes, 3 días antes,
// el mismo día y vencido) y del aviso al admin cuando un PM lo marca como hecho, a las direcciones
// que se pasen, para ver cómo se ven. Usa datos de
// ejemplo: no lee ni guarda nada en la base.
//
//   npx ts-node --transpile-only src/projects/enviar-prueba-entregables.ts alguien@ejemplo.com
//
// Con --hecho manda solo el aviso de "marcado como hecho".
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { ResendService } from '../common/resend.service';
import { hoyEnArgentina, sumarDias } from '../vacaciones/vacaciones.fechas';
import {
  asuntoAvisoEntregable,
  asuntoEntregableHecho,
  htmlAvisoEntregable,
  htmlEntregableHecho,
  type TipoDeAvisoEntregable,
} from './entregables-avisos.template';

async function main() {
  const to = process.argv.slice(2).filter((a) => a.includes('@'));
  if (!to.length) throw new Error('Pasá al menos una dirección de email.');
  const config = new ConfigService();
  const resend = new ResendService(config);
  const url = `${config.get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech'}/project-manager`;
  const hoy = hoyEnArgentina();
  if (process.argv.includes('--hecho')) {
    const datos = {
      entregable: 'Adicionales de módulo de exámenes',
      proyecto: 'Plataforma de capacitación',
      cliente: 'EPEFI',
      vence: hoy,
      quien: 'Juan Pérez',
      url: url.replace('/project-manager', '/admin'),
    };
    const ok = await resend.send({
      to,
      subject: `[Prueba] ${asuntoEntregableHecho(datos)}`,
      html: htmlEntregableHecho(datos),
    });
    console.log(
      `hecho: ${ok ? 'enviado' : 'no se pudo enviar (revisá RESEND_API_KEY)'}`,
    );
    return;
  }
  const casos: [TipoDeAvisoEntregable, number][] = [
    ['semana', 7],
    ['tres-dias', 3],
    ['hoy', 0],
    ['vencido', -8],
  ];
  for (const [tipo, dias] of casos) {
    const datos = {
      entregable: 'Adicionales de módulo de exámenes',
      proyecto: 'Plataforma de capacitación',
      cliente: 'EPEFI',
      vence: sumarDias(hoy, dias),
      dias,
      url,
    };
    const ok = await resend.send({
      to,
      subject: `[Prueba] ${asuntoAvisoEntregable(tipo, datos)}`,
      html: htmlAvisoEntregable(tipo, datos),
    });
    console.log(
      `${tipo}: ${ok ? 'enviado' : 'no se pudo enviar (revisá RESEND_API_KEY)'}`,
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
