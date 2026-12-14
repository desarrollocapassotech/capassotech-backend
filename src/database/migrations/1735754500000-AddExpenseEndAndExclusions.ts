import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gastos mensuales y anuales que se eliminan solo un mes (excluded_months) o desde un mes en
 * adelante (end_month). Solo agrega columnas: se puede correr antes de desplegar el código.
 */
export class AddExpenseEndAndExclusions1735754500000 implements MigrationInterface {
  name = 'AddExpenseEndAndExclusions1735754500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.expenses ADD COLUMN IF NOT EXISTS end_month TEXT CHECK (end_month ~ '^\\d{4}-\\d{2}$');
ALTER TABLE tracker.expenses ADD COLUMN IF NOT EXISTS excluded_months TEXT[] NOT NULL DEFAULT '{}';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.expenses DROP COLUMN IF EXISTS excluded_months;
ALTER TABLE tracker.expenses DROP COLUMN IF EXISTS end_month;
    `);
  }
}
