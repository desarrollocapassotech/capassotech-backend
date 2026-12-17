import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tareas (ticketera interna): cada tarea es "tarea" o "bug". Las que ya existen quedan como tarea.
 */
export class AddProjectTicketType1735755000000 implements MigrationInterface {
  name = 'AddProjectTicketType1735755000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.project_tickets
  ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'tarea'
  CHECK (type IN ('tarea', 'bug'));
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tracker.project_tickets DROP COLUMN IF EXISTS type;`,
    );
  }
}
