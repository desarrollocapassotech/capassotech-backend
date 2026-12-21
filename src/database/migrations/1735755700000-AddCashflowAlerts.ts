import { MigrationInterface, QueryRunner } from 'typeorm';

/** Aviso de flujo de caja negativo en los próximos meses: qué revisión ya avisó, para no repetirla. */
export class AddCashflowAlerts1735755700000 implements MigrationInterface {
  name = 'AddCashflowAlerts1735755700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tracker.cc_cashflow_alerts (
        send_date DATE PRIMARY KEY,
        sent_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tracker.cc_cashflow_alerts;`);
  }
}
