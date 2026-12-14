import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lo que el dueño saca cada mes para su sueldo (ARS), para el Flujo de caja del Panel; el porcentaje
 * del flujo neto que se sugiere retirar (en cc_config) y los avisos mensuales ya mandados. Solo
 * agrega: se puede correr antes de desplegar el código.
 */
export class AddCcOwnerWithdrawals1735754300000 implements MigrationInterface {
  name = 'AddCcOwnerWithdrawals1735754300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE IF NOT EXISTS tracker.cc_owner_withdrawals (
  month      TEXT NOT NULL PRIMARY KEY CHECK (month ~ '^\\d{4}-\\d{2}$'),
  amount     NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE tracker.cc_config ADD COLUMN IF NOT EXISTS owner_withdrawal_pct NUMERIC(5,2)
  CHECK (owner_withdrawal_pct >= 0 AND owner_withdrawal_pct <= 100);
CREATE TABLE IF NOT EXISTS tracker.cc_withdrawal_reminders (
  month   TEXT NOT NULL PRIMARY KEY,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DROP TABLE IF EXISTS tracker.cc_withdrawal_reminders;
ALTER TABLE tracker.cc_config DROP COLUMN IF EXISTS owner_withdrawal_pct;
DROP TABLE IF EXISTS tracker.cc_owner_withdrawals;
    `);
  }
}
