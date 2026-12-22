import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

// Ticketera interna (sección Tareas del tracker): tareas de cada proyecto con estado,
// prioridad y responsable, al estilo Jira. No confundir con tracker.tickets, que es la mesa de
// soporte para clientes (módulo tickets/).

export type EstadoTicket = 'por_hacer' | 'en_curso' | 'en_revision' | 'hecho';
export type PrioridadTicket = 'baja' | 'media' | 'alta' | 'urgente';
/**
 * Épica (objetivo grande) > historia de usuario (de una épica) > subtareas (desarrollo, bug,
 * testing, reunión, análisis). Las subtareas también pueden ir sueltas, sin historia.
 */
export type TipoTicket =
  | 'epica'
  | 'historia'
  | 'desarrollo'
  | 'bug'
  | 'testing'
  | 'reunion'
  | 'analisis';

// tracker.project_tickets
@Entity({ name: 'project_tickets', schema: 'tracker' })
@Index('project_tickets_project_idx', ['projectId'])
@Index('project_tickets_assignee_idx', ['assigneeId'])
export class ProjectTicketEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  /**
   * Código de la tarea (VTO-123): la clave del proyecto al crearla y su número. No cambia aunque la
   * tarea se mueva de proyecto o cambie la clave, porque las horas se cargan con este código.
   * Las primeras tareas quedaron como TK-<número>.
   */
  @Column({ type: 'text' })
  codigo: string;

  /** El número del código. */
  @Column({ type: 'int' })
  numero: number;

  @Column({ name: 'project_id', type: 'text' })
  projectId: string;

  @Column({ type: 'text' })
  title: string;

  /** HTML ya saneado (mismo editor y mismas reglas que Documentos). */
  @Column({ name: 'description_html', type: 'text', default: '' })
  descriptionHtml: string;

  /** Tarea o bug. */
  @Column({ type: 'text', default: 'desarrollo' })
  type: TipoTicket;

  @Column({ type: 'text', default: 'por_hacer' })
  status: EstadoTicket;

  @Column({ type: 'text', default: 'media' })
  priority: PrioridadTicket;

  /** Colaborador responsable. Null: sin asignar. */
  @Column({ name: 'assignee_id', type: 'text', nullable: true })
  assigneeId: string | null;

  /** Horas estimadas (null: sin estimar). Se ven al cargar horas con el código de la tarea. */
  @Column({
    name: 'estimated_hours',
    type: 'numeric',
    precision: 8,
    scale: 2,
    nullable: true,
  })
  estimatedHours: string | null;

  /** Fecha límite (día calendario). */
  @Column({ name: 'due_date', type: 'date', nullable: true })
  dueDate: string | null;

  /** Orden dentro de su columna del tablero (menor = más arriba). */
  @Column({ type: 'double precision', default: 0 })
  position: number;

  /**
   * Columna del tablero del proyecto. `status` es la categoría de esa columna (pendiente, en curso o
   * terminada) y se actualiza sola al cambiar de columna. Null: todavía no se le asignó (tareas de
   * antes de las columnas propias; se completa al abrir el tablero).
   */
  @Column({ name: 'column_id', type: 'text', nullable: true })
  columnId: string | null;

  /** Épica de una historia, o historia de una subtarea. Null: suelta. */
  @Column({ name: 'parent_id', type: 'text', nullable: true })
  parentId: string | null;

  /** Sprint donde está. Null: en el backlog. */
  @Column({ name: 'sprint_id', type: 'text', nullable: true })
  sprintId: string | null;

  /** Orden en el backlog y en cada sprint (menor = más arriba). */
  @Column({ type: 'double precision', default: 0 })
  rank: number;

  @Column({ name: 'created_by_uid', type: 'text' })
  createdByUid: string;

  @Column({ name: 'created_by_name', type: 'text' })
  createdByName: string;

  @Column({ name: 'updated_by_name', type: 'text', nullable: true })
  updatedByName: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// tracker.project_ticket_comments
