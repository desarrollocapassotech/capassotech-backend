import { MigrationInterface, QueryRunner } from 'typeorm';

/** Tipo de tarea propio: el valor 'other' y su nombre en task_type_label. */
export class AddCustomTaskType1735755400000 implements MigrationInterface {
  name = 'AddCustomTaskType1735755400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE tracker.task_billing_type ADD VALUE IF NOT EXISTS 'other';`,
    );
    await queryRunner.query(
      `ALTER TABLE tracker.time_entries ADD COLUMN IF NOT EXISTS task_type_label VARCHAR(60);`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // El valor del enum no se puede quitar en Postgres; solo se borra la columna.
    await queryRunner.query(
      `ALTER TABLE tracker.time_entries DROP COLUMN IF EXISTS task_type_label;`,
    );
  }
}
