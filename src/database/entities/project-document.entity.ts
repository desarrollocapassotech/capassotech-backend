import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/** texto: escrito en el editor (HTML saneado). archivo: un PDF o un Word subido. */
export type ProjectDocumentKind = 'texto' | 'archivo';
export const PROJECT_DOCUMENT_KINDS: ProjectDocumentKind[] = [
  'texto',
  'archivo',
];

/** Para quién es, sobre todo: análisis funcional, pruebas (QA) o general. */
export type ProjectDocumentCategory = 'funcional' | 'qa' | 'general';
export const PROJECT_DOCUMENT_CATEGORIES: ProjectDocumentCategory[] = [
  'funcional',
  'qa',
  'general',
];

// tracker.project_documents: documentos de cada proyecto (sección Documentos), para admin,
// analistas funcionales y QA. Los archivos viven en Firebase Storage sin URL pública: se bajan
// por el backend.
@Entity({ name: 'project_documents', schema: 'tracker' })
@Index('project_documents_project_idx', ['projectId'])
export class ProjectDocumentEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'project_id', type: 'text' })
  projectId: string;

  @Column({ type: 'text' })
  kind: ProjectDocumentKind;

  @Column({ type: 'text' })
  title: string;

  @Column({ type: 'text', default: 'general' })
  category: ProjectDocumentCategory;

  /** Solo en los de texto: HTML ya saneado. */
  @Column({ name: 'content_html', type: 'text', nullable: true })
  contentHtml: string | null;

  /** Solo en los archivos: dónde está en Storage. No es público. */
  @Column({ name: 'file_path', type: 'text', nullable: true })
  filePath: string | null;

  @Column({ name: 'file_name', type: 'text', nullable: true })
  fileName: string | null;

  @Column({ name: 'file_type', type: 'text', nullable: true })
  fileType: string | null;

  @Column({ name: 'file_size', type: 'integer', nullable: true })
  fileSize: number | null;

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
