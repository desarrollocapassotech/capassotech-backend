import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sección Documentos: documentos de texto enriquecido (HTML saneado) de cada proyecto, con un
 * enlace público opcional. Solo crea una tabla nueva: se puede correr antes de desplegar el
 * código y no toca nada de lo que ya existe.
 */
export class AddProjectDocuments1735754600000 implements MigrationInterface {
  name = 'AddProjectDocuments1735754600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.project_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES tracker.projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  content_html TEXT NOT NULL DEFAULT '',
  public_token TEXT UNIQUE,
  created_by_uid TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  updated_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_documents_project_idx ON tracker.project_documents (project_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.project_documents;`);
  }
}
