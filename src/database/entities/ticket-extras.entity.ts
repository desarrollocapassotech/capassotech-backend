import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

// Datos de las tareas que viven en tablas aparte: así, si el código sale antes que la migración,
// las tareas siguen andando (sin estos datos).

export type CampoActividad = 'creada' | 'estado' | 'responsable' | 'sprint';

// tracker.project_ticket_activity: qué cambió en cada tarea, cuándo y quién.
@Entity({ name: 'project_ticket_activity', schema: 'tracker' })
@Index('project_ticket_activity_ticket_idx', ['ticketId'])
export class TicketActivityEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  @Column({ type: 'text' })
  field: CampoActividad;

  /** Nombres legibles (columna, persona o sprint), como eran en ese momento. */
  @Column({ name: 'before_value', type: 'text', default: '' })
  beforeValue: string;

  @Column({ name: 'after_value', type: 'text', default: '' })
  afterValue: string;

  @Column({ name: 'user_name', type: 'text' })
  userName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

// tracker.project_ticket_dependencies: `ticketId` está bloqueada por `blockedById`.
@Entity({ name: 'project_ticket_dependencies', schema: 'tracker' })
export class TicketDependencyEntity {
  @PrimaryColumn({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  @PrimaryColumn({ name: 'blocked_by_id', type: 'text' })
  blockedById: string;

  @Column({ name: 'created_by_name', type: 'text' })
  createdByName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

// tracker.project_ticket_labels
@Entity({ name: 'project_ticket_labels', schema: 'tracker' })
export class TicketLabelEntity {
  @PrimaryColumn({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  @PrimaryColumn({ type: 'text' })
  label: string;
}

export interface Criterio {
  texto: string;
  hecho: boolean;
}

// tracker.project_ticket_criteria: los criterios de aceptación de una tarea.
@Entity({ name: 'project_ticket_criteria', schema: 'tracker' })
export class TicketCriteriaEntity {
  @PrimaryColumn({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  items: Criterio[];
}
