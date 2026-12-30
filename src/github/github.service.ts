import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, Repository } from 'typeorm';
import {
  ProjectEntity,
  ProjectTicketEntity,
  TicketGithubEventEntity,
} from '../database/entities';
import {
  codigosEn,
  commitsParaLaCarga,
  destinoPorPR,
  primeraLinea,
  sugerenciaDeCommits,
  type DestinoPorPR,
} from './github';

interface Repositorio {
  full_name?: string;
}
interface Commit {
  id?: string;
  message?: string;
  url?: string;
  timestamp?: string;
  author?: { name?: string; username?: string };
}
interface EventoPush {
  ref?: string;
  deleted?: boolean;
  repository?: Repositorio;
  commits?: Commit[];
}
interface EventoPR {
  action?: string;
  pull_request?: {
    draft?: boolean;
    base?: { ref?: string };
    number?: number;
    title?: string;
    html_url?: string;
    state?: string;
    merged?: boolean;
    updated_at?: string;
    created_at?: string;
    user?: { login?: string };
    head?: { ref?: string };
  };
  repository?: Repositorio;
}

type Evento = Omit<
  TicketGithubEventEntity,
  'id' | 'ticketId' | 'createdAt' | 'updatedAt'
>;

/**
 * Commits y PR de GitHub en el historial de las tareas. Llegan por webhook: de cada push, los
 * commits; de cada PR, su estado. Se asocian a las tareas cuyo código aparece en el mensaje, la
 * rama o el título, siempre que el repo esté entre los del proyecto de la tarea.
 */
@Injectable()
export class GithubService {
  private readonly logger = new Logger(GithubService.name);
  private mover?: (ticketId: string, destino: DestinoPorPR) => Promise<void>;

  constructor(
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    @InjectRepository(ProjectTicketEntity)
    private readonly tickets: Repository<ProjectTicketEntity>,
    @InjectRepository(TicketGithubEventEntity)
    private readonly eventos: Repository<TicketGithubEventEntity>,
  ) {}

  /**
   * Quién mueve las tareas cuando cambia un PR. Lo registra la ticketera, que es la que conoce el
   * tablero (este módulo no puede importarla: ella ya lo importa a él).
   */
  alCambiarPR(
    mover: (ticketId: string, destino: DestinoPorPR) => Promise<void>,
  ) {
    this.mover = mover;
  }

  async recibir(
    tipo: string | undefined,
    cuerpo: unknown,
  ): Promise<{ guardados: number }> {
    if (tipo === 'push') return this.push(cuerpo as EventoPush);
    if (tipo === 'pull_request') return this.pr(cuerpo as EventoPR);
    // ping y el resto: nada que guardar.
    return { guardados: 0 };
  }

  private async push(e: EventoPush) {
    const repo = e.repository?.full_name?.toLowerCase();
    if (!repo || e.deleted || !e.commits?.length) return { guardados: 0 };
    const rama = e.ref?.replace(/^refs\/heads\//, '') ?? null;
    let guardados = 0;
    for (const c of e.commits) {
      if (!c.id || !c.message) continue;
      // Los códigos de la rama valen para todos sus commits (feature/VTO-12-carrito).
      const tareas = await this.guardar(repo, codigosEn(c.message, rama), {
        kind: 'commit',
        repo,
        ref: c.id,
        title: primeraLinea(c.message),
        url: c.url ?? `https://github.com/${repo}/commit/${c.id}`,
        author: c.author?.username || c.author?.name || null,
        state: null,
        branch: rama,
        occurredAt: c.timestamp ? new Date(c.timestamp) : new Date(),
      });
      guardados += tareas.length;
    }
    return { guardados };
  }

  private async pr(e: EventoPR) {
    const repo = e.repository?.full_name?.toLowerCase();
    const p = e.pull_request;
    if (!repo || !p?.number) return { guardados: 0 };
    const estado = p.merged
      ? 'merged'
      : p.state === 'closed'
        ? 'closed'
        : 'open';
    const tareas = await this.guardar(repo, codigosEn(p.title, p.head?.ref), {
      kind: 'pr',
      repo,
      ref: String(p.number),
      title: (p.title ?? `PR #${p.number}`).slice(0, 300),
      url: p.html_url ?? `https://github.com/${repo}/pull/${p.number}`,
      author: p.user?.login ?? null,
      state: estado,
      branch: p.head?.ref ?? null,
      occurredAt: new Date(p.updated_at ?? p.created_at ?? Date.now()),
    });
    const destino = destinoPorPR(e.action, p);
    if (destino) await this.moverTareas(tareas, destino);
    return { guardados: tareas.length };
  }

  /** Una tarea con otro PR todavía abierto no se termina. Un error no hace fallar el webhook. */
  private async moverTareas(tareas: string[], destino: DestinoPorPR) {
    for (const ticketId of tareas) {
      try {
        if (
          destino === 'hecho' &&
          (await this.eventos.countBy({ ticketId, kind: 'pr', state: 'open' }))
        )
          continue;
        await this.mover?.(ticketId, destino);
      } catch (e) {
        this.logger.error(
          `No se pudo mover ${ticketId}: ${(e as Error).message}`,
        );
      }
    }
  }

  /** Guarda (o actualiza) el evento en cada tarea mencionada de los proyectos que tienen ese repo. */
  private async guardar(
    repo: string,
    codigos: string[],
    evento: Evento,
  ): Promise<string[]> {
    if (codigos.length === 0) return [];
    const proyectos = await this.proyectos
      .createQueryBuilder('p')
      .select('p.id', 'id')
      .where(':repo = ANY(p.github_repos)', { repo })
      .getRawMany<{ id: string }>();
    if (proyectos.length === 0) return [];
    const tareas = await this.tickets.find({
      where: { codigo: In(codigos), projectId: In(proyectos.map((p) => p.id)) },
      select: { id: true },
    });
    for (const t of tareas) {
      await this.eventos.upsert(
        { id: randomUUID(), ticketId: t.id, ...evento },
        {
          conflictPaths: ['ticketId', 'kind', 'repo', 'ref'],
          skipUpdateIfNoValuesChanged: true,
        },
      );
    }
    if (tareas.length)
      this.logger.log(
        `${evento.kind} ${repo}#${evento.ref}: ${tareas.length} tarea(s)`,
      );
    return tareas.map((t) => t.id);
  }

  /** El historial de GitHub de una tarea: primero los PR, después los commits; los más nuevos arriba. */
  async deLaTarea(ticketId: string) {
    const filas = await this.eventos.find({
      where: { ticketId },
      order: { occurredAt: 'DESC' },
      take: 100,
    });
    return filas
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'pr' ? -1 : 1))
      .map((f) => ({
        kind: f.kind,
        repo: f.repo,
        ref: f.ref,
        title: f.title,
        url: f.url,
        author: f.author,
        state: f.state,
        branch: f.branch,
        occurredAt: f.occurredAt,
      }));
  }

  /**
   * Comentario sugerido para cargar horas a la tarea el día `fecha` (AAAA-MM-DD), armado con sus
   * commits. Null si no hay commits que digan algo.
   */
  async sugerenciaDeHoras(
    ticketId: string,
    fecha?: string,
  ): Promise<string | null> {
    const commits = await this.eventos.find({
      where: { ticketId, kind: 'commit' },
      select: { title: true, occurredAt: true },
      order: { occurredAt: 'DESC' },
      take: 200,
    });
    return sugerenciaDeCommits(commitsParaLaCarga(commits, fecha));
  }
}
