import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Resúmenes semanales de pendientes de la cuenta corriente ya mandados, uno por día de envío, para
 * no repetirlos si el cron corre dos veces. Solo agrega una tabla: se puede correr antes de
 * desplegar el código.
 */
export class AddCcPendingDigestSends1735753800000 implements MigrationInterface {
  name = 'AddCcPendingDigestSends1735753800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.cc_pending_digest_sends (
  send_date DATE NOT NULL PRIMARY KEY,
  sent_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.cc_pending_digest_sends;`);
  }
}
