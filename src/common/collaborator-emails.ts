import { Logger } from '@nestjs/common';
import type { ResendService, SendEmailOptions } from './resend.service';

const logger = new Logger('NotificacionesColaboradores');

// Las notificaciones a un colaborador salen a sus dos mails: el de empresa y el personal.
// Si falta uno, va al que esté; si son iguales (sin importar mayúsculas), va una sola vez.

interface ConMails {
  workEmail?: string | null;
  personalEmail?: string | null;
}

const FORMATO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Los mails de un colaborador, primero el de empresa. */
export function mailsDeColaborador(colaborador: ConMails): string[] {
  return sinRepetir([colaborador.workEmail, colaborador.personalEmail]);
}

/** Los mails de varios colaboradores juntos, sin repetir. */
export function mailsDeColaboradores(colaboradores: ConMails[]): string[] {
  return sinRepetir(
    colaboradores.flatMap((c) => [c.workEmail, c.personalEmail]),
  );
}

/** Limpia la lista: saca vacíos, inválidos y repetidos (sin importar mayúsculas). Respeta el orden. */
export function sinRepetir(mails: Array<string | null | undefined>): string[] {
  const vistos = new Set<string>();
  const resultado: string[] = [];
  for (const valor of mails) {
    const mail = valor?.trim();
    if (!mail || !FORMATO.test(mail)) continue;
    const clave = mail.toLowerCase();
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    resultado.push(mail);
  }
  return resultado;
}

/**
 * Los mails agrupados por colaborador, para mandarle a cada uno su propio aviso (así nadie ve
 * los mails personales de los demás). Un mail que ya está en un grupo anterior no se repite.
 */
export function mailsPorColaborador(colaboradores: ConMails[]): string[][] {
  const vistos = new Set<string>();
  const grupos: string[][] = [];
  for (const colaborador of colaboradores) {
    const grupo = mailsDeColaborador(colaborador).filter(
      (mail) => !vistos.has(mail.toLowerCase()),
    );
    if (grupo.length === 0) continue;
    grupo.forEach((mail) => vistos.add(mail.toLowerCase()));
    grupos.push(grupo);
  }
  return grupos;
}

// Resend acepta 2 pedidos por segundo: entre un aviso y otro se espera un poco.
const PAUSA_ENTRE_ENVIOS_MS = process.env.NODE_ENV === 'test' ? 0 : 600;

/**
 * Manda el mismo aviso por separado a cada grupo (un mail por colaborador, a sus dos casillas).
 * Si uno falla, sigue con los demás. Devuelve si salió al menos uno.
 */
export async function enviarAUnoPorUno(
  resend: Pick<ResendService, 'send'>,
  grupos: string[][],
  options: Omit<SendEmailOptions, 'to'>,
): Promise<boolean> {
  let alguno = false;
  for (const [i, to] of grupos.entries()) {
    if (i > 0 && PAUSA_ENTRE_ENVIOS_MS > 0) {
      await new Promise((resolve) =>
        setTimeout(resolve, PAUSA_ENTRE_ENVIOS_MS),
      );
    }
    try {
      if (await resend.send({ ...options, to })) alguno = true;
    } catch (error) {
      logger.error(
        `No se pudo mandar "${options.subject}" a ${to.join(', ')}: ${(error as Error).message}`,
      );
    }
  }
  return alguno;
}
