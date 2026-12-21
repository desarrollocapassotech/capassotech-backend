import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tareas: primer número de la numeración de cada proyecto (para no chocar con códigos que ya
 * tienen horas) y horas estimadas de cada tarea.
 */
export class AddTicketStartAndEstimates1735756000000 implements MigrationInterface {
  name = 'AddTicketStartAndEstimates1735756000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tracker.projects
        ADD COLUMN IF NOT EXISTS ticket_start INTEGER CHECK (ticket_start IS NULL OR ticket_start >= 1);
      ALTER TABLE tracker.project_tickets
        ADD COLUMN IF NOT EXISTS estimated_hours NUMERIC(8, 2) CHECK (estimated_hours IS NULL OR estimated_hours >= 0);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tracker.project_tickets DROP COLUMN IF EXISTS estimated_hours;
      ALTER TABLE tracker.projects DROP COLUMN IF EXISTS ticket_start;
    `);
  }
}
