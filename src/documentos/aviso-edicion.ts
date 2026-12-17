import { sinRepetir } from '../common/collaborator-emails';

/** Alguien que tiene que enterarse de que se editó un documento. */
export interface Interesado {
  /** uid de Firebase, si está en el tracker. */
  uid: string | null;
  /** Sus mails: para alguien del equipo, los que le corresponden (empresa y, si aplica, personal). */
  mails: string[];
  /** Si lo puede editar en el tracker (creador o compartido del equipo). */
  puedeEditar: boolean;
}

export interface AvisoDeEdicion {
  to: string[];
  puedeEditar: boolean;
}

/**
 * A quién avisar que se editó un documento: el creador y aquellos con quienes se compartió, un
 * aviso por persona y sin repetir mails. Quien hizo la edición no recibe nada. A quien no lo
 * puede editar en el tracker solo se le avisa si el documento sigue con enlace público (si no,
 * no tendría cómo verlo).
 */
export function avisosDeEdicion(datos: {
  interesados: Interesado[];
  editor: { uid: string; email: string };
  hayEnlacePublico: boolean;
}): AvisoDeEdicion[] {
  const vistos = new Set<string>();
  const editor = datos.editor.email.trim().toLowerCase();
  if (editor) vistos.add(editor);
  const avisos: AvisoDeEdicion[] = [];
  for (const interesado of datos.interesados) {
    if (interesado.uid && interesado.uid === datos.editor.uid) continue;
    if (!interesado.puedeEditar && !datos.hayEnlacePublico) continue;
    const to = sinRepetir(interesado.mails).filter(
      (mail) => !vistos.has(mail.toLowerCase()),
    );
    if (to.length === 0) continue;
    to.forEach((mail) => vistos.add(mail.toLowerCase()));
    avisos.push({ to, puedeEditar: interesado.puedeEditar });
  }
  return avisos;
}
