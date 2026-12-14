import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lo que la empresa tiene ahorrado al empezar el saldo del Flujo de caja (ARS), en cc_config. Solo
 * agrega una columna: se puede correr antes de desplegar el código.
 */
export class AddCcOpeningBalance1735754400000 implements MigrationInterface {
  name = 'AddCcOpeningBalance1735754400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_config ADD COLUMN IF NOT EXISTS opening_balance NUMERIC(14,2)
  CHECK (opening_balance >= 0);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tracker.cc_config DROP COLUMN IF EXISTS opening_balance;`);
  }
}
