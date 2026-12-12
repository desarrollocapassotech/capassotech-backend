import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Elimina tracker.balance_summary_sends: el resumen semanal del balance por email se dio de baja
 * junto con el Balance por cliente del Panel. Correrla DESPUÉS de desplegar el código que ya no
 * usa la tabla: con el código anterior, el cron de los viernes falla sin ella.
 * El `down` recrea la tabla vacía: los registros de envíos no se recuperan.
 */
export class DropBalanceSummarySends1735754200000 implements MigrationInterface {
  name = 'DropBalanceSummarySends1735754200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.balance_summary_sends;`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.balance_summary_sends (
  send_date DATE NOT NULL PRIMARY KEY,
  sent_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
    `);
  }
}
