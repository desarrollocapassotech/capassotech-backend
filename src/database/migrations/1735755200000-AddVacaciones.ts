import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vacaciones de los colaboradores: cada uno carga las suyas (admin, las de cualquiera) y se le
 * avisa por mail a su equipo al cargarlas y una semana antes. aviso_previo_at marca que el aviso
 * de la semana previa ya salió (o que no hace falta, porque se cargaron con menos de una semana).
 * Solo agrega una tabla: correrla antes de desplegar el código.
 */
export class AddVacaciones1735755200000 implements MigrationInterface {
  name = 'AddVacaciones1735755200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.vacaciones (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collaborator_id TEXT NOT NULL REFERENCES tracker.collaborators(id) ON DELETE CASCADE,
  desde           DATE NOT NULL,
  hasta           DATE NOT NULL,
  nota            TEXT,
  creado_por_uid  TEXT NOT NULL,
  aviso_previo_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (hasta >= desde)
);
CREATE INDEX IF NOT EXISTS vacaciones_collaborator_idx ON tracker.vacaciones (collaborator_id, desde);
CREATE INDEX IF NOT EXISTS vacaciones_desde_idx ON tracker.vacaciones (desde);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.vacaciones;`);
  }
}
