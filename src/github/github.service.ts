import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, Repository } from 'typeorm';
import {
  ProjectEntity,
  ProjectTicketEntity,
  TicketGithubEventEntity,
} from '../database/entities';
import { codigosEn, primeraLinea } from './github';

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
  pull_request?: {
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

  constructor(
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    @InjectRepository(ProjectTicketEntity)
    private readonly tickets: Repository<ProjectTicketEntity>,
    @InjectRepository(TicketGithubEventEntity)
    private readonly eventos: Repository<TicketGithubEventEntity>,
  ) {}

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
      guardados += await this.guardar(repo, codigosEn(c.message, rama), {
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
    const guardados = await this.guardar(
      repo,
      codigosEn(p.title, p.head?.ref),
      {
        kind: 'pr',
        repo,
        ref: String(p.number),
        title: (p.title ?? `PR #${p.number}`).slice(0, 300),
        url: p.html_url ?? `https://github.com/${repo}/pull/${p.number}`,
        author: p.user?.login ?? null,
        state: estado,
        branch: p.head?.ref ?? null,
        occurredAt: new Date(p.updated_at ?? p.created_at ?? Date.now()),
      },
    );
    return { guardados };
  }

  /** Guarda (o actualiza) el evento en cada tarea mencionada de los proyectos que tienen ese repo. */
  private async guardar(
    repo: string,
    codigos: string[],
    evento: Evento,
  ): Promise<number> {
    if (codigos.length === 0) return 0;
    const proyectos = await this.proyectos
      .createQueryBuilder('p')
      .select('p.id', 'id')
      .where(':repo = ANY(p.github_repos)', { repo })
      .getRawMany<{ id: string }>();
    if (proyectos.length === 0) return 0;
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
    return tareas.length;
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
}
