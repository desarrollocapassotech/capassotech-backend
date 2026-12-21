import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tareas: columnas del tablero editables por proyecto y sprints con backlog (como en Jira).
 * Las columnas por defecto de cada proyecto (Por hacer, En curso, En revisión, Hecho) y la columna
 * de las tareas que ya existen se crean al abrir el tablero, no acá.
 */
export class AddTicketBoardColumnsAndSprints1735755800000 implements MigrationInterface {
  name = 'AddTicketBoardColumnsAndSprints1735755800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tracker.project_board_columns (
        id         TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES tracker.projects(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        category   TEXT NOT NULL DEFAULT 'por_hacer'
                   CHECK (category IN ('por_hacer', 'en_curso', 'hecho')),
        position   DOUBLE PRECISION NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS project_board_columns_project_idx
        ON tracker.project_board_columns (project_id);

      CREATE TABLE IF NOT EXISTS tracker.project_sprints (
        id           TEXT PRIMARY KEY,
        project_id   TEXT NOT NULL REFERENCES tracker.projects(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        goal         TEXT NOT NULL DEFAULT '',
        state        TEXT NOT NULL DEFAULT 'planificado'
                     CHECK (state IN ('planificado', 'activo', 'cerrado')),
        start_date   DATE,
        end_date     DATE,
        position     DOUBLE PRECISION NOT NULL DEFAULT 0,
        completed_at TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS project_sprints_project_idx
        ON tracker.project_sprints (project_id);
      -- Un solo sprint activo por proyecto.
      CREATE UNIQUE INDEX IF NOT EXISTS project_sprints_un_activo
        ON tracker.project_sprints (project_id) WHERE state = 'activo';

      ALTER TABLE tracker.project_tickets
        ADD COLUMN IF NOT EXISTS column_id TEXT
          REFERENCES tracker.project_board_columns(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS sprint_id TEXT
          REFERENCES tracker.project_sprints(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS rank DOUBLE PRECISION NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS project_tickets_sprint_idx
        ON tracker.project_tickets (sprint_id);
      -- El backlog arranca en el orden en que se crearon las tareas.
      UPDATE tracker.project_tickets t SET rank = o.n
        FROM (SELECT id, row_number() OVER (PARTITION BY project_id ORDER BY created_at) AS n
                FROM tracker.project_tickets) o
       WHERE o.id = t.id AND t.rank = 0;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tracker.project_tickets
        DROP COLUMN IF EXISTS rank,
        DROP COLUMN IF EXISTS sprint_id,
        DROP COLUMN IF EXISTS column_id;
      DROP TABLE IF EXISTS tracker.project_sprints;
      DROP TABLE IF EXISTS tracker.project_board_columns;
    `);
  }
}
