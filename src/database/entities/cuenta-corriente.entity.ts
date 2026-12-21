import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type CcSide = 'cliente' | 'colaborador';
export type CcTipo = 'cargo' | 'pago' | 'credito';
export type CcOrigen = 'mes' | 'ajuste' | 'saldo_inicial' | 'manual' | 'cuota';
export type CcMoneda = 'USD' | 'ARS';

/** Línea del detalle de un cargo: de ahí salen los conceptos del comprobante. */
export interface CcLineaDetalle {
  descripcion: string;
  /** "68 h", "1 mes". */
  cantidad: string;
  /** En la moneda de origen del cargo. */
  importe: number;
  /** Referencia del ítem del mes en el Facturador (para saber si ya se facturó por otro lado). */
  referencia?: string;
  /** Proyecto del que sale la línea: de acá se suma lo cobrado por proyecto. */
  proyectoId?: string;
}

export interface CcDetalle {
  lineas: CcLineaDetalle[];
}

/** Otra cuenta del cliente a cuyo nombre se emitió un comprobante (ver ClientEntity.billingAccounts). */
export interface CcDestinatario {
  cuentaId: string;
  razonSocial: string;
  cuit: string | null;
  domicilio: string | null;
}

/** Línea de un recibo tal como sale impresa. `cantidad` es texto ("40 h"); vacía, no se imprime. */
export interface CcLineaRecibo {
  descripcion: string;
  cantidad: string;
  importe: number;
}

/**
 * Recibo editado antes de emitirlo: lo que se imprime y se manda en vez de lo que sale del cargo.
 * Las líneas suman lo pagado; el nombre y el medio de pago son solo de los recibos de colaboradores.
 */
export interface CcReciboEditado {
  lineas: CcLineaRecibo[];
  nombre?: string;
  medioPago?: string;
}

/**
 * Factura que cubre un cargo sin pasar por una imputación: hecha por fuera, emitida antes de cobrar
 * o un comprobante adjunto (emitido afuera, con su archivo; no está en el Facturador).
 */
export interface CcComprobantePrevio {
  /** Del Facturador; en un adjunto, `adjunto-{uuid}`. */
  comprobanteId: string;
  /** Archivo del comprobante adjunto (sin URL pública: se baja por el backend). */
  adjuntoPath?: string;
  adjuntoNombre?: string | null;
  tipo: string | null;
  /** "00001-00000012". */
  numero: string | null;
  total: number | null;
  moneda: string | null;
  /** HOMOLOGACION: de prueba, sin validez fiscal. */
  ambiente: string | null;
  /** Fecha de emisión (yyyy-MM-dd); en un adjunto, el día que se cargó. Las guardadas antes no la tienen. */
  fecha?: string | null;
}

/** Factura del cargo anulada con una nota de crédito: ya no lo cubre, pero queda a la vista. */
export interface CcComprobanteAnulado extends CcComprobantePrevio {
  /** Fecha de emisión (yyyy-MM-dd). */
  fecha: string | null;
  notaCredito: {
    comprobanteId: string;
    tipo: string | null;
    /** "00001-00000012". */
    numero: string | null;
    fecha: string | null;
    total: number | null;
  } | null;
}

// tracker.cc_config: mes desde el que arranca la cuenta corriente (fila única, id = 1).
@Entity({ name: 'cc_config', schema: 'tracker' })
export class CcConfigEntity {
  @PrimaryColumn({ type: 'int' })
  id: number;

  @Column({ name: 'start_month', type: 'text' })
  startMonth: string;

  /** Porcentaje del flujo neto del mes que se sugiere retirar para el sueldo del dueño (null: sin sugerencia). */
  @Column({ name: 'owner_withdrawal_pct', type: 'numeric', precision: 5, scale: 2, nullable: true })
  ownerWithdrawalPct: string | null;

