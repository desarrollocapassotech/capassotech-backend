// Manda el aviso de vencimientos de la Cuenta corriente a las direcciones que se pasen, para ver
// cómo se ve. Usa el próximo día (desde hoy, hasta 90 días) con cargos que vencen y siguen
// pendientes. No lo marca como avisado: el aviso real de ese día sale igual.
//
//   npx ts-node --transpile-only src/cuenta-corriente/enviar-prueba-vencimientos.ts alguien@ejemplo.com
//
// Con --semanal manda el resumen de los lunes (solo los saldos vencidos).
// Con --retiro manda el recordatorio del sueldo del mes anterior (aunque ya esté cargado).
// Con --flujo manda el aviso de flujo negativo con los números reales de los próximos meses; si
// ninguno da negativo, lo dice y no manda nada (con --ejemplo, pone negativo el segundo mes).
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { ResendService } from '../common/resend.service';
import { CuentaCorrienteService, hoyArgentina } from './cuenta-corriente.service';
import { sumarMeses } from './proyeccion-de-caja';
import { MESES_FLUJO } from './vencimientos.service';
import {
  buildFlujoNegativoHtml,
  buildRetiroHtml,
  buildVencidosHtml,
  buildVencimientosHtml,
  flujoNegativoSubject,
  retiroSubject,
  vencidosSubject,
  vencimientosSubject,
} from './vencimientos-notification.template';

function sumarDias(ymd: string, dias: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

async function main() {
  const to = process.argv.slice(2).filter((a) => a.includes('@'));
  if (!to.length) throw new Error('Pasá al menos una dirección de email.');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const cc = app.get(CuentaCorrienteService);
    const hoy = hoyArgentina();
    if (process.argv.includes('--flujo')) {
      let meses = await cc.flujoDeLosProximosMeses(MESES_FLUJO);
      meses.forEach((m) => console.log(`${m.mes}: ingresos ${m.ingresos}, egresos ${m.egresos}, neto ${m.flujoNeto}`));
      if (!meses.some((m) => m.flujoNeto < 0)) {
        if (!process.argv.includes('--ejemplo')) {
          console.log('Ningún mes da negativo: el aviso real no saldría. Con --ejemplo se manda uno de muestra.');
          return;
        }
        meses = meses.map((m, i) =>
          i === 1 ? { ...m, egresos: m.ingresos + 1_500_000, flujoNeto: -1_500_000 } : m,
        );
      }
      const url = app.get(ConfigService).get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech';
      const enviado = await app.get(ResendService).send({
        to,
        subject: `[Prueba] ${flujoNegativoSubject(meses)}`,
        html: buildFlujoNegativoHtml(meses, url),
      });
      console.log(enviado ? `Aviso de flujo negativo enviado a ${to.join(', ')}.` : 'No se pudo enviar (revisá RESEND_API_KEY).');
      return;
    }
    if (process.argv.includes('--retiro')) {
      const resumen = await cc.resumenParaRetiro(sumarMeses(hoy.slice(0, 7), -1));
      const url = app.get(ConfigService).get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech';
      const enviado = await app.get(ResendService).send({
        to,
        subject: `[Prueba] ${retiroSubject(resumen)}`,
        html: buildRetiroHtml(resumen, url),
      });
      console.log(enviado ? `Recordatorio del retiro de ${resumen.mes} enviado a ${to.join(', ')}.` : 'No se pudo enviar (revisá RESEND_API_KEY).');
      return;
    }
    if (process.argv.includes('--semanal')) {
      const cargos = (await cc.cargosPendientes(hoy)).filter((c) => c.vencido);
      if (!cargos.length) {
        console.log('No hay saldos vencidos.');
        return;
      }
      const url = app.get(ConfigService).get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech';
      const enviado = await app.get(ResendService).send({
        to,
        subject: `[Prueba] ${vencidosSubject(cargos)}`,
        html: buildVencidosHtml(hoy, cargos, url),
      });
      console.log(enviado ? `Resumen semanal (${cargos.length} cargos) enviado a ${to.join(', ')}.` : 'No se pudo enviar (revisá RESEND_API_KEY).');
      return;
    }
    for (let i = 0; i <= 90; i++) {
      const fecha = sumarDias(hoy, i);
      const cargos = await cc.cargosQueVencen(fecha, i === 0);
      if (!cargos.length) continue;
      const url = app.get(ConfigService).get<string>('FRONTEND_PUBLIC_URL') || 'https://tracker.capasso.tech';
      const enviado = await app.get(ResendService).send({
        to,
        subject: `[Prueba] ${vencimientosSubject(cargos)}`,
        html: buildVencimientosHtml(fecha, cargos, url),
      });
      console.log(
        enviado
          ? `Aviso de vencimientos del ${fecha} (${cargos.length} cargos) enviado a ${to.join(', ')}.`
          : 'No se pudo enviar (revisá RESEND_API_KEY).',
      );
      return;
    }
    console.log('No hay cargos pendientes que venzan en los próximos 90 días.');
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
