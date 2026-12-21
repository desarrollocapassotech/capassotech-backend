import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vacaciones de los colaboradores. Solo agrega una tabla: correrla antes de desplegar el código.
 */
export class AddVacations1735755200000 implements MigrationInterface {
  name = 'AddVacations1735755200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.vacations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collaborator_id TEXT NOT NULL REFERENCES tracker.collaborators(id) ON DELETE CASCADE,
  desde           DATE NOT NULL,
  hasta           DATE NOT NULL,
  nota            TEXT,
  aviso_previo_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (hasta >= desde)
);
CREATE INDEX IF NOT EXISTS vacations_collaborator_idx ON tracker.vacations (collaborator_id, desde);
CREATE INDEX IF NOT EXISTS vacations_aviso_pendiente_idx ON tracker.vacations (desde) WHERE aviso_previo_at IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.vacations;`);
  }
}
