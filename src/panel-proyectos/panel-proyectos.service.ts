import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  normalizarResumen,
  PROYECTOS_PANEL,
  urlResumen,
  type ProyectoPanel,
  type ResumenProyecto,
} from './panel-proyectos';

/** Lo pedido se reutiliza 15 minutos; "Actualizar" lo fuerza. */
export const GUARDADO_MS = 15 * 60_000;
/** Un proyecto que no respondió no se vuelve a pedir hasta pasado un minuto (salvo "Actualizar"). */
const REINTENTO_MS = 60_000;
/** Render gratis tarda en despertar: 10 s y se muestra lo último que llegó. */
const ESPERA_MS = 10_000;
const MAX_BYTES = 100_000;

interface Guardado {
  resumen: ResumenProyecto | null;
  obtenidoEn: number | null;
  intentoEn: number;
  error: string | null;
}

/**
 * Panel general de proyectos. No hay consulta periódica a propósito: un job cada
 * tantos minutos mantendría despiertas las bases de Neon y los servicios de Render.
 * Se pide al abrir el panel, en paralelo, y se guarda en memoria.
 */
@Injectable()
export class PanelProyectosService {
  private readonly log = new Logger(PanelProyectosService.name);
  private readonly guardado = new Map<string, Guardado>();
  private readonly enCurso = new Map<string, Promise<void>>();

  constructor(private readonly config: ConfigService) {}

  async listar(actualizar: boolean): Promise<{ proyectos: ProyectoPanel[] }> {
    const proyectos = await Promise.all(
      PROYECTOS_PANEL.map(async (p): Promise<ProyectoPanel> => {
        const url = urlResumen(this.config.get<string>(p.varUrl));
        const clave = this.config.get<string>(p.varClave)?.trim();
        if (!url || !clave) {
          return {
            id: p.id,
            nombre: p.nombre,
            estado: 'sin_configurar',
            resumen: null,
            obtenidoEn: null,
            error: null,
          };
        }
        await this.refrescarSiHaceFalta(p.id, url, clave, actualizar);
        const g = this.guardado.get(p.id);
        const fresco = g?.resumen && !g.error;
        return {
          id: p.id,
          nombre: p.nombre,
          estado:
            fresco && g.resumen ? g.resumen.estado.nivel : 'sin_respuesta',
          resumen: g?.resumen ?? null,
          obtenidoEn: g?.obtenidoEn
            ? new Date(g.obtenidoEn).toISOString()
            : null,
          error: g?.error ?? null,
        };
      }),
    );
    return { proyectos };
  }

  private async refrescarSiHaceFalta(
    id: string,
    url: string,
    clave: string,
    forzar: boolean,
  ) {
    const g = this.guardado.get(id);
    const ahora = Date.now();
    const vigente =
      g &&
      (g.error
        ? ahora - g.intentoEn < REINTENTO_MS
        : ahora - g.intentoEn < GUARDADO_MS);
    if (vigente && !forzar) return;
    let pedido = this.enCurso.get(id);
    if (!pedido) {
      pedido = this.pedir(id, url, clave).finally(() =>
        this.enCurso.delete(id),
      );
      this.enCurso.set(id, pedido);
    }
    await pedido;
  }

  private async pedir(id: string, url: string, clave: string): Promise<void> {
    const anterior = this.guardado.get(id);
    const intentoEn = Date.now();
    try {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${clave}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(ESPERA_MS),
        redirect: 'error',
      });
      if (res.status === 401 || res.status === 403)
        throw new Error('El proyecto rechazó la clave del panel');
      if (!res.ok)
        throw new Error(`El proyecto respondió con error ${res.status}`);
      const cuerpo = await res.text();
      if (cuerpo.length > MAX_BYTES)
        throw new Error('La respuesta del proyecto es demasiado grande');
      const resumen = normalizarResumen(JSON.parse(cuerpo) as unknown);
      if (!resumen)
        throw new Error('La respuesta no tiene la forma del contrato');
      this.guardado.set(id, {
        resumen,
        obtenidoEn: intentoEn,
        intentoEn,
        error: null,
      });
    } catch (e) {
      const err = e as Error;
      const motivo =
        err.name === 'TimeoutError' || err.name === 'AbortError'
          ? 'No respondió en 10 segundos (puede estar despertando)'
          : err instanceof SyntaxError
            ? 'La respuesta no es JSON'
            : err.message.startsWith('El proyecto') ||
                err.message.startsWith('La respuesta')
              ? err.message
              : 'No se pudo conectar';
      this.log.warn(`Panel: ${id} sin respuesta (${motivo})`);
      this.guardado.set(id, {
        resumen: anterior?.resumen ?? null,
        obtenidoEn: anterior?.obtenidoEn ?? null,
        intentoEn,
        error: motivo,
      });
    }
  }
}