@Entity({ name: 'project_ticket_comments', schema: 'tracker' })
@Index('project_ticket_comments_ticket_idx', ['ticketId'])
export class ProjectTicketCommentEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  /** HTML ya saneado. */
  @Column({ name: 'body_html', type: 'text' })
  bodyHtml: string;

  @Column({ name: 'author_uid', type: 'text' })
  authorUid: string;

  @Column({ name: 'author_name', type: 'text' })
  authorName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// tracker.project_ticket_attachments: el archivo está en Firebase Storage sin enlace público;
// se baja a través del backend.
@Entity({ name: 'project_ticket_attachments', schema: 'tracker' })
@Index('project_ticket_attachments_ticket_idx', ['ticketId'])
export class ProjectTicketAttachmentEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  @Column({ name: 'storage_path', type: 'text' })
  storagePath: string;

  @Column({ name: 'file_name', type: 'text' })
  fileName: string;

  @Column({ name: 'content_type', type: 'text' })
  contentType: string;

  @Column({ name: 'size_bytes', type: 'int' })
  sizeBytes: number;

  @Column({ name: 'uploaded_by_uid', type: 'text' })
  uploadedByUid: string;

  @Column({ name: 'uploaded_by_name', type: 'text' })
  uploadedByName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** Categoría de una columna: dice si sus tareas están pendientes, en curso o terminadas. */
export type CategoriaColumna = 'por_hacer' | 'en_curso' | 'hecho';

// tracker.project_board_columns: las columnas del tablero de cada proyecto, editables.
@Entity({ name: 'project_board_columns', schema: 'tracker' })
@Index('project_board_columns_project_idx', ['projectId'])
export class ProjectBoardColumnEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'project_id', type: 'text' })
  projectId: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', default: 'por_hacer' })
  category: CategoriaColumna;

  /** Orden de izquierda a derecha. */
  @Column({ type: 'double precision', default: 0 })
  position: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

export type EstadoSprint = 'planificado' | 'activo' | 'cerrado';

// tracker.project_sprints: sprints de cada proyecto, como en Jira. Uno activo a la vez.
@Entity({ name: 'project_sprints', schema: 'tracker' })
@Index('project_sprints_project_idx', ['projectId'])
export class ProjectSprintEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'project_id', type: 'text' })
  projectId: string;

  @Column({ type: 'text' })
  name: string;

  /** Objetivo del sprint (opcional). */
  @Column({ type: 'text', default: '' })
  goal: string;

  @Column({ type: 'text', default: 'planificado' })
  state: EstadoSprint;

  /** AAAA-MM-DD */
  @Column({ name: 'start_date', type: 'date', nullable: true })
  startDate: string | null;

  /** AAAA-MM-DD */
  @Column({ name: 'end_date', type: 'date', nullable: true })
  endDate: string | null;

  /** Orden entre los planificados. */
  @Column({ type: 'double precision', default: 0 })
  position: number;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  /** Fecha de fin para la que ya se avisó al equipo que el sprint termina (yyyy-MM-dd). */
  @Column({ name: 'end_reminder_for', type: 'date', nullable: true })
  endReminderFor: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

export type TipoEventoGithub = 'commit' | 'pr';

// tracker.ticket_github_events: commits y PR de GitHub que mencionan el código de la tarea.
@Entity({ name: 'ticket_github_events', schema: 'tracker' })
@Index('ticket_github_events_ticket_idx', ['ticketId'])
export class TicketGithubEventEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  @Column({ type: 'text' })
  kind: TipoEventoGithub;

  /** "owner/repo". */
  @Column({ type: 'text' })
  repo: string;

  /** El SHA del commit o el número del PR. */
  @Column({ type: 'text' })
  ref: string;

  /** Primera línea del mensaje del commit o título del PR. */
  @Column({ type: 'text' })
  title: string;

  @Column({ type: 'text' })
  url: string;

  @Column({ type: 'text', nullable: true })
  author: string | null;

  /** Solo PR: open, merged o closed. */
  @Column({ type: 'text', nullable: true })
  state: string | null;

  @Column({ type: 'text', nullable: true })
  branch: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
