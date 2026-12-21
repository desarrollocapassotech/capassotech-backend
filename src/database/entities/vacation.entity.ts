import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

// tracker.vacations: días de vacaciones que carga cada colaborador (del `desde` al `hasta`,
// ambos incluidos). Al cargarlas se le avisa a su equipo, y otra vez una semana antes.
@Entity({ name: 'vacations', schema: 'tracker' })
export class VacationEntity {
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

  // A quiénes se les avisa (ids de colaboradores), elegidos al cargarlas. Null: a su equipo, el
  // que tenga en cada aviso (las cargadas antes de poder elegir).
  @Column({ name: 'avisar_a', type: 'text', array: true, nullable: true })
  avisarA: string[] | null;

  // Cuándo salió el aviso de una semana antes. Se marca también al cargarlas si faltaba una semana
  // o menos (el aviso de la carga ya lo cubre). Null: todavía no salió.
  @Column({ name: 'aviso_previo_at', type: 'timestamptz', nullable: true })
  avisoPrevioAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
