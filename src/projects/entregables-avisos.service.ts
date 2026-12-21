import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { UserRole } from '../auth/auth.types';
import {
  enviarAUnoPorUno,
  mailsPorColaborador,
} from '../common/collaborator-emails';
import { ResendService } from '../common/resend.service';
import {
  ClientEntity,
  CollaboratorEntity,
  DeliverableReminderEntity,
  ProjectCollaboratorEntity,
  ProjectCollaboratorRole,
  ProjectDeliverableEntity,
  ProjectEntity,
} from '../database/entities';
import { diasEntre, hoyEnArgentina } from '../vacaciones/vacaciones.fechas';
import {
  asuntoAvisoEntregable,
  asuntoEntregableHecho,
  htmlEntregableHecho,
  avisoDelDia,
  htmlAvisoEntregable,
  type DatosAvisoEntregable,
} from './entregables-avisos.template';

// Avisos por email de los vencimientos de los entregables de proyectos activos, todos los días a
// las 9: una semana antes, 3 días antes, el mismo día y, si ya venció y nadie lo marcó como hecho,
// al día siguiente y después una vez por semana. Le llegan a los PM del proyecto y a los admin,
// cada uno con el link a donde se marca como hecho (Panel general o Dashboard). Un entregable
// hecho no avisa más. deliverable_reminders evita repetir un aviso.
//
// Solo en producción: DELIVERABLE_REMINDERS_ENABLED ('true'/'false') o, si no está, la rama que
// despliega Render (RENDER_GIT_BRANCH === 'main').
@Injectable()
export class EntregablesAvisosService {
  private readonly logger = new Logger(EntregablesAvisosService.name);
  private running = false;

  constructor(
    @InjectRepository(ProjectDeliverableEntity)
    private readonly entregables: Repository<ProjectDeliverableEntity>,
    @InjectRepository(DeliverableReminderEntity)
    private readonly avisos: Repository<DeliverableReminderEntity>,
    @InjectRepository(ProjectEntity)
    private readonly proyectos: Repository<ProjectEntity>,
    @InjectRepository(ClientEntity)
    private readonly clientes: Repository<ClientEntity>,
    @InjectRepository(ProjectCollaboratorEntity)
    private readonly asignaciones: Repository<ProjectCollaboratorEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    private readonly resend: ResendService,
    private readonly configService: ConfigService,
  ) {}

  isEnabled(): boolean {
    const flag = this.configService.get<string>(
      'DELIVERABLE_REMINDERS_ENABLED',
    );
    if (flag !== undefined && flag !== '') return flag.toLowerCase() === 'true';
    return this.configService.get<string>('RENDER_GIT_BRANCH') === 'main';
  }

  @Cron('0 9 * * *', {
    name: 'deliverable-reminders',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  async avisar(hoy: string = hoyEnArgentina()): Promise<{ sent: number }> {
    if (!this.isEnabled() || this.running) return { sent: 0 };
    this.running = true;
    let sent = 0;
    try {
      const pendientes = await this.entregables.find({
        where: { completedAt: IsNull() },
      });
      if (!pendientes.length) return { sent: 0 };

      const [proyectos, clientes, asignaciones, colaboradores] =
        await Promise.all([
          this.proyectos.find(),
          this.clientes.find(),
          this.asignaciones.find({
            where: { role: ProjectCollaboratorRole.MANAGER },
          }),
          this.colaboradores.find(),
        ]);
      const proyectoPorId = new Map(proyectos.map((p) => [p.id, p]));
      const clientePorId = new Map(clientes.map((c) => [c.id, c]));
      const activos = colaboradores.filter((c) => c.active);
      const admins = activos.filter((c) => c.roles.includes(UserRole.ADMIN));
      const idsAdmins = new Set(admins.map((c) => c.id));

      for (const entregable of pendientes) {
        const proyecto = proyectoPorId.get(entregable.projectId);
        if (!proyecto?.active) continue;
        const dias = diasEntre(hoy, entregable.dueDate);
        const tipo = avisoDelDia(dias);
        if (!tipo) continue;

        // Los PM del proyecto que no son admin (a los admin les llega con el link a su Dashboard).
        const idsPm = new Set(
          asignaciones
            .filter((a) => a.projectId === proyecto.id)
            .map((a) => a.collaboratorId),
        );
        const pms = activos.filter(
          (c) => idsPm.has(c.id) && !idsAdmins.has(c.id),
        );
        if (!pms.length && !admins.length) continue;

        // Se reserva el aviso antes de mandarlo (la PK hace de lock); si no sale, se libera.
        try {
          await this.avisos.insert({
            deliverableId: entregable.id,
            tipo,
            fecha: hoy,
          });
        } catch (error) {
          if (this.esRepetido(error)) continue;
          throw error;
        }

        const datos = (url: string): DatosAvisoEntregable => ({
          entregable: entregable.name,
          proyecto: proyecto.name,
          cliente: proyecto.clientId
            ? (clientePorId.get(proyecto.clientId)?.name ?? null)
            : null,
          vence: entregable.dueDate,
          dias,
          url,
        });
        let salio = false;
        try {
          for (const [grupo, ruta] of [
            [pms, '/project-manager'],
            [admins, '/admin'],
          ] as const) {
            if (!grupo.length) continue;
            const d = datos(`${this.urlFrontend()}${ruta}`);
            const ok = await enviarAUnoPorUno(
              this.resend,
              mailsPorColaborador(grupo),
              {
                subject: asuntoAvisoEntregable(tipo, d),
                html: htmlAvisoEntregable(tipo, d),
              },
            );
            salio = salio || ok;
          }
        } catch (error) {
          this.logger.error(
            `No se pudo avisar el vencimiento de ${entregable.id}: ${(error as Error).message}`,
          );
        }
        if (salio) sent += 1;
        else
          await this.avisos.delete({
            deliverableId: entregable.id,
            tipo,
            fecha: hoy,
          });
      }
      return { sent };
    } catch (error) {
      this.logger.error(
        `No se pudieron revisar los vencimientos de entregables: ${(error as Error).message}`,
      );
      return { sent };
    } finally {
      this.running = false;
    }
  }

  /** Un PM marcó un entregable como hecho: se les avisa a los admin. No falla si el email no sale. */
  async avisarHecho(
    entregable: ProjectDeliverableEntity,
    quien: string,
  ): Promise<void> {
    if (!this.isEnabled()) return;
    try {
      const proyecto = await this.proyectos.findOneBy({
        id: entregable.projectId,
      });
      if (!proyecto) return;
      const cliente = proyecto.clientId
        ? await this.clientes.findOneBy({ id: proyecto.clientId })
        : null;
      const admins = (await this.colaboradores.find()).filter(
        (c) => c.active && c.roles.includes(UserRole.ADMIN),
      );
      if (!admins.length) return;
      const datos = {
        entregable: entregable.name,
        proyecto: proyecto.name,
        cliente: cliente?.name ?? null,
        vence: entregable.dueDate,
        quien,
        url: `${this.urlFrontend()}/admin`,
      };
      await enviarAUnoPorUno(this.resend, mailsPorColaborador(admins), {
        subject: asuntoEntregableHecho(datos),
        html: htmlEntregableHecho(datos),
      });
    } catch (error) {
      this.logger.error(
        `No se pudo avisar que ${entregable.id} está hecho: ${(error as Error).message}`,
      );
    }
  }

  private urlFrontend(): string {
    return (
      this.configService.get<string>('FRONTEND_PUBLIC_URL') ||
      'https://tracker.capasso.tech'
    );
  }

  private esRepetido(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === '23505'
    );
  }
}
