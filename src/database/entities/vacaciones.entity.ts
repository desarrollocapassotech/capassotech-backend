import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

// tracker.vacaciones: días de vacaciones de un colaborador, de `desde` a `hasta` inclusive.
@Entity({ name: 'vacaciones', schema: 'tracker' })
export class VacacionesEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'collaborator_id', type: 'text' })
  collaboratorId: string;

  @Column({ type: 'date' })
  desde: string;

  @Column({ type: 'date' })
  hasta: string;

  @Column({ type: 'text', nullable: true })
  nota: string | null;

  /** uid de Firebase de quien las cargó (el colaborador o un admin). */
  @Column({ name: 'creado_por_uid', type: 'text' })
  creadoPorUid: string;

  /** Cuándo salió el aviso de "en una semana". Se marca al cargar si faltan 7 días o menos. */
  @Column({ name: 'aviso_previo_at', type: 'timestamptz', nullable: true })
  avisoPrevioAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
