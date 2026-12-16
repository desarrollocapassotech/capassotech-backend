import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sección Documentos: documentos de cada proyecto, de texto (HTML saneado) o archivos PDF/Word
 * (en Firebase Storage, sin URL pública). Solo crea una tabla nueva: se puede correr antes de
 * desplegar el código y no toca nada de lo que ya existe.
 */
export class AddProjectDocuments1735754600000 implements MigrationInterface {
  name = 'AddProjectDocuments1735754600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.project_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES tracker.projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('texto', 'archivo')),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('funcional', 'qa', 'general')),
  content_html TEXT,
  file_path TEXT,
  file_name TEXT,
  file_type TEXT,
  file_size INTEGER,
  created_by_uid TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  updated_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind <> 'archivo' OR (file_path IS NOT NULL AND file_name IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS project_documents_project_idx ON tracker.project_documents (project_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.project_documents;`);
  }
}
