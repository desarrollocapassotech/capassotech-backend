import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recibo editado en la vista previa antes de emitirlo (líneas, nombre y medio de pago): es lo que
 * se imprime y se manda por email. Solo agrega una columna nullable: se puede correr antes de
 * desplegar el código.
 */
export class AddReciboEditado1735754000000 implements MigrationInterface {
  name = 'AddReciboEditado1735754000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_imputations
  ADD COLUMN IF NOT EXISTS recibo_editado JSONB;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.cc_imputations DROP COLUMN IF EXISTS recibo_editado;
    `);
  }
}
