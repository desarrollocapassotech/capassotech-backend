import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

// tracker.project_documents: documentos de texto enriquecido de cada proyecto (sección
// Documentos), para admin, analistas funcionales y QA. Se pueden compartir con un enlace
// público: quien tiene el enlace ve el título y el contenido, nada más.
@Entity({ name: 'project_documents', schema: 'tracker' })
@Index('project_documents_project_idx', ['projectId'])
export class ProjectDocumentEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'project_id', type: 'text' })
  projectId: string;

  @Column({ type: 'text' })
  title: string;

  /** HTML ya saneado. */
  @Column({ name: 'content_html', type: 'text', default: '' })
  contentHtml: string;

  /** Token del enlace público. Null: no está compartido. Nunca sale en la lista. */
  @Column({ name: 'public_token', type: 'text', nullable: true, unique: true })
  publicToken: string | null;

  /** uid de Firebase Auth de quien lo creó: puede borrarlo aunque no sea admin. */
  @Column({ name: 'created_by_uid', type: 'text' })
  createdByUid: string;

  @Column({ name: 'created_by_name', type: 'text' })
  createdByName: string;

  @Column({ name: 'updated_by_name', type: 'text', nullable: true })
  updatedByName: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
