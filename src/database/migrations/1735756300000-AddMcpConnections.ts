import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MCP del tracker (Claude Code y claude.ai): apps registradas por OAuth y conexiones de cada
 * usuario, con sus códigos y tokens hasheados. Solo crea tablas nuevas: se puede correr antes o
 * después de desplegar.
 */
export class AddMcpConnections1735756300000 implements MigrationInterface {
  name = 'AddMcpConnections1735756300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tracker.mcp_clients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        redirect_uris TEXT[] NOT NULL,
        secret_hash TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS tracker.mcp_connections (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL REFERENCES tracker.mcp_clients(id) ON DELETE CASCADE,
        client_name TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        code_challenge TEXT NOT NULL,
        state TEXT,
        status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'activa', 'revocada')),
        user_uid TEXT,
        user_email TEXT,
        user_name TEXT,
        code_hash TEXT UNIQUE,
        code_expires_at TIMESTAMPTZ,
        access_hash TEXT UNIQUE,
        access_expires_at TIMESTAMPTZ,
        refresh_hash TEXT UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        approved_at TIMESTAMPTZ,
        last_used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS mcp_connections_user_idx ON tracker.mcp_connections (user_uid);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS tracker.mcp_connections;
      DROP TABLE IF EXISTS tracker.mcp_clients;
    `);
  }
}
