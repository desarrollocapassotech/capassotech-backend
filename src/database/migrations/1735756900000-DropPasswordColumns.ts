import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Elimina tracker.clients.password y tracker.collaborators.password: eran una copia en texto plano
 * de la contraseña de Firebase, que es la única que se usa para entrar.
 * Correrla DESPUÉS de desplegar el código que ya no las escribe: con el código anterior, crear o
 * editar un cliente o un colaborador falla sin la columna.
 * El `down` recrea las columnas vacías: las contraseñas no se recuperan.
 */
export class DropPasswordColumns1735756900000 implements MigrationInterface {
  name = 'DropPasswordColumns1735756900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tracker.clients DROP COLUMN IF EXISTS password;`);
    await queryRunner.query(`ALTER TABLE tracker.collaborators DROP COLUMN IF EXISTS password;`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tracker.clients ADD COLUMN IF NOT EXISTS password TEXT NULL;`);
    await queryRunner.query(`ALTER TABLE tracker.collaborators ADD COLUMN IF NOT EXISTS password TEXT NULL;`);
  }
}
