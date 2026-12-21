import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * GitHub: repositorios de cada proyecto y los commits y PR que mencionan el código de una tarea.
 */
export class AddGithubRepos1735756100000 implements MigrationInterface {
  name = 'AddGithubRepos1735756100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tracker.projects
        ADD COLUMN IF NOT EXISTS github_repos TEXT[] NOT NULL DEFAULT '{}';
      CREATE TABLE IF NOT EXISTS tracker.ticket_github_events (
        id TEXT PRIMARY KEY,
        ticket_id TEXT NOT NULL REFERENCES tracker.project_tickets(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('commit', 'pr')),
        repo TEXT NOT NULL,
        ref TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        author TEXT,
        state TEXT,
        branch TEXT,
        occurred_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (ticket_id, kind, repo, ref)
      );
      CREATE INDEX IF NOT EXISTS ticket_github_events_ticket_idx ON tracker.ticket_github_events (ticket_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS tracker.ticket_github_events;
      ALTER TABLE tracker.projects DROP COLUMN IF EXISTS github_repos;
    `);
  }
}
