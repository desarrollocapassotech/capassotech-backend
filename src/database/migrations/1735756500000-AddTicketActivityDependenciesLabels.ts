import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Actividad, dependencias, etiquetas y criterios de aceptación de las tareas. Solo crea tablas
 * nuevas. Si el código sale antes que la migración, las tareas siguen andando sin estos datos y
 * guardarlos da error hasta correrla.
 */
export class AddTicketActivityDependenciesLabels1735756500000 implements MigrationInterface {
  name = 'AddTicketActivityDependenciesLabels1735756500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.project_ticket_activity (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  before_value TEXT NOT NULL DEFAULT '',
  after_value TEXT NOT NULL DEFAULT '',
  user_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_ticket_activity_ticket_idx ON tracker.project_ticket_activity (ticket_id);
CREATE INDEX IF NOT EXISTS project_ticket_activity_fecha_idx ON tracker.project_ticket_activity (created_at);

CREATE TABLE IF NOT EXISTS tracker.project_ticket_dependencies (
  ticket_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  blocked_by_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_id, blocked_by_id),
  CHECK (ticket_id <> blocked_by_id)
);
CREATE INDEX IF NOT EXISTS project_ticket_dependencies_bloqueante_idx ON tracker.project_ticket_dependencies (blocked_by_id);

CREATE TABLE IF NOT EXISTS tracker.project_ticket_labels (
  ticket_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  PRIMARY KEY (ticket_id, label)
);

CREATE TABLE IF NOT EXISTS tracker.project_ticket_criteria (
  ticket_id TEXT PRIMARY KEY REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  items JSONB NOT NULL DEFAULT '[]'
);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DROP TABLE IF EXISTS tracker.project_ticket_activity;
DROP TABLE IF EXISTS tracker.project_ticket_dependencies;
DROP TABLE IF EXISTS tracker.project_ticket_labels;
DROP TABLE IF EXISTS tracker.project_ticket_criteria;
    `);
  }
}
