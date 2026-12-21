import { MigrationInterface, QueryRunner } from 'typeorm';

/** Entregable hecho: deja de figurar en los vencimientos. */
export class AddDeliverableCompleted1735755500000 implements MigrationInterface {
  name = 'AddDeliverableCompleted1735755500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tracker.project_deliverables ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tracker.project_deliverables DROP COLUMN IF EXISTS completed_at;`,
    );
  }
}
