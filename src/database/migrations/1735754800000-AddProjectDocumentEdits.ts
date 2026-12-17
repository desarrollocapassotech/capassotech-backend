import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Historial de ediciones de cada documento: quién lo editó, cuándo y qué cambió (título,
 * contenido o proyecto). Solo crea una tabla nueva. Si el código sale antes que la migración,
 * editar sigue andando; el historial queda vacío hasta correrla.
 */
export class AddProjectDocumentEdits1735754800000 implements MigrationInterface {
  name = 'AddProjectDocumentEdits1735754800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.project_document_edits (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES tracker.project_documents(id) ON DELETE CASCADE,
  user_id TEXT,
  user_name TEXT NOT NULL,
  changes TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_document_edits_documento_idx ON tracker.project_document_edits (document_id, created_at DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS tracker.project_document_edits;`,
    );
  }
}
