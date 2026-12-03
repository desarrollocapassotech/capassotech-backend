import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { BillableBaseFactorStrategy, BillingCurrency } from './enums';

// Espejo de utils.ts -> BillableHoursCalculationConfig (se guarda tal cual en projects.billable_config, JSONB)
export interface BillableHoursCalculationConfig {
  baseFactorStrategy: BillableBaseFactorStrategy;
  customBaseFactor: number | null;
  markupMultiplier: number;
  internalBugMarkupMultiplier: number | null;
  additionalFixedHours: number;
  minimumBillableHours: number | null;
  collaboratorOverrides: Record<string, number>;
}

export const DEFAULT_BILLABLE_CONFIG: BillableHoursCalculationConfig = {
  baseFactorStrategy: BillableBaseFactorStrategy.RATE_RATIO,
  customBaseFactor: null,
  markupMultiplier: 1.6,
  internalBugMarkupMultiplier: null,
  additionalFixedHours: 0,
  minimumBillableHours: null,
  collaboratorOverrides: {},
};

/** Otra cuenta a la que se le factura al cliente. En el Facturador se vincula como `{cliente}/{id}`. */
export interface CuentaFacturacion {
  id: string;
  razonSocial: string;
  /** Solo dígitos. */
  cuit: string | null;
  /** Código del Facturador (RESPONSABLE_INSCRIPTO, MONOTRIBUTO…) o texto libre. */
  ivaCondition: string | null;
  domicilio: string | null;
  email: string | null;
}

// tracker.clients <- Firestore /clients
@Entity({ name: 'clients', schema: 'tracker' })
export class ClientEntity {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ name: 'user_id', type: 'text', nullable: true })
  userId: string | null;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', nullable: true })
  email: string | null;

  @Column({ type: 'text', nullable: true })
  phone: string | null;

  @Column({ type: 'text', nullable: true })
  address: string | null;

  @Column({ type: 'text', nullable: true })
  city: string | null;

  @Column({ type: 'text', nullable: true })
  province: string | null;

  @Column({ name: 'postal_code', type: 'text', nullable: true })
  postalCode: string | null;

  @Column({ type: 'text', nullable: true })
  floor: string | null;

  @Column({ name: 'razon_social', type: 'text', nullable: true })
  razonSocial: string | null;

  @Column({ type: 'text', nullable: true })
  cuit: string | null;

  @Column({ name: 'iva_condition', type: 'text', nullable: true })
  ivaCondition: string | null;

  // Legacy: texto plano igual que hoy en Firestore. Ver nota en database/README.md.
  // select: false para que ninguna lectura la traiga y no pueda salir por la API.
  @Column({ type: 'text', nullable: true, select: false })
  password: string | null;

  @Column({
    name: 'billing_currency',
    type: 'enum',
    enum: BillingCurrency,
    enumName: 'billing_currency',
    default: BillingCurrency.USD,
  })
  billingCurrency: BillingCurrency;

  @Column({ name: 'profile_image_url', type: 'text', nullable: true })
  profileImageUrl: string | null;

  // Qué se le emite al facturar desde el tracker: 'factura' (ARCA) o 'recibo' (sin validez
  // fiscal, sin alta en el Facturador). Null = factura.
  @Column({ name: 'billing_document', type: 'text', nullable: true })
  billingDocument: 'factura' | 'recibo' | null;

  // Conceptos que se agregan solos a cada factura o recibo (en la moneda del documento del cliente).
  @Column({ name: 'billing_concepts', type: 'jsonb', nullable: true })
  billingConcepts: Array<{
    descripcion: string;
    cantidad: string;
    unidad: string;
    precioUnitario: string;
  }> | null;

  // Otras cuentas a las que se le puede facturar (otro nombre o CUIT), además de los datos de
  // arriba, que son la cuenta principal. Todas en la misma cuenta corriente.
  @Column({ name: 'billing_accounts', type: 'jsonb', nullable: true })
  billingAccounts: CuentaFacturacion[] | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
