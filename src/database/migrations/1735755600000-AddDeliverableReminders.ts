import { MigrationInterface, QueryRunner } from 'typeorm';

/** Avisos por email de los vencimientos de entregables: cuál ya salió, para no repetirlo. */
export class AddDeliverableReminders1735755600000 implements MigrationInterface {
  name = 'AddDeliverableReminders1735755600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tracker.deliverable_reminders (
        deliverable_id TEXT NOT NULL REFERENCES tracker.project_deliverables(id) ON DELETE CASCADE,
        tipo           TEXT NOT NULL,
        fecha          DATE NOT NULL,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (deliverable_id, tipo, fecha)
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS tracker.deliverable_reminders;`,
    );
  }
}
