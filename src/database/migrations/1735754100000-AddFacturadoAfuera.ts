import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cobro de cliente facturado por fuera sin comprobante cargado: en el Panel cuenta como facturado
 * (en la fecha del cobro) y no como cobrado sin facturar. Solo agrega una columna con default: se
 * puede correr antes de desplegar el código.
 */
export class AddFacturadoAfuera1735754100000 implements MigrationInterface {
  name = 'AddFacturadoAfuera1735754100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_movements
  ADD COLUMN IF NOT EXISTS facturado_afuera BOOLEAN NOT NULL DEFAULT FALSE;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_movements DROP COLUMN IF EXISTS facturado_afuera;
    `);
  }
}
