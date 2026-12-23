import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Documentos vinculados a tareas: una tarea puede tener documentos de la sección Documentos.
 * Solo crea una tabla nueva. Si el código sale antes que la migración, las tareas siguen andando
 * (sin documentos) y vincular da error hasta correrla.
 */
export class AddTicketDocuments1735756400000 implements MigrationInterface {
  name = 'AddTicketDocuments1735756400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.project_ticket_documents (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES tracker.project_documents(id) ON DELETE CASCADE,
  linked_by_uid TEXT NOT NULL,
  linked_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_ticket_documents_ticket_idx ON tracker.project_ticket_documents (ticket_id);
CREATE UNIQUE INDEX IF NOT EXISTS project_ticket_documents_unico ON tracker.project_ticket_documents (ticket_id, document_id);
CREATE INDEX IF NOT EXISTS project_ticket_documents_documento_idx ON tracker.project_ticket_documents (document_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS tracker.project_ticket_documents;`,
    );
  }
}
