import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

// MCP del tracker (Claude Code y claude.ai): las apps que se registraron solas (registro dinámico
// de OAuth) y las conexiones de cada usuario. Los códigos y tokens se guardan hasheados.

// tracker.mcp_clients
@Entity({ name: 'mcp_clients', schema: 'tracker' })
export class McpClientEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ name: 'redirect_uris', type: 'text', array: true })
  redirectUris: string[];

  /** Solo si la app pidió autenticarse con secreto (client_secret_post o _basic). */
  @Column({ name: 'secret_hash', type: 'text', nullable: true })
  secretHash: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

export type EstadoConexionMcp = 'pendiente' | 'activa' | 'revocada';

// tracker.mcp_connections: una por cada vez que alguien conecta Claude. Nace pendiente al pedir el
// permiso y queda activa cuando la persona lo aprueba en el tracker.
@Entity({ name: 'mcp_connections', schema: 'tracker' })
@Index('mcp_connections_user_idx', ['userUid'])
export class McpConnectionEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'client_id', type: 'text' })
  clientId: string;

  @Column({ name: 'client_name', type: 'text' })
  clientName: string;

  @Column({ name: 'redirect_uri', type: 'text' })
  redirectUri: string;

  @Column({ name: 'code_challenge', type: 'text' })
  codeChallenge: string;

  /** El state que mandó la app, para devolvérselo. */
  @Column({ type: 'text', nullable: true })
  state: string | null;

  @Column({ type: 'text', default: 'pendiente' })
  status: EstadoConexionMcp;

  @Column({ name: 'user_uid', type: 'text', nullable: true })
  userUid: string | null;

  @Column({ name: 'user_email', type: 'text', nullable: true })
  userEmail: string | null;

  @Column({ name: 'user_name', type: 'text', nullable: true })
  userName: string | null;

  @Column({ name: 'code_hash', type: 'text', nullable: true, unique: true })
  codeHash: string | null;

  @Column({ name: 'code_expires_at', type: 'timestamptz', nullable: true })
  codeExpiresAt: Date | null;

  @Column({ name: 'access_hash', type: 'text', nullable: true, unique: true })
  accessHash: string | null;

  @Column({ name: 'access_expires_at', type: 'timestamptz', nullable: true })
  accessExpiresAt: Date | null;

  @Column({ name: 'refresh_hash', type: 'text', nullable: true, unique: true })
  refreshHash: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;
}
