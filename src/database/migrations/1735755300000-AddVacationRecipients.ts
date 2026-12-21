import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A quiénes se les avisa de unas vacaciones, elegidos al cargarlas. Null (las ya cargadas): a su
 * equipo. Solo agrega una columna: correrla antes de desplegar el código.
 */
export class AddVacationRecipients1735755300000 implements MigrationInterface {
  name = 'AddVacationRecipients1735755300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tracker.vacations ADD COLUMN IF NOT EXISTS avisar_a TEXT[];`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tracker.vacations DROP COLUMN IF EXISTS avisar_a;`,
    );
  }
}
