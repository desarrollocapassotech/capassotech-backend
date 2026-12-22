import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tipos de tarea y jerarquía, como en Jira: épica > historia de usuario > subtareas (desarrollo,
 * bug, testing, reunión, análisis). Las que eran "tarea" pasan a "desarrollo". parent_id: la
 * épica de una historia o la historia de una subtarea; si se borra, las de adentro quedan sueltas.
 */
export class AddTicketHierarchy1735756200000 implements MigrationInterface {
  name = 'AddTicketHierarchy1735756200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'tracker.project_tickets'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%type%'
       AND pg_get_constraintdef(oid) ILIKE '%bug%'
  LOOP
    EXECUTE format('ALTER TABLE tracker.project_tickets DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
UPDATE tracker.project_tickets SET type = 'desarrollo' WHERE type = 'tarea';
ALTER TABLE tracker.project_tickets ALTER COLUMN type SET DEFAULT 'desarrollo';
ALTER TABLE tracker.project_tickets ADD CONSTRAINT project_tickets_type_check
  CHECK (type IN ('epica', 'historia', 'desarrollo', 'bug', 'testing', 'reunion', 'analisis'));

ALTER TABLE tracker.project_tickets ADD COLUMN IF NOT EXISTS parent_id TEXT
  REFERENCES tracker.project_tickets(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS project_tickets_parent_idx
  ON tracker.project_tickets (parent_id) WHERE parent_id IS NOT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
DROP INDEX IF EXISTS tracker.project_tickets_parent_idx;
ALTER TABLE tracker.project_tickets DROP COLUMN IF EXISTS parent_id;
ALTER TABLE tracker.project_tickets DROP CONSTRAINT IF EXISTS project_tickets_type_check;
UPDATE tracker.project_tickets SET type = 'tarea' WHERE type <> 'bug';
ALTER TABLE tracker.project_tickets ALTER COLUMN type SET DEFAULT 'tarea';
ALTER TABLE tracker.project_tickets ADD CONSTRAINT project_tickets_type_check
  CHECK (type IN ('tarea', 'bug'));
    `);
  }
}
