import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/** Qué cambió en una edición. */
export type CambioDocumento = 'titulo' | 'contenido' | 'proyecto';

// tracker.project_document_edits: historial de ediciones de un documento (quién, cuándo y qué).
// Se agrega una fila por cada guardado que cambió algo.
@Entity({ name: 'project_document_edits', schema: 'tracker' })
@Index('project_document_edits_documento_idx', ['documentId', 'createdAt'])
export class ProjectDocumentEditEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'document_id', type: 'text' })
  documentId: string;

  /** uid de Firebase de quien editó. */
  @Column({ name: 'user_id', type: 'text', nullable: true })
  userId: string | null;

  @Column({ name: 'user_name', type: 'text' })
  userName: string;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  changes: CambioDocumento[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