  /** Lo que la empresa tiene ahorrado al empezar el saldo del Flujo de caja, en ARS (null: cero). */
  @Column({ name: 'opening_balance', type: 'numeric', precision: 14, scale: 2, nullable: true })
  openingBalance: string | null;

  @Column({ name: 'updated_by', type: 'text', nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// tracker.cc_installment_plans: un cargo en cuotas. Cada cuota es un movimiento que aparece solo
// cuando llega su fecha. Cancelar el plan frena las que faltan.
@Entity({ name: 'cc_installment_plans', schema: 'tracker' })
export class CcInstallmentPlanEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  side: CcSide;

  @Column({ name: 'client_id', type: 'text', nullable: true })
  clientId: string | null;

  @Column({ name: 'collaborator_id', type: 'text', nullable: true })
  collaboratorId: string | null;

  /** Proyecto al que corresponde el plan; cada cuota lo hereda. */
  @Column({ name: 'project_id', type: 'text', nullable: true })
  projectId: string | null;

  @Column({ type: 'text' })
  concept: string;

  /** Importe de cada cuota. */
  @Column({ type: 'numeric', precision: 14, scale: 2 })
  amount: string;

  @Column({ type: 'text' })
  currency: CcMoneda;

  @Column({ name: 'total_cuotas', type: 'int' })
  totalCuotas: number;

  /** Fecha de la primera cuota: las siguientes caen el mismo día de cada mes. */
  @Column({ name: 'first_date', type: 'date' })
  firstDate: string;

  @Column({ name: 'canceled_at', type: 'timestamptz', nullable: true })
  canceledAt: Date | null;

  @Column({ name: 'idempotency_key', type: 'text', nullable: true })
  idempotencyKey: string | null;

  @Column({ name: 'created_by', type: 'text', nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

// tracker.cc_movements: cargos (Debe), pagos y créditos (Haber) de una cuenta. Los cargos del
// mes se generan solos desde las horas y los abonos; el resto se carga a mano.
@Entity({ name: 'cc_movements', schema: 'tracker' })
export class CcMovementEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  side: CcSide;

  @Column({ name: 'client_id', type: 'text', nullable: true })
  clientId: string | null;

  @Column({ name: 'collaborator_id', type: 'text', nullable: true })
  collaboratorId: string | null;

  @Column({ type: 'text' })
  tipo: CcTipo;

  @Column({ type: 'text' })
  origen: CcOrigen;

  /** Mes del cargo (yyyy-MM); null en lo cargado a mano. */
  @Column({ type: 'text', nullable: true })
  month: string | null;

  /** Cuota de un plan: cuál es y de qué plan. */
  @Column({ name: 'plan_id', type: 'uuid', nullable: true })
  planId: string | null;

  @Column({ name: 'cuota_numero', type: 'int', nullable: true })
  cuotaNumero: number | null;

  /** Proyecto de un cargo suelto o cuota. En los cargos del mes va en cada línea del detalle. */
  @Column({ name: 'project_id', type: 'text', nullable: true })
  projectId: string | null;

  /** Ajuste: el cargo del mes que corrige. */
  @Column({ name: 'parent_id', type: 'uuid', nullable: true })
  parentId: string | null;

  @Column({ type: 'text' })
  concept: string;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  amount: string;

  /** Moneda de la deuda: por defecto la del proyecto; se cambia con el selector del cargo. */
  @Column({ type: 'text' })
  currency: CcMoneda;

  /** Moneda e importe calculados de las horas, antes de la elección de moneda. */
  @Column({ name: 'source_currency', type: 'text', nullable: true })
  sourceCurrency: CcMoneda | null;

  @Column({
    name: 'source_amount',
    type: 'numeric',
    precision: 14,
    scale: 2,
    nullable: true,
  })
  sourceAmount: string | null;

  @Column({ type: 'date' })
  date: string;

  @Column({ name: 'due_date', type: 'date', nullable: true })
  dueDate: string | null;

  @Column({ name: 'payment_method', type: 'text', nullable: true })
  paymentMethod: string | null;

  @Column({ type: 'text', nullable: true })
  reference: string | null;

  @Column({ type: 'jsonb', nullable: true })
  detail: CcDetalle | null;

  /** Facturas hechas por fuera que cubren este cargo: no emite otra. */
  @Column({ name: 'comprobantes_previos', type: 'jsonb', nullable: true })
  comprobantesPrevios: CcComprobantePrevio[] | null;

  /** Facturas que cubrían este cargo y se anularon: se muestran con su nota de crédito. */
  @Column({ name: 'comprobantes_anulados', type: 'jsonb', nullable: true })
  comprobantesAnulados: CcComprobanteAnulado[] | null;

  /** Cuándo se buscaron esas facturas en el Facturador (se hace una sola vez). */
  @Column({
    name: 'comprobante_revisado_at',
    type: 'timestamptz',
    nullable: true,
  })
  comprobanteRevisadoAt: Date | null;

  /**
   * Cobro de cliente que se facturó por fuera sin cargar el comprobante. Lo usaba lo facturado del
   * mes del Panel, que ya no existe: hoy no lo lee nada.
   */
  @Column({ name: 'facturado_afuera', type: 'boolean', default: false })
  facturadoAfuera: boolean;

  @Column({ name: 'idempotency_key', type: 'text', nullable: true })
  idempotencyKey: string | null;

  @Column({ name: 'created_by', type: 'text', nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// tracker.cc_due_reminders: un registro por aviso de vencimiento ya mandado (cargo, fecha de
// vencimiento). Evita repetir el email si el cron corre dos veces el mismo día.
@Entity({ name: 'cc_due_reminders', schema: 'tracker' })
export class CcDueReminderEntity {
  @PrimaryColumn({ name: 'movement_id', type: 'uuid' })
  movementId: string;

  @PrimaryColumn({ name: 'due_date', type: 'date' })
  dueDate: string;

  @CreateDateColumn({ name: 'notified_at', type: 'timestamptz' })
  notifiedAt: Date;
}

// tracker.cc_pending_digest_sends: un registro por resumen semanal de pendientes ya mandado (el día
// del envío). Evita repetir el email si el cron corre dos veces, por ejemplo durante un deploy.
@Entity({ name: 'cc_pending_digest_sends', schema: 'tracker' })
export class CcPendingDigestSendEntity {
  @PrimaryColumn({ name: 'send_date', type: 'date' })
  sendDate: string;

  @CreateDateColumn({ name: 'sent_at', type: 'timestamptz' })
  sentAt: Date;
}

// tracker.cc_owner_withdrawals: lo que el dueño saca cada mes para su sueldo, en ARS. Lo usa el
// Flujo de caja del Panel: lo que sobra después del retiro queda para la empresa y pasa al mes
// siguiente.
@Entity({ name: 'cc_owner_withdrawals', schema: 'tracker' })
export class CcOwnerWithdrawalEntity {
  /** yyyy-MM. */
  @PrimaryColumn({ type: 'text' })
  month: string;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  amount: string;

  @Column({ name: 'updated_by', type: 'text', nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// tracker.cc_cashflow_alerts: un registro por revisión del flujo de los próximos meses en la que se
// avisó que daba negativo (el día de la revisión). Evita repetir el email si el cron corre dos veces.
@Entity({ name: 'cc_cashflow_alerts', schema: 'tracker' })
export class CcCashflowAlertEntity {
  /** yyyy-MM-dd de la revisión. */
  @PrimaryColumn({ name: 'send_date', type: 'date' })
  sendDate: string;

  @CreateDateColumn({ name: 'sent_at', type: 'timestamptz' })
  sentAt: Date;
}

// tracker.cc_withdrawal_reminders: un registro por aviso mensual del retiro del dueño ya mandado (el
// mes del retiro). Evita repetir el email si el cron corre dos veces.
@Entity({ name: 'cc_withdrawal_reminders', schema: 'tracker' })
export class CcWithdrawalReminderEntity {
  /** yyyy-MM del retiro que se pide cargar. */
  @PrimaryColumn({ type: 'text' })
  month: string;

  @CreateDateColumn({ name: 'sent_at', type: 'timestamptz' })
  sentAt: Date;
}

// tracker.cc_imputations: qué parte de un pago cancela qué cargo, con el comprobante que se
// emitió al imputar. Deshacer no borra la fila: queda `reversed_at` como rastro fiscal.
@Entity({ name: 'cc_imputations', schema: 'tracker' })
export class CcImputationEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'pago_id', type: 'uuid' })
  pagoId: string;

  @Column({ name: 'cargo_id', type: 'uuid' })
  cargoId: string;

  /** En la moneda del cargo. */
  @Column({ type: 'numeric', precision: 14, scale: 2 })
  amount: string;

  /** En la moneda del pago. */
  @Column({ name: 'payment_amount', type: 'numeric', precision: 14, scale: 2 })
  paymentAmount: string;

  /** Pesos por dólar con que se convirtió, si pago y cargo o factura están en distinta moneda. */
  @Column({
    name: 'exchange_rate',
    type: 'numeric',
    precision: 12,
    scale: 4,
    nullable: true,
  })
  exchangeRate: string | null;

  /** Adicional de un recibo (hora extra, bono): la imputación en cuyo recibo sale impreso. */
  @Column({ name: 'recibo_de', type: 'uuid', nullable: true })
  reciboDe: string | null;

  /** null: sin comprobante propio (ya estaba facturado). adjunto: emitido afuera, no lo emite el tracker. */
  @Column({ type: 'text', nullable: true })
  documento: 'factura' | 'recibo' | 'adjunto' | null;

  /** Dónde está el archivo del comprobante adjunto. No es público: se baja por el backend. */
  @Column({ name: 'adjunto_path', type: 'text', nullable: true })
  adjuntoPath: string | null;

  @Column({ name: 'adjunto_nombre', type: 'text', nullable: true })
  adjuntoNombre: string | null;

  /**
   * A nombre de qué otra cuenta del cliente se emitió el comprobante (se guardan sus datos para
   * rehacer el recibo igual). null: la cuenta principal del cliente.
   */
  @Column({ type: 'jsonb', nullable: true })
  destinatario: CcDestinatario | null;

  /** Recibo editado en la vista previa (null: sale como lo arma el cargo). Solo en el que se imprime. */
  @Column({ name: 'recibo_editado', type: 'jsonb', nullable: true })
  reciboEditado: CcReciboEditado | null;

  @Column({ name: 'comprobante_id', type: 'text', nullable: true })
  comprobanteId: string | null;

  @Column({ name: 'comprobante_tipo', type: 'text', nullable: true })
  comprobanteTipo: string | null;

  @Column({ name: 'comprobante_numero', type: 'text', nullable: true })
  comprobanteNumero: string | null;

  /** Estado del Facturador, o PENDIENTE / ERROR mientras no se pudo emitir. */
  @Column({ name: 'comprobante_estado', type: 'text', nullable: true })
  comprobanteEstado: string | null;

  @Column({ name: 'comprobante_error', type: 'text', nullable: true })
  comprobanteError: string | null;

  @Column({ name: 'fecha_emision', type: 'date', nullable: true })
  fechaEmision: string | null;

  /** Se suma tras un error definitivo: la clave de emisión siguiente tiene que ser otra. */
  @Column({ type: 'int', default: 1 })
  intento: number;

  @Column({ name: 'idempotency_key', type: 'text', nullable: true })
  idempotencyKey: string | null;

  @Column({ name: 'reversed_at', type: 'timestamptz', nullable: true })
  reversedAt: Date | null;

  @Column({ name: 'reversal_reason', type: 'text', nullable: true })
  reversalReason: string | null;

  @Column({ name: 'created_by', type: 'text', nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
