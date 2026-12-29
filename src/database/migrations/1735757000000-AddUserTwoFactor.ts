import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Verificación en dos pasos: una fila por usuario que la activó. Solo crea una tabla nueva. Si el
 * código sale antes que la migración, el login sigue igual que hoy y activarla da error hasta
 * correrla.
 */
export class AddUserTwoFactor1735757000000 implements MigrationInterface {
  name = 'AddUserTwoFactor1735757000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.user_two_factor (
  user_id TEXT PRIMARY KEY,
  secret TEXT NULL,
  pending_secret TEXT NULL,
  enabled_at TIMESTAMPTZ NULL,
  backup_codes TEXT[] NOT NULL DEFAULT '{}',
  last_used_step BIGINT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.user_two_factor;`);
  }
}
