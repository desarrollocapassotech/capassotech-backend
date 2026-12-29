import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

// tracker.user_two_factor: la verificación en dos pasos (app de autenticación) de cada usuario,
// por UID de Firebase. Si no hay fila, no la tiene. La clave va cifrada y los códigos de respaldo
// hasheados: con la base sola no se pueden usar.
@Entity({ name: 'user_two_factor', schema: 'tracker' })
export class UserTwoFactorEntity {
  @PrimaryColumn({ name: 'user_id', type: 'text' })
  userId: string;

  /** La clave en uso. Null mientras se está activando. */
  @Column({ type: 'text', nullable: true })
  secret: string | null;

  /** La clave del QR que se mostró y todavía no se confirmó con un código. */
  @Column({ name: 'pending_secret', type: 'text', nullable: true })
  pendingSecret: string | null;

  @Column({ name: 'enabled_at', type: 'timestamptz', nullable: true })
  enabledAt: Date | null;

  @Column({
    name: 'backup_codes',
    type: 'text',
    array: true,
    default: () => "'{}'",
  })
  backupCodes: string[];

  /** El último paso de 30 s usado: un código no sirve dos veces. bigint llega como string. */
  @Column({ name: 'last_used_step', type: 'bigint', nullable: true })
  lastUsedStep: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
