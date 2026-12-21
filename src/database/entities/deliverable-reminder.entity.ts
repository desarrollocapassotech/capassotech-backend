import { CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

// tracker.deliverable_reminders: qué aviso de vencimiento ya salió para cada entregable y día
// (entregables-avisos.service.ts). La PK hace de lock: el mismo aviso no sale dos veces.
@Entity({ name: 'deliverable_reminders', schema: 'tracker' })
export class DeliverableReminderEntity {
  @PrimaryColumn({ name: 'deliverable_id', type: 'text' })
  deliverableId: string;

  @PrimaryColumn({ type: 'text' })
  tipo: string;

  @PrimaryColumn({ type: 'date' })
  fecha: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
