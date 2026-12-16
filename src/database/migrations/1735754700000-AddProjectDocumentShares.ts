import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Documentos compartidos por correo: a quién se le mandó cada documento y si lo puede editar
 * desde el tracker. Solo crea una tabla nueva; correrla antes de desplegar el código, porque la
 * lista de documentos la consulta.
 */
export class AddProjectDocumentShares1735754700000 implements MigrationInterface {
  name = 'AddProjectDocumentShares1735754700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.project_document_shares (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES tracker.project_documents(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email) AND position('@' in email) > 1),
  user_id TEXT,
  name TEXT NOT NULL DEFAULT '',
  can_edit BOOLEAN NOT NULL DEFAULT false,
  shared_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT project_document_shares_documento_email_key UNIQUE (document_id, email)
);
CREATE INDEX IF NOT EXISTS project_document_shares_user_idx ON tracker.project_document_shares (user_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS tracker.project_document_shares;`,
    );
  }
}
