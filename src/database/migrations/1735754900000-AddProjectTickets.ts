import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ticketera interna (sección Tickets): tickets de cada proyecto, sus comentarios y adjuntos.
 * Solo crea tablas nuevas (no toca tracker.tickets, que es la mesa de soporte para clientes):
 * se puede correr antes de desplegar el código.
 */
export class AddProjectTickets1735754900000 implements MigrationInterface {
  name = 'AddProjectTickets1735754900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE SEQUENCE IF NOT EXISTS tracker.project_tickets_numero_seq;
CREATE TABLE IF NOT EXISTS tracker.project_tickets (
  id TEXT PRIMARY KEY,
  numero INTEGER NOT NULL UNIQUE DEFAULT nextval('tracker.project_tickets_numero_seq'),
  project_id TEXT NOT NULL REFERENCES tracker.projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description_html TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'por_hacer' CHECK (status IN ('por_hacer', 'en_curso', 'en_revision', 'hecho')),
  priority TEXT NOT NULL DEFAULT 'media' CHECK (priority IN ('baja', 'media', 'alta', 'urgente')),
  assignee_id TEXT REFERENCES tracker.collaborators(id) ON DELETE SET NULL,
  due_date DATE,
  position DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_by_uid TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  updated_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER SEQUENCE tracker.project_tickets_numero_seq OWNED BY tracker.project_tickets.numero;
CREATE INDEX IF NOT EXISTS project_tickets_project_idx ON tracker.project_tickets (project_id);
CREATE INDEX IF NOT EXISTS project_tickets_assignee_idx ON tracker.project_tickets (assignee_id);

CREATE TABLE IF NOT EXISTS tracker.project_ticket_comments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  body_html TEXT NOT NULL,
  author_uid TEXT NOT NULL,
  author_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_ticket_comments_ticket_idx ON tracker.project_ticket_comments (ticket_id);

CREATE TABLE IF NOT EXISTS tracker.project_ticket_attachments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by_uid TEXT NOT NULL,
  uploaded_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_ticket_attachments_ticket_idx ON tracker.project_ticket_attachments (ticket_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DROP TABLE IF EXISTS tracker.project_ticket_attachments;
DROP TABLE IF EXISTS tracker.project_ticket_comments;
DROP TABLE IF EXISTS tracker.project_tickets;
DROP SEQUENCE IF EXISTS tracker.project_tickets_numero_seq;
    `);
  }
}
