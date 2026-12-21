import { MigrationInterface, QueryRunner } from 'typeorm';

/** Aviso del fin de sprint: para qué fecha de fin ya se le avisó al equipo, para no repetirlo. */
export class AddSprintEndReminders1735755900000 implements MigrationInterface {
  name = 'AddSprintEndReminders1735755900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tracker.project_sprints ADD COLUMN IF NOT EXISTS end_reminder_for DATE;`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tracker.project_sprints DROP COLUMN IF EXISTS end_reminder_for;`,
    );
  }
}
