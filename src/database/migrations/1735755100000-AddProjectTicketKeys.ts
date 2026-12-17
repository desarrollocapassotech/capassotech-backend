import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Códigos de tareas por proyecto, como en Jira: cada proyecto tiene su clave (VTO, FAK…) y cada
 * tarea guarda su código (VTO-123), que es con lo que se cargan las horas.
 * - La clave sale de las horas cargadas: el prefijo más usado en las tareas del proyecto
 *   (VTO-123 → VTO). Si no tiene horas con código, del primer "ID de Jira" (VTO-1 → VTO).
 *   Solo cuando ningún otro proyecto da la misma; si no, queda vacía y se carga a mano.
 * - Las tareas que ya existían quedan como TK-<número>, así no se rompen horas cargadas con eso.
 */
export class AddProjectTicketKeys1735755100000 implements MigrationInterface {
  name = 'AddProjectTicketKeys1735755100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.projects ADD COLUMN IF NOT EXISTS ticket_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS projects_ticket_key_idx ON tracker.projects (ticket_key) WHERE ticket_key IS NOT NULL;

WITH usos AS (
  SELECT project_id AS id,
         upper(substring(trim(task_id) FROM '^([A-Za-z][A-Za-z0-9]{0,9})-[0-9]+$')) AS clave,
         count(*) AS veces
    FROM tracker.time_entries
   WHERE project_id IS NOT NULL
   GROUP BY 1, 2
), mejor AS (
  SELECT DISTINCT ON (id) id, clave
    FROM usos
   WHERE clave IS NOT NULL
   ORDER BY id, veces DESC, clave
)
UPDATE tracker.projects p
   SET ticket_key = m.clave
  FROM mejor m
 WHERE p.id = m.id
   AND p.ticket_key IS NULL
   AND (SELECT count(*) FROM mejor o WHERE o.clave = m.clave) = 1
   AND NOT EXISTS (SELECT 1 FROM tracker.projects q WHERE q.ticket_key = m.clave);

WITH claves AS (
  SELECT id, upper(trim(split_part(jira_ids[1], '-', 1))) AS clave
    FROM tracker.projects
   WHERE cardinality(jira_ids) > 0 AND ticket_key IS NULL
)
UPDATE tracker.projects p
   SET ticket_key = c.clave
  FROM claves c
 WHERE p.id = c.id
   AND c.clave ~ '^[A-Z][A-Z0-9]{0,9}$'
   AND (SELECT count(*) FROM claves o WHERE o.clave = c.clave) = 1
   AND NOT EXISTS (SELECT 1 FROM tracker.projects q WHERE q.ticket_key = c.clave);

ALTER TABLE tracker.project_tickets ADD COLUMN IF NOT EXISTS codigo TEXT;
UPDATE tracker.project_tickets SET codigo = 'TK-' || numero WHERE codigo IS NULL;
ALTER TABLE tracker.project_tickets ALTER COLUMN codigo SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS project_tickets_codigo_idx ON tracker.project_tickets (codigo);
ALTER TABLE tracker.project_tickets DROP CONSTRAINT IF EXISTS project_tickets_numero_key;
ALTER TABLE tracker.project_tickets ALTER COLUMN numero DROP DEFAULT;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE tracker.project_tickets ALTER COLUMN numero SET DEFAULT nextval('tracker.project_tickets_numero_seq');
DROP INDEX IF EXISTS tracker.project_tickets_codigo_idx;
ALTER TABLE tracker.project_tickets DROP COLUMN IF EXISTS codigo;
DROP INDEX IF EXISTS tracker.projects_ticket_key_idx;
ALTER TABLE tracker.projects DROP COLUMN IF EXISTS ticket_key;
    `);
  }
}
