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
  return sinRepetir(colaboradores.flatMap((c) => [c.workEmail, c.personalEmail]));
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
