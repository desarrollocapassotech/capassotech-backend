import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Facturas de un cargo que se anularon con una nota de crédito: ya no lo cubren (el cargo vuelve a
 * poder emitir), pero quedan a la vista en la cuenta con su nota.
 * Solo agrega: correrla antes de desplegar el código que la usa.
 */
export class AddComprobantesAnuladosCargo1735753700000 implements MigrationInterface {
  name = 'AddComprobantesAnuladosCargo1735753700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_movements
  ADD COLUMN IF NOT EXISTS comprobantes_anulados JSONB;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_movements
  DROP COLUMN IF EXISTS comprobantes_anulados;
    `);
  }
}
