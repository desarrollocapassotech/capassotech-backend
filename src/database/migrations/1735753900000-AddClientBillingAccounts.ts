import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Otras cuentas para facturar de un cliente (otro nombre o CUIT, en la misma cuenta corriente) y,
 * en cada imputación, a nombre de cuál se emitió el comprobante. Solo agrega columnas nullable: se
 * puede correr antes de desplegar el código.
 */
export class AddClientBillingAccounts1735753900000 implements MigrationInterface {
  name = 'AddClientBillingAccounts1735753900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.clients
  ADD COLUMN IF NOT EXISTS billing_accounts JSONB;
ALTER TABLE tracker.cc_imputations
  ADD COLUMN IF NOT EXISTS destinatario JSONB;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_imputations DROP COLUMN IF EXISTS destinatario;
ALTER TABLE tracker.clients DROP COLUMN IF EXISTS billing_accounts;
    `);
  }
}
