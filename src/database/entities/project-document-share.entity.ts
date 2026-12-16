import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

// tracker.project_document_shares: a quién se le compartió un documento por correo. A todos
// les llega el enlace público; quien está en el tracker y no es cliente además lo puede editar
// desde el tracker (puede_editar), aunque no sea de los roles que editan todo.
@Entity({ name: 'project_document_shares', schema: 'tracker' })
@Unique('project_document_shares_documento_email_key', ['documentId', 'email'])
@Index('project_document_shares_user_idx', ['userId'])
export class ProjectDocumentShareEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'document_id', type: 'text' })
  documentId: string;

  /** Siempre en minúsculas. */
  @Column({ type: 'text' })
  email: string;

  /** uid de Firebase si el correo es de alguien registrado en el tracker. */
  @Column({ name: 'user_id', type: 'text', nullable: true })
  userId: string | null;

  @Column({ type: 'text', default: '' })
  name: string;

  @Column({ name: 'can_edit', type: 'boolean', default: false })
  canEdit: boolean;

  @Column({ name: 'shared_by_name', type: 'text' })
  sharedByName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
