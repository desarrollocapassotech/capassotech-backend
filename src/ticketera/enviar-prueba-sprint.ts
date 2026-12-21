// Manda un ejemplo del aviso de fin de sprint a las direcciones que se pasen, para ver cómo se ve.
// Usa datos de ejemplo: no lee ni guarda nada en la base.
//
//   npx ts-node --transpile-only src/ticketera/enviar-prueba-sprint.ts alguien@ejemplo.com
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { ResendService } from '../common/resend.service';
import { hoyEnArgentina, sumarDias } from '../vacaciones/vacaciones.fechas';
import { asuntoFinDeSprint, htmlFinDeSprint } from './sprint-avisos.template';

async function main() {
  const to = process.argv.slice(2).filter((a) => a.includes('@'));
  if (!to.length) throw new Error('Pasá al menos una dirección de email.');
  const config = new ConfigService();
  const resend = new ResendService(config);
  const datos = {
    sprint: 'VTO Sprint 3',
    proyecto: 'Vialto',
    fin: sumarDias(hoyEnArgentina(), 1),
    objetivo: 'Cerrar el alta de clientes y el reporte de ventas.',
    terminadas: 6,
    abiertas: [
      {
        codigo: 'VTO-41',
        titulo: 'Validar CUIT al dar de alta un cliente',
        estado: 'En revisión',
        responsable: 'Juan Pérez',
      },
      {
        codigo: 'VTO-44',
        titulo: 'Exportar el reporte de ventas a Excel',
        estado: 'En curso',
        responsable: 'Ana Gómez',
      },
      {
        codigo: 'VTO-47',
        titulo: 'Corregir el total con descuentos',
        estado: 'Por hacer',
        responsable: null,
      },
    ],
    url: `${config.get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech'}/tareas`,
  };
  const ok = await resend.send({
    to,
    subject: `[Prueba] ${asuntoFinDeSprint(datos)}`,
    html: htmlFinDeSprint(datos),
  });
  console.log(ok ? 'Enviado.' : 'No se pudo enviar (revisá RESEND_API_KEY).');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
