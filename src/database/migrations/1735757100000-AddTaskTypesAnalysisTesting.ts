import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tipos de tarea Análisis ('analysis') y Testing ('testing') al cargar horas.
 * Postgres no permite quitar valores de un enum, así que down() no hace nada.
 */
export class AddTaskTypesAnalysisTesting1735757100000 implements MigrationInterface {
  name = 'AddTaskTypesAnalysisTesting1735757100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE tracker.task_billing_type ADD VALUE IF NOT EXISTS 'analysis';`,
    );
    await queryRunner.query(
      `ALTER TYPE tracker.task_billing_type ADD VALUE IF NOT EXISTS 'testing';`,
    );
  }

  public async down(): Promise<void> {
    // No-op a propósito: Postgres no soporta DROP VALUE en un tipo ENUM.
  }
}
