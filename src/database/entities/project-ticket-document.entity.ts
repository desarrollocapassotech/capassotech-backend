import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

// tracker.project_ticket_documents: documentos de la sección Documentos vinculados a una tarea.
// Solo el vínculo: el documento sigue en su proyecto con sus permisos. Si se borra la tarea o el
// documento, el vínculo se va solo (ON DELETE CASCADE).
@Entity({ name: 'project_ticket_documents', schema: 'tracker' })
@Index('project_ticket_documents_ticket_idx', ['ticketId'])
@Index('project_ticket_documents_unico', ['ticketId', 'documentId'], {
  unique: true,
})
export class ProjectTicketDocumentEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'ticket_id', type: 'text' })
  ticketId: string;

  @Column({ name: 'document_id', type: 'text' })
  documentId: string;

  @Column({ name: 'linked_by_uid', type: 'text' })
  linkedByUid: string;

  @Column({ name: 'linked_by_name', type: 'text' })
  linkedByName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
