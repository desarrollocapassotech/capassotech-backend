import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import type { App } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { Between, In, IsNull, Repository } from 'typeorm';
import { FIREBASE_ADMIN } from '../auth/firebase-admin.provider';
import { CollaboratorReceiptSenderService } from '../collaborators/collaborator-receipt-sender.service';
import { CollaboratorReceiptService } from '../collaborators/collaborator-receipt.service';
import type { GenerateCollaboratorReceiptDto } from '../collaborators/collaborator-receipt.dto';
import {
  BillingCurrency,
  UserRole,
  CcConfigEntity,
  CcOwnerWithdrawalEntity,
  CcImputationEntity,
  CcInstallmentPlanEntity,
  CcMovementEntity,
  ClientEntity,
  CollaboratorEntity,
  CollaboratorProjectRateEntity,
  CollaboratorReceiptAcknowledgementEntity,
  ExpenseClientEntity,
  ExpenseEntity,
  ExpenseProjectEntity,
  ProjectEntity,
  TimeEntryEntity,
  type CcComprobanteAnulado,
  type CcComprobantePrevio,
  type CcDestinatario,
  type CcDetalle,
  type CcLineaDetalle,
  type CcLineaRecibo,
  type CcMoneda,
  type CcReciboEditado,
  type CcSide,
} from '../database/entities';
import { ExchangeRateService } from '../exchange-rate/exchange-rate.service';
import { FacturadorClient } from '../integrations/facturador.client';
import {
  FacturacionService,
  type ComprobantePublico,
} from '../facturacion/facturacion.service';
import { datosCliente, MES, nombreMes, rangoMes } from '../facturacion/resumen';
import {
  adicionalesValidos,
  calcularImputacion,
  calcularSaldos,
  comprobanteAnuladoDe,
  comprobantePrevioDe,
  conceptoDeCuota,
  convertir,
  cuotasAGenerar,
  EPS,
  facturasDeItems,
  facturaSinAnular,
  facturaVigente,
  lineasDelComprobante,
  lineasDelRecibo,
  mesesCerrados,
  notaQueAnula,
  netoDeTotal,
  numeroDeComprobante,
  proximoVencimientoSinImputar,
  redondear,
  reciboEditadoQueSeImprime,
  reciboEditadoValido,
  sumaDeLineas,
  type ComprobanteFacturador,
  resolverAjuste,
  type AdicionalRecibo,
} from './calculos';
import {
  detectarComprobante,
  normalizarNumeroComprobante,
  textoDePdf,
  tipoComprobanteValido,
  tipoDeArchivo,
} from './leer-comprobante';
import { cuentaParaPortal } from './portal';
import { gastoDelMes, partesDelGasto } from '../expenses/gastos';
import { reciboConfirmado, reciboEnviado } from './unificar-recibos';
import { flujoDeCaja } from './flujo-de-caja';
import { proyeccionDeCaja, sumarMeses } from './proyeccion-de-caja';
import { resumenDelMes, retiroSugerido } from './retiros';
import {
  cargoParaRevisar,
  cargosParaRefrescar,
  facturasHechasPorFuera,
  idsConocidos,
  imputacionesParaRefrescar,
  toca,
} from './sincronizacion-facturador';
import {
  canceladoAntes,
  COBROS_AL_FACTURADOR_DESDE,
  cobroParaFacturador,
  cobrosAConciliar,
  facturasDelCobro,
  referenciaCobro,
  tipoDeCambio,
} from './cobros-facturador';

// Cuenta corriente de clientes y colaboradores. A diferencia de Vialto (donde el cargo nace de
// la factura), acá el cargo nace de las horas y los abonos del mes, y la factura o el recibo
// se emiten al imputar un pago, por lo cobrado.

const DIAS_VENCIMIENTO = 10;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function hoyArgentina() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(new Date());
}

function sumarDias(ymd: string, dias: number) {
  const [a, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

const monedaValida = (v: unknown): v is CcMoneda => v === 'USD' || v === 'ARS';

const CARPETA_ADJUNTOS = 'cuenta-corriente/comprobantes';
const PATH_ADJUNTO =
  /^cuenta-corriente\/comprobantes\/[0-9a-f-]{36}\.(pdf|png|jpg)$/;
const TIPO_POR_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
};

interface AdjuntoValidado {
  path: string;
  nombre: string | null;
  numero: string;
  tipo: string | null;
}

/** Comprobante adjunto de un cobro. El número es obligatorio; el archivo, solo uno ya subido. */
function adjuntoValido(valor: unknown): AdjuntoValidado | null {
  if (valor === undefined || valor === null) return null;
  const a = valor as Record<string, unknown>;
  if (typeof a.path !== 'string' || !PATH_ADJUNTO.test(a.path)) {
    throw new BadRequestException('Adjuntá el archivo del comprobante.');
  }
  const numero = normalizarNumeroComprobante(a.numero);
  if (!numero) {
    throw new BadRequestException(
      'El número de comprobante es obligatorio, con el formato 00001-00000012.',
    );
  }
  return {
    path: a.path,
    nombre: typeof a.nombre === 'string' ? a.nombre.slice(0, 200) : null,
    numero,
    tipo: tipoComprobanteValido(a.tipo) ? a.tipo : null,
  };
}

function importeValido(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    throw new BadRequestException('Ingresá un importe mayor a cero.');
  }
  return redondear(n);
}

function fechaValida(v: unknown, campo = 'La fecha'): string {
  if (typeof v !== 'string' || !FECHA.test(v)) {
    throw new BadRequestException(`${campo} no es válida.`);
  }
  return v;
}

function tcOpcional(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    throw new BadRequestException('El tipo de cambio no es válido.');
  }
  return n;
}

interface CargoCalculado {
  moneda: CcMoneda;
  importe: number;
  detalle: CcDetalle;
}

/**
 * Postgres no conserva el orden de las claves de un jsonb: comparar el texto daría siempre
 * distinto, y cada carga del listado reescribiría todos los cargos.
 */
function mismoDetalle(a: CcDetalle | null, b: CcDetalle) {
  const normal = (d: CcDetalle | null) =>
    JSON.stringify(
      (d?.lineas ?? []).map((l) => [
        l.descripcion,
        l.cantidad,
        l.importe,
        l.referencia ?? null,
      ]),
    );
  return normal(a) === normal(b);
}

export interface DatosMovimiento {
  side?: unknown;
  cuentaId?: unknown;
  tipo?: unknown;
  importe?: unknown;
  moneda?: unknown;
  fecha?: unknown;
  concepto?: unknown;
  fechaVencimiento?: unknown;
  formaPago?: unknown;
  referencia?: unknown;
  imputarACargoIds?: unknown;
  tipoCambio?: unknown;
  emitir?: unknown;
  fechaEmision?: unknown;
  /** Cargo en cuotas: `importe` es el de cada una y `fecha`, la de la primera. */
  cuotas?: unknown;
  /** Cargo suelto de un cliente: el proyecto al que corresponde (opcional). */
  proyectoId?: unknown;
  /** Pago a un colaborador: horas extra o bonos que se agregan al recibo. `importe` los incluye. */
  adicionales?: unknown;
  /** Cobro de un cliente: comprobante emitido afuera, en vez de emitir uno desde acá. */
  adjunto?: unknown;
  /** Cobro de un cliente: a qué otra cuenta suya se emite el comprobante (sin valor, la principal). */
  cuentaFacturacionId?: unknown;
  /**
   * Recibos editados en la vista previa, uno por cargo (`cargoId`; null: el de un pago solo por
   * adicionales). Cada uno tiene que sumar lo que se le imputa (ver `borradorDeRecibos`).
   */
  recibos?: unknown;
}

/** Un recibo que va a salir al imputar, como se imprime si no se lo edita. */
export interface ReciboBorrador {
  /** El cargo cuyo recibo es; null: el de un pago a un colaborador solo por adicionales. */
  cargoId: string | null;
  concepto: string;
  side: CcSide;
  moneda: CcMoneda;
  /** Fecha de emisión (yyyy-MM-dd). */
  fecha: string;
  /** Mes que se liquida, como sale en el recibo ("Noviembre 2026"). */
  periodo: string;
  nombre: string;
  /** Solo en los de colaboradores (en los de clientes no se imprime). */
  medioPago: string | null;
  lineas: CcLineaRecibo[];
  /** Lo que se paga: las líneas tienen que sumar esto. */
  total: number;
}

export interface DatosImputacion {
  pagoId?: unknown;
  cargoId?: unknown;
  importe?: unknown;
  tipoCambio?: unknown;
  /** false: no se emite comprobante (por ejemplo, el mes ya estaba facturado). */
  emitir?: unknown;
  fechaEmision?: unknown;
  /** Comprobante emitido afuera: se guarda con la imputación y no se emite nada. */
  adjunto?: unknown;
  /** A qué otra cuenta del cliente se emite el comprobante (sin valor, la principal). */
  cuentaFacturacionId?: unknown;
  /** Recibo editado en la vista previa (líneas, nombre, medio de pago): tiene que sumar lo imputado. */
  recibo?: unknown;
}

@Injectable()
export class CuentaCorrienteService {
  private readonly logger = new Logger(CuentaCorrienteService.name);
  /** Día (Argentina, yyyy-MM-dd) de la última generación de cargos y cuotas de los dos lados. */
  private generadoEl: string | null = null;
  /** La generación en curso: quien llega mientras corre espera esa misma, no arranca otra. */
  private generando: Promise<void> | null = null;
  /** Sincronizaciones con el Facturador en curso, por cuenta: corren después de responder. */
  private readonly sincronizandoCuenta = new Map<string, Promise<void>>();
  /** Último arranque de esa sincronización por cuenta: no se repite antes de un minuto. */
  private readonly sincronizacionIntentadaEn = new Map<string, number>();
  /** Última generación de cargos y cuotas de una cuenta: si se vuelve a abrir enseguida, no se repite. */
  private readonly cuentaGeneradaEn = new Map<string, number>();

  constructor(
    @InjectRepository(CcConfigEntity)
    private readonly config: Repository<CcConfigEntity>,
    @InjectRepository(CcOwnerWithdrawalEntity)
    private readonly retiros: Repository<CcOwnerWithdrawalEntity>,
    @InjectRepository(CcMovementEntity)
    private readonly movimientos: Repository<CcMovementEntity>,
    @InjectRepository(CcImputationEntity)
    private readonly imputaciones: Repository<CcImputationEntity>,
    @InjectRepository(CcInstallmentPlanEntity)
    private readonly planes: Repository<CcInstallmentPlanEntity>,
    @InjectRepository(ClientEntity)
    private readonly clientes: Repository<ClientEntity>,
    @InjectRepository(CollaboratorEntity)
    private readonly colaboradores: Repository<CollaboratorEntity>,
    @InjectRepository(CollaboratorProjectRateEntity)
    private readonly tarifas: Repository<CollaboratorProjectRateEntity>,
    @InjectRepository(CollaboratorReceiptAcknowledgementEntity)
    private readonly recibosEnviados: Repository<CollaboratorReceiptAcknowledgementEntity>,
    @InjectRepository(TimeEntryEntity)
    private readonly horas: Repository<TimeEntryEntity>,
    @InjectRepository(ExpenseEntity)
    private readonly gastos: Repository<ExpenseEntity>,
    @InjectRepository(ExpenseClientEntity)
    private readonly gastosClientes: Repository<ExpenseClientEntity>,
    @InjectRepository(ExpenseProjectEntity)
    private readonly gastosProyectos: Repository<ExpenseProjectEntity>,
    private readonly facturacion: FacturacionService,
    private readonly facturador: FacturadorClient,
    private readonly tipoDeCambio: ExchangeRateService,
    private readonly recibosColaborador: CollaboratorReceiptService,
    private readonly envioRecibos: CollaboratorReceiptSenderService,
    @Inject(FIREBASE_ADMIN) private readonly firebaseApp: App,
  ) {}

  // ── Mes de arranque ──────────────────────────────────────────────────────

  async obtenerConfig() {
    const c = await this.config.findOneBy({ id: 1 });
    return {
      mesInicio: c?.startMonth ?? null,
      retiroPorcentaje: c?.ownerWithdrawalPct == null ? null : Number(c.ownerWithdrawalPct),
      saldoInicialEmpresa: c?.openingBalance == null ? null : Number(c.openingBalance),
    };
  }

  /**
   * Cambiar el mes de arranque a uno posterior borra los cargos generados de antes (si ninguno
   * tiene imputaciones); a uno anterior, los genera la próxima vez que se abra cada cuenta.
   */
  async guardarConfig(mesInicio: unknown, email?: string) {
    if (typeof mesInicio !== 'string' || !MES.test(mesInicio)) {
      throw new BadRequestException('El mes debe tener formato yyyy-MM.');
    }
    if (mesInicio > hoyArgentina().slice(0, 7)) {
      throw new BadRequestException(
        'La cuenta corriente no puede arrancar en un mes futuro.',
      );
    }
    const anteriores = await this.movimientos
      .createQueryBuilder('m')
      .where(`m.origen = 'mes' AND m.month < :mes`, { mes: mesInicio })
      .getMany();
    if (anteriores.length) {
      const conImputacion = await this.imputaciones.existsBy({
        cargoId: In(anteriores.map((m) => m.id)),
      });
      if (conImputacion) {
        throw new ConflictException(
          'Hay cargos anteriores a ese mes con imputaciones: deshacelas primero.',
        );
      }
      await this.movimientos.delete({ id: In(anteriores.map((m) => m.id)) });
    }
    await this.config.save({
      id: 1,
      startMonth: mesInicio,
      updatedBy: email ?? null,
    });
    // Con otro mes de arranque, el Panel vuelve a generar en cuanto se abra.
    this.generadoEl = null;
    return { mesInicio };
  }

  // ── Cuenta: movimientos y saldos ─────────────────────────────────────────

  private validarCuenta(
    side: unknown,
    id: unknown,
  ): { side: CcSide; id: string } {
    if (side !== 'cliente' && side !== 'colaborador') {
      throw new BadRequestException('side debe ser cliente o colaborador.');
    }
    if (typeof id !== 'string' || !id) {
      throw new BadRequestException('Elegí la cuenta.');
    }
    return { side, id };
  }

  private async asegurarExiste(side: CcSide, id: string) {
    const existe =
      side === 'cliente'
        ? await this.clientes.existsBy({ id })
        : await this.colaboradores.existsBy({ id });
    if (!existe) throw new NotFoundException('Cuenta no encontrada.');
  }

  /** Proyecto de un cargo suelto o plan de cuotas de un cliente; null si no se eligió. */
  private async proyectoDe(dto: DatosMovimiento, side: CcSide) {
    const v = dto.proyectoId;
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') {
      throw new BadRequestException('proyectoId no es válido.');
    }
    if (side !== 'cliente' || dto.tipo !== 'cargo') {
      throw new BadRequestException(
        'El proyecto solo se indica en los cargos a clientes.',
      );
    }
    const existe = await this.movimientos.manager
      .getRepository(ProjectEntity)
      .existsBy({ id: v });
    if (!existe) throw new NotFoundException('Proyecto no encontrado.');
    return v;
  }

  private dondeCuenta(side: CcSide, id: string) {
    return side === 'cliente' ? { clientId: id } : { collaboratorId: id };
  }

  /** Todas las cuentas de un lado con su saldo por moneda, para el listado de la pantalla. */
  async listarCuentas(sideRaw: unknown) {
    if (sideRaw !== 'cliente' && sideRaw !== 'colaborador') {
      throw new BadRequestException('side debe ser cliente o colaborador.');
    }
    const side: CcSide = sideRaw;
    const { mesInicio } = await this.obtenerConfig();
    const advertencias = mesInicio
      ? await this.generarCargosDelLado(side, mesInicio)
      : [];
    await this.generarCuotas({ side });

    const movimientos = await this.movimientos.findBy({ side });
    const ids = movimientos.map((m) => m.id);
    const imputaciones = ids.length
      ? await this.imputaciones.findBy({
          pagoId: In(ids),
          reversedAt: IsNull(),
        })
      : [];
    const porId = new Map(movimientos.map((m) => [m.id, m]));
    const cuentaDe = (m: CcMovementEntity) =>
      (m.clientId ?? m.collaboratorId) as string;
    const saldosDe = (cuentaId: string) => {
      const propios = movimientos.filter((m) => cuentaDe(m) === cuentaId);
      const pagos = new Set(propios.map((m) => m.id));
      const { finales } = calcularSaldos(
        propios.map((m) => ({
          id: m.id,
          tipo: m.tipo,
          importe: Number(m.amount),
          moneda: m.currency,
          fecha: m.date,
          creado: m.createdAt.getTime(),
        })),
        imputaciones
          .filter((i) => pagos.has(i.pagoId))
          .map((i) => ({
            pagoId: i.pagoId,
            importeCargo: Number(i.amount),
            importePago: Number(i.paymentAmount),
            monedaCargo: porId.get(i.cargoId)!.currency,
            monedaPago: porId.get(i.pagoId)!.currency,
          })),
      );
      return Object.entries(finales)
        .filter(([, saldo]) => Math.abs(saldo) > EPS)
        .map(([moneda, saldo]) => ({ moneda, saldo }));
    };
    const vencimientoDe = (cuentaId: string) =>
      proximoVencimientoSinImputar(
        movimientos
          .filter((m) => cuentaDe(m) === cuentaId)
          .map((m) => ({
            id: m.id,
            tipo: m.tipo,
            parentId: m.parentId,
            importe: Number(m.amount),
            vencimiento: m.dueDate,
          })),
        imputaciones
          .filter((i) => cuentaDe(porId.get(i.cargoId)!) === cuentaId)
          .map((i) => ({
            cargoId: i.cargoId,
            importeCargo: Number(i.amount),
          })),
      );

    const conMovimientos = new Set(movimientos.map(cuentaDe));
    const cuentas: Array<{
      id: string;
      nombre: string;
      razonSocial: string | null;
      cuit: string | null;
    }> =
      side === 'cliente'
        ? (await this.clientes.find()).map((c) => {
            const d = datosCliente(c);
            return {
              id: c.id,
              nombre: c.name,
              razonSocial: d.razonSocial,
              cuit: d.cuit,
            };
          })
        : (await this.colaboradores.find())
            // Los clientes con usuario también están en esta tabla, con rol client: no son
            // colaboradores. Uno que ya no está solo aparece si tiene algo en su cuenta.
            .filter(
              (c) =>
                !c.roles?.includes(UserRole.CLIENT) &&
                (c.active || conMovimientos.has(c.id)),
            )
            .map((c) => ({
              id: c.id,
              nombre: c.name,
              razonSocial: null,
              cuit: null,
            }));

    const tcHoy = await this.tipoDeCambio.getUsdRate(
      hoyArgentina().slice(0, 7),
    );
    return {
      mesInicio,
      advertencias,
      tcHoy: { valor: tcHoy.rate, fijado: tcHoy.locked },
      cuentas: cuentas.map((c) => ({
        ...c,
        saldos: saldosDe(c.id),
        proximoVencimiento: vencimientoDe(c.id),
      })),
    };
  }

  /** La cuenta del cliente logueado, para el portal. El cliente sale del usuario, nunca del pedido. */
  async miCuenta(uid: string) {
    const cliente = await this.clientes.findOneBy({ userId: uid });
    if (!cliente) {
      throw new NotFoundException('Tu usuario no está asociado a un cliente.');
    }
    return cuentaParaPortal(await this.cuenta('cliente', cliente.id));
  }

  /**
   * Movimientos de la cuenta, con imputaciones, pendientes y saldo por moneda. Con `administracion`
   * también busca las facturas hechas por fuera: el portal no espera al Facturador.
   */
  async cuenta(
    sideRaw: unknown,
    idRaw: unknown,
    administracion?: { email?: string },
  ) {
    const { side, id } = this.validarCuenta(sideRaw, idRaw);
    await this.asegurarExiste(side, id);
    const { mesInicio } = await this.obtenerConfig();
    const clave = `${side}:${id}`;
    // Recalcular todos los meses cerrados es lo que más tarda: si la cuenta se generó hace menos de
    // un minuto (por ejemplo, la pantalla que vuelve a pedirla al terminar de sincronizar), no se repite.
    let advertencias: string[] = [];
    if (toca(this.cuentaGeneradaEn.get(clave), Date.now(), 60_000)) {
      advertencias = mesInicio
        ? await this.generarCargos(side, id, mesInicio)
        : [];
      await this.generarCuotas({ side, ...this.dondeCuenta(side, id) });
      this.cuentaGeneradaEn.set(clave, Date.now());
    }

    const movimientos = await this.movimientos.find({
      where: this.dondeCuenta(side, id),
    });
    const ids = movimientos.map((m) => m.id);
    const imputaciones = ids.length
      ? await this.imputaciones.find({
          where: [{ pagoId: In(ids) }, { cargoId: In(ids) }],
          order: { createdAt: 'ASC' },
        })
      : [];
    // Lo que hay que traer del Facturador (facturas hechas por fuera, anulaciones, cobros) ya no
    // frena la pantalla: se responde con lo guardado y se sincroniza después. `sincronizando` le
    // avisa a la pantalla que vuelva a pedir la cuenta en unos segundos para ver lo nuevo.
    const sincronizando = administracion
      ? this.sincronizarConFacturador(
          side,
          id,
          movimientos,
          imputaciones,
          administracion.email,
        )
      : false;
    const vigentes = imputaciones.filter((i) => !i.reversedAt);
    const porId = new Map(movimientos.map((m) => [m.id, m]));

    const { porFila, finales } = calcularSaldos(
      movimientos.map((m) => ({
        id: m.id,
        tipo: m.tipo,
        importe: Number(m.amount),
        moneda: m.currency,
        fecha: m.date,
        creado: m.createdAt.getTime(),
      })),
      vigentes.map((i) => ({
        pagoId: i.pagoId,
        importeCargo: Number(i.amount),
        importePago: Number(i.paymentAmount),
        monedaCargo: porId.get(i.cargoId)!.currency,
        monedaPago: porId.get(i.pagoId)!.currency,
      })),
    );

    const meses = [
      ...new Set(movimientos.flatMap((m) => (m.month ? [m.month] : []))),
    ];
    const tcPorMes = new Map(
      await Promise.all(
        meses.map(
          async (mes) =>
            [mes, await this.tipoDeCambio.getUsdRate(mes)] as const,
        ),
      ),
    );
    const tcHoy = await this.tipoDeCambio.getUsdRate(
      hoyArgentina().slice(0, 7),
    );

    // Pagos cuyo recibo el colaborador ya confirmó desde el link del email.
    const acuses =
      side === 'colaborador'
        ? await this.recibosEnviados.findBy({ collaboratorId: id })
        : [];
    /** Mes, total (con sus adicionales) y moneda con que se cruza el recibo con sus acuses. */
    const datosDelRecibo = (i: CcImputationEntity) => {
      const pago = porId.get(i.pagoId)!;
      const mes =
        porId.get(i.cargoId)!.month ??
        (i.fechaEmision ?? pago.date).slice(0, 7);
      const total = vigentes
        .filter((x) => x.id === i.id || x.reciboDe === i.id)
        .reduce((t, x) => t + Number(x.paymentAmount), 0);
      return [mes, total, pago.currency] as const;
    };
    const recibos = vigentes.filter((i) => i.documento === 'recibo');
    const pagosConfirmados = new Set(
      recibos
        .filter((i) => reciboConfirmado(acuses, ...datosDelRecibo(i)))
        .map((i) => i.pagoId),
    );
    // Recibos que ya se mandaron por email: los demás se pueden mandar desde la fila.
    const recibosEnviados = new Set(
      recibos
        .filter((i) => reciboEnviado(acuses, ...datosDelRecibo(i)))
        .map((i) => i.id),
    );

    return {
      mesInicio,
      advertencias,
      sincronizando,
      tcHoy: { valor: tcHoy.rate, fijado: tcHoy.locked },
      saldos: Object.entries(finales).map(([moneda, saldo]) => ({
        moneda,
        saldo,
      })),
      movimientos: movimientos
        .map((m) => {
          const tc = m.month ? tcPorMes.get(m.month) : undefined;
          const base = this.presentarMovimiento(
            m,
            movimientos,
            imputaciones,
            porId,
          );
          return {
            ...base,
            imputaciones: base.imputaciones.map((i) => ({
              ...i,
              reciboEnviado: recibosEnviados.has(i.id),
            })),
            saldosAcumulados: porFila.get(m.id) ?? {},
            tcMes: tc ? { valor: tc.rate, fijado: tc.locked } : null,
            acuseConfirmado: pagosConfirmados.has(m.id),
          };
        })
        .sort(
          (a, b) =>
            b.fecha.localeCompare(a.fecha) ||
            b.creadoEn.getTime() - a.creadoEn.getTime(),
        ),
    };
  }

  /**
   * Trae del Facturador lo de la cuenta que toca revisar (facturas hechas por fuera, anulaciones y,
   * en clientes, los cobros), en segundo plano. Devuelve si hay una sincronización en curso. Solo
   * arranca si algo toca (cada cosa se mira como mucho una vez por hora) y no más de una vez por
   * minuto por cuenta, así un Facturador caído no deja a la pantalla preguntando sin parar.
   */
  private sincronizarConFacturador(
    side: CcSide,
    id: string,
    movimientos: CcMovementEntity[],
    imputaciones: CcImputationEntity[],
    email?: string,
  ): boolean {
    const clave = `${side}:${id}`;
    if (this.sincronizandoCuenta.has(clave)) return true;
    const ahora = Date.now();
    if (!toca(this.sincronizacionIntentadaEn.get(clave), ahora, 60_000)) {
      return false;
    }
    const cargos = movimientos.filter(
      (m) => m.side === 'cliente' && m.tipo === 'cargo',
    );
    const idsCargos = new Set(cargos.map((c) => c.id));
    const vigentesDeCargos = imputaciones.filter(
      (i) => !i.reversedAt && idsCargos.has(i.cargoId),
    );
    const hayQueMirar =
      movimientos.some((m) => cargoParaRevisar(m, ahora)) ||
      [
        ...imputacionesParaRefrescar(vigentesDeCargos).map((i) => i.id),
        ...cargosParaRefrescar(cargos).map((c) => c.id),
      ].some((k) => toca(this.refrescadoEn.get(k), ahora)) ||
      (side === 'cliente' && toca(this.cobrosRevisadosEn.get(id), ahora));
    if (!hayQueMirar) return false;
    this.sincronizacionIntentadaEn.set(clave, ahora);
    const tarea = (async () => {
      await this.revisarComprobantes(movimientos, email);
      await this.refrescarAnulaciones(movimientos, email);
      if (side === 'cliente') await this.cobrosAlFacturador(id, email);
    })()
      .catch((err: Error) =>
        this.logger.warn(
          `No se pudo sincronizar la cuenta ${clave} con el Facturador: ${err.message}`,
        ),
      )
      .finally(() => this.sincronizandoCuenta.delete(clave));
    this.sincronizandoCuenta.set(clave, tarea);
    return true;
  }

  private presentarMovimiento(
    m: CcMovementEntity,
    todos: CcMovementEntity[],
    imputaciones: CcImputationEntity[],
    porId: Map<string, CcMovementEntity>,
  ) {
    const importe = Number(m.amount);
    const propias = imputaciones.filter(
      (i) => i.cargoId === m.id || i.pagoId === m.id,
    );
    const vigentes = propias.filter((i) => !i.reversedAt);
    let pendiente = 0;
    if (m.tipo === 'cargo') {
      const creditos = todos
        .filter((x) => x.parentId === m.id && x.tipo === 'credito')
        .reduce((t, x) => t + Number(x.amount), 0);
      const imputado = vigentes.reduce((t, i) => t + Number(i.amount), 0);
      pendiente = Math.max(0, redondear(importe - creditos - imputado));
    } else if (m.tipo === 'pago') {
      const usado = vigentes.reduce((t, i) => t + Number(i.paymentAmount), 0);
      pendiente = Math.max(0, redondear(importe - usado));
    }
    return {
      id: m.id,
      side: m.side,
      tipo: m.tipo,
      origen: m.origen,
      mes: m.month,
      parentId: m.parentId,
      proyectoId: m.projectId,
      concepto: m.concept,
      importe,
      moneda: m.currency,
      monedaOrigen: m.sourceCurrency,
      fecha: m.date,
      fechaVencimiento: m.dueDate,
      formaPago: m.paymentMethod,
      referencia: m.reference,
      lineas: m.detail?.lineas ?? [],
      // La ruta del archivo no sale: el adjunto se baja por su endpoint.
      comprobantesPrevios: (m.comprobantesPrevios ?? []).map(
        ({ adjuntoPath, ...p }) => ({ ...p, adjunto: Boolean(adjuntoPath) }),
      ),
      comprobantesAnulados: m.comprobantesAnulados ?? [],
      pendiente,
      creadoEn: m.createdAt,
      imputaciones: propias.map((i) => this.presentarImputacion(i, porId)),
    };
  }

  private presentarImputacion(
    i: CcImputationEntity,
    porId?: Map<string, CcMovementEntity>,
  ) {
    return {
      id: i.id,
      pagoId: i.pagoId,
      cargoId: i.cargoId,
      importe: Number(i.amount),
      importePago: Number(i.paymentAmount),
      tipoCambio: i.exchangeRate != null ? Number(i.exchangeRate) : null,
      monedaCargo: porId?.get(i.cargoId)?.currency,
      monedaPago: porId?.get(i.pagoId)?.currency,
      conceptoCargo: porId?.get(i.cargoId)?.concept,
      documento: i.documento,
      reciboDe: i.reciboDe,
      comprobanteId: i.comprobanteId,
      comprobanteTipo: i.comprobanteTipo,
      comprobanteNumero: i.comprobanteNumero,
      comprobanteEstado: i.comprobanteEstado,
      comprobanteError: i.comprobanteError,
      adjuntoNombre: i.adjuntoNombre,
      /** Otra cuenta del cliente a cuyo nombre salió el comprobante (null: la principal). */
      destinatario: i.destinatario?.razonSocial ?? null,
      fechaEmision: i.fechaEmision,
      deshecha: Boolean(i.reversedAt),
      creadoEn: i.createdAt,
    };
  }

  // ── Cargos del mes ───────────────────────────────────────────────────────

  /**
   * Genera o actualiza los cargos de los meses cerrados de la cuenta (idempotente: se llama al
   * abrirla). Sin imputaciones, el cargo sigue a las horas; con imputaciones queda fijo y la
   * diferencia va en un ajuste aparte. Un mes que no se puede calcular no frena a los demás.
   */
  private async generarCargos(
    side: CcSide,
    id: string,
    mesInicio: string,
  ): Promise<string[]> {
    const advertencias: string[] = [];
    // Cada mes es independiente (su propio cargo): se calculan de a 4, no uno detrás de otro.
    const meses = mesesCerrados(mesInicio, hoyArgentina());
    for (let i = 0; i < meses.length; i += 4) {
      await Promise.all(
        meses
          .slice(i, i + 4)
          .map((mes) => this.generarCargoDelMes(side, id, mes, advertencias)),
      );
    }
    return advertencias;
  }

  private async generarCargoDelMes(
    side: CcSide,
    id: string,
    mes: string,
    advertencias: string[],
  ) {
    try {
      let calculados: CargoCalculado[];
      if (side === 'cliente') {
        const [r, entidad, reintegros] = await Promise.all([
          this.facturacion.calcular(mes),
          this.clientes.findOneByOrFail({ id }),
          this.reintegrosDelMes(mes),
        ]);
        calculados = this.calcularCargosCliente(entidad, r, reintegros.get(id) ?? []);
      } else {
        const { desde, hasta } = rangoMes(mes);
        const [colaborador, entradas, overrides] = await Promise.all([
          this.colaboradores.findOneByOrFail({ id }),
          this.horas.find({
            where: { collaboratorId: id, date: Between(desde, hasta) },
          }),
          this.tarifas.findBy({ collaboratorId: id }),
        ]);
        calculados = this.calcularCargosColaborador(
          colaborador,
          entradas,
          overrides,
        );
      }
      await this.aplicarCargos(side, id, mes, calculados);
    } catch (err) {
      this.logger.warn(
        `No se pudo calcular el cargo de ${mes} (${side} ${id}): ${(err as Error).message}`,
      );
      advertencias.push(
        `No se pudo calcular ${nombreMes(mes)}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Lo mismo para todas las cuentas de un lado, para el listado con saldos: cada mes se calcula
   * una sola vez y lo existente se trae de una, así no hay consultas por cuenta si nada cambió.
   */
  private async generarCargosDelLado(
    side: CcSide,
    mesInicio: string,
  ): Promise<string[]> {
    const advertencias: string[] = [];
    const meses = mesesCerrados(mesInicio, hoyArgentina());
    if (!meses.length) return advertencias;

    const existentes = await this.movimientos.findBy({ side, origen: 'mes' });
    const cargoIds = existentes.map((m) => m.id);
    const imputados = cargoIds.length
      ? await this.imputaciones.findBy({ cargoId: In(cargoIds) })
      : [];
    const conImputaciones = new Set(imputados.map((i) => i.cargoId));
    const clientes = side === 'cliente' ? await this.clientes.find() : [];
    const colaboradores =
      side === 'colaborador' ? await this.colaboradores.find() : [];
    const overrides = side === 'colaborador' ? await this.tarifas.find() : [];
    const cuentaDe = (m: CcMovementEntity) => m.clientId ?? m.collaboratorId;

    for (const mes of meses) {
      try {
        const calcular =
          side === 'cliente'
            ? await this.calculadorDeClientes(mes, clientes)
            : await this.calculadorDeColaboradores(
                mes,
                colaboradores,
                overrides,
              );
        const delMes = existentes.filter((m) => m.month === mes);
        for (const id of [
          ...clientes.map((c) => c.id),
          ...colaboradores.map((c) => c.id),
        ]) {
          try {
            await this.aplicarCargos(side, id, mes, calcular(id), {
              existentes: delMes.filter((m) => cuentaDe(m) === id),
              conImputaciones,
            });
          } catch (err) {
            this.logger.warn(
              `No se pudo generar el cargo de ${mes} (${side} ${id}): ${(err as Error).message}`,
            );
            advertencias.push(
              `No se pudo actualizar una cuenta en ${nombreMes(mes)}: ${(err as Error).message}`,
            );
          }
        }
      } catch (err) {
        this.logger.warn(
          `No se pudo calcular ${mes} (${side}): ${(err as Error).message}`,
        );
        advertencias.push(
          `No se pudo calcular ${nombreMes(mes)}: ${(err as Error).message}`,
        );
      }
    }
    return [...new Set(advertencias)];
  }

  private async calculadorDeClientes(mes: string, clientes: ClientEntity[]) {
    const [r, reintegros] = await Promise.all([
      this.facturacion.calcular(mes),
      this.reintegrosDelMes(mes),
    ]);
    const porId = new Map(clientes.map((c) => [c.id, c]));
    return (id: string) =>
      this.calcularCargosCliente(porId.get(id)!, r, reintegros.get(id) ?? []);
  }

  /**
   * Gastos que la empresa paga y les recobra a sus clientes (`expense_clients`): por cliente, una
   * línea por gasto del mes con su parte (partes iguales entre los que lo pagan), en la moneda
   * del gasto. Van en el cargo del mes, así siguen las mismas reglas: sin imputaciones el cargo
   * acompaña al gasto, y con imputaciones queda fijo y la diferencia va en un ajuste.
   */
  private async reintegrosDelMes(
    mes: string,
  ): Promise<Map<string, { moneda: CcMoneda; linea: CcLineaDetalle }[]>> {
    const porCliente = new Map<string, { moneda: CcMoneda; linea: CcLineaDetalle }[]>();
    const vinculos = await this.gastosClientes.find();
    if (!vinculos.length) return porCliente;
    const gastoIds = [...new Set(vinculos.map((v) => v.expenseId))];
    const [gastos, proyectos] = await Promise.all([
      this.gastos.findBy({ id: In(gastoIds) }),
      this.gastosProyectos.findBy({ expenseId: In(gastoIds) }),
    ]);
    for (const gasto of gastos) {
      if (!gastoDelMes(gasto, mes)) continue;
      const clientIds = vinculos.filter((v) => v.expenseId === gasto.id).map((v) => v.clientId);
      const partes = partesDelGasto(Number(gasto.amount), clientIds);
      const proyectoId = proyectos
        .filter((p) => p.expenseId === gasto.id)
        .map((p) => p.projectId)
        .sort()[0];
      for (const [clientId, importe] of partes) {
        if (importe <= EPS) continue;
        const lista = porCliente.get(clientId) ?? [];
        lista.push({
          moneda: gasto.currency === BillingCurrency.ARS ? 'ARS' : 'USD',
          linea: {
            descripcion:
              partes.size > 1
                ? `Reintegro de gasto: ${gasto.description} (1/${partes.size})`
                : `Reintegro de gasto: ${gasto.description}`,
            cantidad: '1',
            importe,
            // Sin referencia: esas son las del Facturador, para buscar facturas hechas por fuera.
            ...(proyectoId ? { proyectoId } : {}),
          },
        });
        porCliente.set(clientId, lista);
      }
    }
    return porCliente;
  }

  private async calculadorDeColaboradores(
    mes: string,
    colaboradores: CollaboratorEntity[],
    overrides: CollaboratorProjectRateEntity[],
  ) {
    const { desde, hasta } = rangoMes(mes);
    const entradas = await this.horas.find({
      where: { date: Between(desde, hasta) },
    });
    const porId = new Map(colaboradores.map((c) => [c.id, c]));
    return (id: string) =>
      this.calcularCargosColaborador(
        porId.get(id)!,
        entradas.filter((e) => e.collaboratorId === id),
        overrides.filter((o) => o.collaboratorId === id),
      );
  }

  private calcularCargosCliente(
    entidad: ClientEntity,
    r: Awaited<ReturnType<FacturacionService['calcular']>>,
    reintegros: { moneda: CcMoneda; linea: CcLineaDetalle }[] = [],
  ): CargoCalculado[] {
    const clienteId = entidad.id;
    const porMoneda = new Map<CcMoneda, CcLineaDetalle[]>();
    const grupo = (moneda: CcMoneda) => {
      if (!porMoneda.has(moneda)) porMoneda.set(moneda, []);
      return porMoneda.get(moneda)!;
    };
    for (const l of r.lineas) {
      if (l.clienteId !== clienteId || l.problema) continue;
      grupo(l.original ? 'USD' : 'ARS').push({
        descripcion: l.descripcion,
        cantidad: l.unidad === 'HORA' ? `${l.cantidad} h` : `${l.cantidad} mes`,
        importe: Number(l.original ? l.original.importe : l.importe),
        referencia: l.referencia,
        proyectoId: l.proyecto.id,
      });
    }
    // Los conceptos fijos están en pesos si se le factura; en la moneda del cliente si es recibo.
    const c = datosCliente(entidad);
    for (const concepto of c.conceptos) {
      grupo(c.documento === 'recibo' ? c.moneda : 'ARS').push({
        descripcion: concepto.descripcion,
        cantidad: concepto.cantidad,
        importe: redondear(
          Number(concepto.cantidad) * Number(concepto.precioUnitario),
        ),
      });
    }
    // Gastos que se le recobran (ver reintegrosDelMes).
    for (const { moneda, linea } of reintegros) grupo(moneda).push(linea);
    return [...porMoneda].map(([moneda, lineas]) => ({
      moneda,
      importe: redondear(lineas.reduce((t, l) => t + l.importe, 0)),
      detalle: { lineas },
    }));
  }

  /** Lo mismo que arma el recibo del colaborador: horas del mes × valor hora, por proyecto. */
  private calcularCargosColaborador(
    colaborador: CollaboratorEntity,
    entradas: TimeEntryEntity[],
    overrides: CollaboratorProjectRateEntity[],
  ): CargoCalculado[] {
    const porProyecto = new Map<
      string,
      { nombre: string; horas: number; tarifa: number }
    >();
    for (const e of entradas) {
      const actual = porProyecto.get(e.projectId);
      if (actual) {
        actual.horas += Number(e.hours);
        continue;
      }
      const override = overrides.find((o) => o.projectId === e.projectId);
      porProyecto.set(e.projectId, {
        nombre: e.projectName,
        horas: Number(e.hours),
        tarifa: Number(override?.hourlyRate ?? colaborador.hourlyRate),
      });
    }
    const moneda: CcMoneda =
      colaborador.currency === BillingCurrency.ARS ? 'ARS' : 'USD';
    const lineas = [...porProyecto.values()]
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .map((p) => ({
        descripcion: `HS trabajadas en ${p.nombre} ($${p.tarifa} ${moneda}/h)`,
        cantidad: `${redondear(p.horas)} hs`,
        importe: redondear(p.horas * p.tarifa),
      }));
    if (!lineas.length) return [];
    return [
      {
        moneda,
        importe: redondear(lineas.reduce((t, l) => t + l.importe, 0)),
        detalle: { lineas },
      },
    ];
  }

  private async aplicarCargos(
    side: CcSide,
    cuentaId: string,
    mes: string,
    calculados: CargoCalculado[],
    /** Ya cargado por quien genera en lote: sin esto, se consulta por cuenta. */
    previo?: {
      existentes: CcMovementEntity[];
      conImputaciones: Set<string>;
    },
  ) {
    const donde = this.dondeCuenta(side, cuentaId);
    const existentes =
      previo?.existentes ??
      (await this.movimientos.find({
        where: { ...donde, origen: 'mes', month: mes },
      }));
    const monedas = new Set<CcMoneda>([
      ...calculados.map((c) => c.moneda),
      ...existentes.flatMap((e) =>
        e.sourceCurrency ? [e.sourceCurrency] : [],
      ),
    ]);
    const { hasta } = rangoMes(mes);

    for (const moneda of monedas) {
      const calculado = calculados.find((c) => c.moneda === moneda);
      const importe = calculado?.importe ?? 0;
      const existente = existentes.find((e) => e.sourceCurrency === moneda);

      if (!existente) {
        if (importe <= EPS) continue;
        // orIgnore: si dos pedidos generan a la vez, el índice único deja uno solo y no falla.
        await this.movimientos
          .createQueryBuilder()
          .insert()
          .values({
            side,
            ...donde,
            tipo: 'cargo',
            origen: 'mes',
            month: mes,
            concept: `${side === 'cliente' ? 'Servicios' : 'Honorarios'} ${nombreMes(mes)}`,
            amount: importe.toFixed(2),
            currency: moneda,
            sourceCurrency: moneda,
            sourceAmount: importe.toFixed(2),
            date: hasta,
            dueDate: sumarDias(hasta, DIAS_VENCIMIENTO),
            detail: calculado!.detalle,
          })
          .orIgnore()
          .execute();
        continue;
      }

      // Ya facturado por fuera, el cargo queda fijo igual que con imputaciones: la factura no cambia.
      const fijo =
        (existente.comprobantesPrevios?.length ?? 0) > 0 ||
        (previo
          ? previo.conImputaciones.has(existente.id)
          : await this.imputaciones.existsBy({ cargoId: existente.id }));
      if (!fijo) {
        if (importe <= EPS) {
          await this.movimientos.delete({ id: existente.id });
          continue;
        }
        const esperado = await this.enMonedaDelCargo(
          importe,
          moneda,
          existente.currency,
          mes,
        );
        if (
          Math.abs(esperado - Number(existente.amount)) > EPS ||
          !mismoDetalle(existente.detail, calculado!.detalle)
        ) {
          await this.movimientos.update(
            { id: existente.id },
            {
              amount: esperado.toFixed(2),
              sourceAmount: importe.toFixed(2),
              detail: calculado!.detalle,
            },
          );
        }
        continue;
      }

      const esperado = await this.enMonedaDelCargo(
        importe,
        moneda,
        existente.currency,
        mes,
      );
      await this.aplicarAjuste(existente, esperado);
    }
  }

  private async enMonedaDelCargo(
    importe: number,
    de: CcMoneda,
    a: CcMoneda,
    mes: string,
  ) {
    if (de === a) return redondear(importe);
    return convertir(importe, de, a, await this.tcUtil(mes));
  }

  /** TC del mes para convertir; el 1 que devuelve getUsdRate cuando no hay dato no sirve. */
  /**
   * Mes cuyo TC se usa por defecto al imputar: el del cargo (el que se cobra), o el del pago si el
   * cargo no es de un mes. Así un cargo de noviembre se convierte con el TC de noviembre.
   */
  private mesDelTc(cargo: CcMovementEntity, fechaPago: string) {
    return cargo.month ?? fechaPago.slice(0, 7);
  }

  private async tcUtil(mes: string) {
    const { rate, locked } = await this.tipoDeCambio.getUsdRate(mes);
    if (!locked && rate <= 1) {
      throw new ServiceUnavailableException(
        'No se pudo obtener el tipo de cambio del día: fijá el del mes.',
      );
    }
    return rate;
  }

  private async aplicarAjuste(cargo: CcMovementEntity, esperado: number) {
    const hijos = await this.movimientos.findBy({ parentId: cargo.id });
    const ajustes = await Promise.all(
      hijos.map(async (h) => ({
        id: h.id,
        importe: h.tipo === 'cargo' ? Number(h.amount) : -Number(h.amount),
        imputado: await this.imputaciones.existsBy({ cargoId: h.id }),
      })),
    );
    const accion = resolverAjuste(esperado, Number(cargo.amount), ajustes);
    if (!accion) return;
    if (accion.accion === 'borrar') {
      await this.movimientos.delete({ id: accion.id });
      return;
    }
    const tipo = accion.importe > 0 ? ('cargo' as const) : ('credito' as const);
    const amount = Math.abs(accion.importe).toFixed(2);
    if (accion.accion === 'actualizar') {
      await this.movimientos.update({ id: accion.id }, { tipo, amount });
      return;
    }
    await this.movimientos.insert({
      side: cargo.side,
      clientId: cargo.clientId,
      collaboratorId: cargo.collaboratorId,
      tipo,
      origen: 'ajuste',
      month: cargo.month,
      parentId: cargo.id,
      concept: `Ajuste ${cargo.concept}`,
      amount,
      currency: cargo.currency,
      date: hoyArgentina(),
      detail: {
        lineas: [
          {
            descripcion: `Ajuste ${cargo.concept}: se cargaron horas o cambió el TC después de imputar`,
            cantidad: '',
            importe: Math.abs(accion.importe),
          },
        ],
      },
    });
  }

  // ── Cambiar la moneda de un cargo ────────────────────────────────────────

  /** Selector de moneda del cargo: por defecto la del proyecto; solo sin imputaciones. */
  async cambiarMoneda(id: string, monedaRaw: unknown, tipoCambio?: unknown) {
    if (!monedaValida(monedaRaw)) {
      throw new BadRequestException('moneda debe ser USD o ARS.');
    }
    const m = await this.movimientos.findOneBy({ id });
    if (!m) throw new NotFoundException('Movimiento no encontrado.');
    if (m.tipo !== 'cargo' || m.origen === 'ajuste') {
      throw new BadRequestException('Solo se elige la moneda de un cargo.');
    }
    if (await this.imputaciones.existsBy({ cargoId: id })) {
      throw new ConflictException(
        'El cargo ya tiene imputaciones: deshacelas para cambiar la moneda.',
      );
    }
    if (m.currency === monedaRaw) return { id, moneda: monedaRaw };
    const tc =
      tcOpcional(tipoCambio) ??
      (await this.tcUtil(m.month ?? hoyArgentina().slice(0, 7)));
    const importe =
      m.origen === 'mes' && m.sourceCurrency && m.sourceAmount != null
        ? convertir(Number(m.sourceAmount), m.sourceCurrency, monedaRaw, tc)
        : convertir(Number(m.amount), m.currency, monedaRaw, tc);
    await this.movimientos.update(
      { id },
      { currency: monedaRaw, amount: importe.toFixed(2) },
    );
    return { id, moneda: monedaRaw, importe };
  }

  // ── Movimientos a mano ───────────────────────────────────────────────────

  /** Saldo con el que arranca la cuenta: positivo es deuda, negativo es a favor. */
  async cargarSaldoInicial(
    dto: {
      side?: unknown;
      cuentaId?: unknown;
      importe?: unknown;
      moneda?: unknown;
    },
    email?: string,
  ) {
    const { side, id } = this.validarCuenta(dto?.side, dto?.cuentaId);
    await this.asegurarExiste(side, id);
    const { mesInicio } = await this.obtenerConfig();
    if (!mesInicio) {
      throw new BadRequestException('Primero elegí el mes de arranque.');
    }
    if (!monedaValida(dto.moneda)) {
      throw new BadRequestException('moneda debe ser USD o ARS.');
    }
    const n = Number(dto.importe);
    if (!Number.isFinite(n) || Math.abs(n) <= EPS) {
      throw new BadRequestException('Ingresá un saldo distinto de cero.');
    }
    const ya = await this.movimientos.existsBy({
      ...this.dondeCuenta(side, id),
      origen: 'saldo_inicial',
      currency: dto.moneda,
    });
    if (ya) {
      throw new ConflictException(
        `La cuenta ya tiene saldo inicial en ${dto.moneda}: eliminalo para cargar otro.`,
      );
    }
    const creado = await this.movimientos.save(
      this.movimientos.create({
        side,
        ...this.dondeCuenta(side, id),
        tipo: n > 0 ? 'cargo' : 'pago',
        origen: 'saldo_inicial',
        concept: 'Saldo inicial',
        amount: Math.abs(redondear(n)).toFixed(2),
        currency: dto.moneda,
        date: `${mesInicio}-01`,
        createdBy: email ?? null,
      }),
    );
    return { id: creado.id };
  }

  /**
   * Crea las cuotas que falten de los planes vigentes, todas de una vez, también las de meses que
   * vienen (idempotente: se llama al abrir las cuentas, así se completan los planes creados antes).
   */
  private async generarCuotas(donde: {
    side: CcSide;
    clientId?: string;
    collaboratorId?: string;
  }) {
    const planes = await this.planes.findBy({ ...donde, canceledAt: IsNull() });
    if (!planes.length) return;
    const existentes = await this.movimientos.findBy({
      planId: In(planes.map((p) => p.id)),
    });
    for (const plan of planes) {
      const numeros = existentes
        .filter((m) => m.planId === plan.id && m.cuotaNumero != null)
        .map((m) => m.cuotaNumero as number);
      for (const { numero, fecha } of cuotasAGenerar(plan, numeros)) {
        await this.movimientos
          .createQueryBuilder()
          .insert()
          .values({
            side: plan.side,
            clientId: plan.clientId,
            collaboratorId: plan.collaboratorId,
            tipo: 'cargo',
            origen: 'cuota',
            planId: plan.id,
            projectId: plan.projectId,
            cuotaNumero: numero,
            concept: conceptoDeCuota(numero, plan.totalCuotas, plan.concept),
            amount: plan.amount,
            currency: plan.currency,
            date: fecha,
            dueDate: fecha,
            createdBy: plan.createdBy,
          })
          .orIgnore()
          .execute();
      }
    }
  }

  /** Crea un plan de cuotas. Reintentar con la misma clave no crea otro. */
  private async crearPlanCuotas(
    dto: DatosMovimiento,
    cuotas: number,
    side: CcSide,
    id: string,
    clave: string,
    email?: string,
  ) {
    const previo = await this.planes.findOneBy({ idempotencyKey: clave });
    if (previo) {
      return {
        id: previo.id,
        cargoIds: await this.cuotasDelPlan(previo.id),
        imputaciones: [],
      };
    }
    await this.asegurarExiste(side, id);
    if (!Number.isInteger(cuotas) || cuotas < 2 || cuotas > 60) {
      throw new BadRequestException(
        'La cantidad de cuotas debe ser un número entero entre 2 y 60.',
      );
    }
    if (dto.tipo !== 'cargo') {
      throw new BadRequestException('Solo un cargo puede ir en cuotas.');
    }
    if (!monedaValida(dto.moneda)) {
      throw new BadRequestException('moneda debe ser USD o ARS.');
    }
    const concepto =
      typeof dto.concepto === 'string' ? dto.concepto.trim() : '';
    if (!concepto) throw new BadRequestException('Poné el concepto del cargo.');
    const projectId = await this.proyectoDe(dto, side);
    const plan = await this.planes.save(
      this.planes.create({
        side,
        ...this.dondeCuenta(side, id),
        projectId,
        concept: concepto,
        amount: importeValido(dto.importe).toFixed(2),
        currency: dto.moneda,
        totalCuotas: cuotas,
        firstDate: fechaValida(dto.fecha),
        idempotencyKey: clave,
        createdBy: email ?? null,
      }),
    );
    await this.generarCuotas({ side, ...this.dondeCuenta(side, id) });
    return {
      id: plan.id,
      cargoIds: await this.cuotasDelPlan(plan.id),
      imputaciones: [],
    };
  }

  /** Para el Flujo de caja del Panel: cobros y pagos del año, por mes. Ver `flujoDeCaja`. */
  async flujoDeCaja(anio: unknown) {
    const n = Number(anio);
    if (typeof anio !== 'string' || !/^\d{4}$/.test(anio) || n < 2000) {
      throw new BadRequestException('El año debe tener formato yyyy.');
    }
    const pagos = await this.movimientos.findBy({
      tipo: 'pago',
      date: Between(`${anio}-01-01`, `${anio}-12-31`),
    });
    return flujoDeCaja(n, pagos);
  }

  /** Para el Flujo de caja del Panel: lo que el dueño sacó (o va a sacar) cada mes para su sueldo, en ARS. */
  async listarRetiros() {
    const filas = await this.retiros.find({ order: { month: 'ASC' } });
    return filas.map((r) => ({ mes: r.month, importe: Number(r.amount) }));
  }

  /** Guarda el retiro del dueño de un mes (ARS). Cero lo guarda como cero: ese mes no saca nada. */
  async guardarRetiro(mes: string, importe: unknown, email?: string) {
    if (!MES.test(mes)) throw new BadRequestException('El mes debe tener formato yyyy-MM.');
    const n = Number(importe);
    if (typeof importe !== 'number' || !Number.isFinite(n) || n < 0) {
      throw new BadRequestException('El importe tiene que ser un número mayor o igual a cero.');
    }
    await this.retiros.save({ month: mes, amount: redondear(n).toFixed(2), updatedBy: email ?? null });
    return { mes, importe: redondear(n) };
  }

  /** Fija el porcentaje del flujo neto del mes que se sugiere retirar (null: sin sugerencia). */
  async guardarRetiroPorcentaje(porcentaje: unknown, email?: string) {
    const n = porcentaje === null ? null : Number(porcentaje);
    if (n !== null && (typeof porcentaje !== 'number' || !Number.isFinite(n) || n < 0 || n > 100)) {
      throw new BadRequestException('El porcentaje tiene que estar entre 0 y 100.');
    }
    const c = await this.config.findOneBy({ id: 1 });
    if (!c) throw new BadRequestException('Primero hay que fijar el mes de arranque de la cuenta corriente.');
    c.ownerWithdrawalPct = n === null ? null : n.toFixed(2);
    c.updatedBy = email ?? c.updatedBy;
    await this.config.save(c);
    return { retiroPorcentaje: n };
  }

  /** Lo que la empresa tiene ahorrado al empezar el saldo del Flujo de caja, en ARS (null: cero). */
  async guardarSaldoInicialEmpresa(importe: unknown, email?: string) {
    const n = importe === null ? null : Number(importe);
    if (n !== null && (typeof importe !== 'number' || !Number.isFinite(n) || n < 0)) {
      throw new BadRequestException('El saldo tiene que ser un número mayor o igual a cero.');
    }
    const c = await this.config.findOneBy({ id: 1 });
    if (!c) throw new BadRequestException('Primero hay que fijar el mes de arranque de la cuenta corriente.');
    c.openingBalance = n === null ? null : redondear(n).toFixed(2);
    c.updatedBy = email ?? c.updatedBy;
    await this.config.save(c);
    return { saldoInicialEmpresa: n === null ? null : redondear(n) };
  }

  /**
   * Para el aviso mensual del retiro: ingresos, egresos y flujo neto del mes en ARS (lo real, como
   * en el Flujo de caja), el retiro ya cargado (si hay) y el sugerido según el porcentaje fijado.
   */
  async resumenParaRetiro(mes: string) {
    const [anio] = mes.split('-');
    const [pagos, gastos, { rate }, { retiroPorcentaje }, cargado] = await Promise.all([
      this.movimientos.findBy({ tipo: 'pago', date: Between(`${anio}-01-01`, `${anio}-12-31`) }),
      this.gastos.find(),
      this.tipoDeCambio.getUsdRate(mes),
      this.obtenerConfig(),
      this.retiros.findOneBy({ month: mes }),
    ]);
    const resumen = resumenDelMes(mes, flujoDeCaja(Number(anio), pagos), gastos, rate);
    return {
      ...resumen,
      tc: rate,
      porcentaje: retiroPorcentaje,
      sugerido: retiroSugerido(resumen.flujoNeto, retiroPorcentaje),
      cargado: cargado ? Number(cargado.amount) : null,
    };
  }

  /** Quita el retiro cargado de un mes: vuelve a estimarse con el último cargado. */
  async quitarRetiro(mes: string) {
    if (!MES.test(mes)) throw new BadRequestException('El mes debe tener formato yyyy-MM.');
    await this.retiros.delete({ month: mes });
  }

  /**
   * Para el Flujo de caja: cobros y pagos estimados de los meses después del actual hasta `hasta`
   * (yyyy-MM), con los cargos del mes y las cuotas ya generados.
   *
   * `generar`: 'esperar' (avisos y cálculos internos) genera antes de leer, como siempre. 'diario'
   * (el Panel) no espera: lee lo que hay, y si hoy todavía no se generó, lo genera en segundo plano.
   * Generar recorre todos los meses cerrados de todas las cuentas y tarda cada vez más; además de
   * esto, se genera todos los días a las 6 (`generarCargosDelDia`) y al abrir la Cuenta corriente.
   */
  async proyeccionDeCaja(hasta: unknown, generar: 'esperar' | 'diario' = 'esperar') {
    if (typeof hasta !== 'string' || !MES.test(hasta)) {
      throw new BadRequestException('El mes debe tener formato yyyy-MM.');
    }
    if (generar === 'esperar') {
      await this.generarTodo();
    } else if (this.generadoEl !== hoyArgentina()) {
      void this.generarTodo().catch((err: Error) =>
        this.logger.warn(`No se pudieron generar los cargos para el Flujo de caja: ${err.message}`),
      );
    }
    const movimientos = await this.movimientos.findBy({ tipo: In(['cargo', 'credito']) });
    const imputaciones = await this.imputaciones.findBy({ reversedAt: IsNull() });
    return proyeccionDeCaja({ mesActual: hoyArgentina().slice(0, 7), hasta }, movimientos, imputaciones);
  }

  /** Todos los días a las 6: cargos del mes y cuotas al día, así el Panel no los genera al abrirse. */
  @Cron('0 6 * * *', { name: 'cc-generar-cargos', timeZone: 'America/Argentina/Buenos_Aires' })
  async generarCargosDelDia() {
    try {
      await this.generarTodo();
    } catch (err) {
      this.logger.warn(`No se pudieron generar los cargos del día: ${(err as Error).message}`);
    }
  }

  /**
   * Para el aviso de flujo negativo: ingresos, egresos y flujo neto (en ARS, al TC de cada mes) de los
   * `cuantos` meses que vienen, con lo proyectado del Flujo de caja (`proyeccionDeCaja`) y los gastos
   * de cada mes. Mismo cálculo que las columnas proyectadas de `FlujoDeCaja.tsx`.
   */
  async flujoDeLosProximosMeses(cuantos: number) {
    const mesActual = hoyArgentina().slice(0, 7);
    const meses = Array.from({ length: cuantos }, (_, i) => sumarMeses(mesActual, i + 1));
    const [proyectado, gastos, tcs] = await Promise.all([
      this.proyeccionDeCaja(meses[meses.length - 1]),
      this.gastos.find(),
      Promise.all(meses.map((m) => this.tipoDeCambio.getUsdRate(m))),
    ]);
    return meses.map((mes, i) => resumenDelMes(mes, proyectado, gastos, tcs[i].rate));
  }

  /**
   * Para el aviso diario de vencimientos: los cargos de los dos lados que vencen `fecha` y siguen
   * con algo pendiente (descontados créditos e imputaciones vigentes). Antes genera los cargos del
   * mes y las cuotas, que si no solo aparecen al abrir las cuentas.
   */
  async cargosQueVencen(fecha: string, generar = true) {
    // `generar = false`: ya se generaron (por ejemplo, al revisar varias fechas seguidas).
    if (generar) await this.generarParaVencimientos();
    return this.conPendiente(
      await this.movimientos.findBy({ tipo: 'cargo', dueDate: fecha }),
    );
  }

  /**
   * Todos los cargos de los dos lados que siguen con algo pendiente (el resumen semanal se queda con
   * los vencidos), vencidos o no. Primero los vencidos (antes de `fecha`), del más viejo al más nuevo; después los
   * que vencen más adelante y al final los que no tienen vencimiento. Antes genera los cargos del
   * mes y las cuotas.
   */
  async cargosPendientes(fecha: string) {
    await this.generarParaVencimientos();
    const pendientes = await this.conPendiente(
      await this.movimientos.findBy({ tipo: 'cargo' }),
    );
    const orden = (v: string | null) => v ?? '9999-12-31';
    return pendientes
      .map((c) => ({
        ...c,
        vencido: c.vencimiento !== null && c.vencimiento < fecha,
      }))
      .sort(
        (a, b) =>
          a.side.localeCompare(b.side) ||
          orden(a.vencimiento).localeCompare(orden(b.vencimiento)) ||
          a.cuenta.localeCompare(b.cuenta),
      );
  }

  /** Los cargos del mes y las cuotas solo aparecen al abrir las cuentas: los avisos los generan antes. */
  private async generarParaVencimientos() {
    await this.generarTodo();
  }

  /**
   * Cargos del mes y cuotas de los dos lados. Si ya hay una generación en curso, espera esa en vez
   * de arrancar otra igual (el Panel, la de las 6 y los avisos pueden coincidir).
   */
  private generarTodo(): Promise<void> {
    if (!this.generando) {
      this.generando = (async () => {
        const { mesInicio } = await this.obtenerConfig();
        for (const side of ['cliente', 'colaborador'] as const) {
          if (mesInicio) await this.generarCargosDelLado(side, mesInicio);
          await this.generarCuotas({ side });
        }
        this.generadoEl = hoyArgentina();
      })().finally(() => {
        this.generando = null;
      });
    }
    return this.generando;
  }

  /** Cargos con lo que les falta cobrar o pagar (descontados créditos e imputaciones vigentes). */
  private async conPendiente(cargos: CcMovementEntity[]) {
    if (!cargos.length) return [];
    const ids = cargos.map((c) => c.id);
    const [imputaciones, creditos, clientes, colaboradores] = await Promise.all(
      [
        this.imputaciones.findBy({ cargoId: In(ids), reversedAt: IsNull() }),
        this.movimientos.findBy({ parentId: In(ids), tipo: 'credito' }),
        this.clientes.find(),
        this.colaboradores.find(),
      ],
    );
    const nombres = new Map<string, string>([
      ...clientes.map((c) => [c.id, c.name] as [string, string]),
      ...colaboradores.map((c) => [c.id, c.name] as [string, string]),
    ]);
    return cargos
      .map((m) => {
        const cancelado =
          imputaciones
            .filter((i) => i.cargoId === m.id)
            .reduce((t, i) => t + Number(i.amount), 0) +
          creditos
            .filter((c) => c.parentId === m.id)
            .reduce((t, c) => t + Number(c.amount), 0);
        const cuentaId = (m.clientId ?? m.collaboratorId) as string;
        return {
          id: m.id,
          side: m.side,
          cuentaId,
          cuenta: nombres.get(cuentaId) ?? 'Cuenta sin nombre',
          concepto: m.concept,
          importe: Number(m.amount),
          pendiente: Math.max(0, redondear(Number(m.amount) - cancelado)),
          moneda: m.currency,
          vencimiento: m.dueDate,
        };
      })
      .filter((c) => c.pendiente > EPS)
      .sort(
        (a, b) =>
          a.side.localeCompare(b.side) || a.cuenta.localeCompare(b.cuenta),
      );
  }

  /** Cargo manual o pago. Un pago con `imputarACargoIds` se imputa del cargo más viejo al más nuevo. */
  async crearMovimiento(dto: DatosMovimiento, clave: string, email?: string) {
    const previo = await this.movimientos.findOneBy({ idempotencyKey: clave });
    const { side, id } = this.validarCuenta(dto?.side, dto?.cuentaId);
    if (dto.cuotas !== undefined && Number(dto.cuotas) > 1) {
      return this.crearPlanCuotas(
        dto,
        Number(dto.cuotas),
        side,
        id,
        clave,
        email,
      );
    }
    const cargoIds = Array.isArray(dto.imputarACargoIds)
      ? dto.imputarACargoIds.filter((x): x is string => typeof x === 'string')
      : [];
    const adicionales = adicionalesValidos(dto.adicionales);
    if (!adicionales) {
      throw new BadRequestException(
        'Cada adicional del recibo necesita descripción e importe mayor a cero.',
      );
    }
    if (adicionales.length && (side !== 'colaborador' || dto.tipo !== 'pago')) {
      throw new BadRequestException(
        'Los adicionales son para el recibo de un pago a un colaborador.',
      );
    }
    const totalAdicionales = adicionales.reduce((t, a) => t + a.importe, 0);
    // Antes de guardar el cobro: un comprobante inválido no tiene que dejarlo cargado a medias.
    if (dto.adjunto !== undefined && dto.adjunto !== null) {
      if (side !== 'cliente') {
        throw new BadRequestException(
          'El comprobante adjunto es para los cobros a clientes.',
        );
      }
      await this.adjuntoDe(dto.adjunto, id);
    }
    // Recibos editados en la vista previa: se validan contra lo que se va a imputar antes de
    // guardar el pago, así uno que no suma lo pagado no deja nada cargado a medias.
    const editados =
      dto.recibos === undefined || dto.recibos === null
        ? new Map<string, CcReciboEditado>()
        : this.recibosEditados(
            previo ? null : await this.planNuevo(dto),
            dto.recibos,
          );
    let mov = previo;
    if (!mov) {
      if (Number(dto.importe) < totalAdicionales - EPS) {
        throw new BadRequestException(
          'El pago tiene que cubrir al menos los adicionales del recibo.',
        );
      }
      await this.asegurarExiste(side, id);
      if (dto.tipo !== 'cargo' && dto.tipo !== 'pago') {
        throw new BadRequestException('tipo debe ser cargo o pago.');
      }
      if (!monedaValida(dto.moneda)) {
        throw new BadRequestException('moneda debe ser USD o ARS.');
      }
      const concepto =
        typeof dto.concepto === 'string' ? dto.concepto.trim() : '';
      if (dto.tipo === 'cargo' && !concepto) {
        throw new BadRequestException('Poné el concepto del cargo.');
      }
      const texto = (v: unknown) =>
        typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null;
      const projectId = await this.proyectoDe(dto, side);
      mov = await this.movimientos.save(
        this.movimientos.create({
          side,
          ...this.dondeCuenta(side, id),
          projectId,
          tipo: dto.tipo,
          origen: 'manual',
          concept: concepto || (side === 'cliente' ? 'Cobro' : 'Pago'),
          amount: importeValido(dto.importe).toFixed(2),
          currency: dto.moneda,
          date: fechaValida(dto.fecha),
          dueDate: dto.fechaVencimiento
            ? fechaValida(dto.fechaVencimiento, 'El vencimiento')
            : null,
          paymentMethod: texto(dto.formaPago),
          reference: texto(dto.referencia),
          idempotencyKey: clave,
          createdBy: email ?? null,
        }),
      );
    }

    const resultados: Array<
      ReturnType<CuentaCorrienteService['presentarImputacion']>
    > = [];
    // Primero los adicionales: el pago los cubre seguro, y lo que queda va a los cargos elegidos.
    const imputacionesAdicionales =
      mov.tipo === 'pago' && adicionales.length
        ? await this.imputarAdicionales(mov, adicionales, clave, email)
        : [];
    if (mov.tipo === 'pago' && cargoIds.length) {
      const cargos = await this.movimientos.findBy({ id: In(cargoIds) });
      cargos.sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      );
      for (const cargo of cargos) {
        const r = await this.imputar(
          {
            pagoId: mov.id,
            cargoId: cargo.id,
            tipoCambio: dto.tipoCambio,
            emitir: dto.emitir,
            fechaEmision: dto.fechaEmision,
            adjunto: dto.adjunto,
            cuentaFacturacionId: dto.cuentaFacturacionId,
          },
          `${clave}-${cargo.id.slice(0, 8)}`,
          email,
          editados.get(cargo.id),
        ).catch((err: Error) => {
          // El cobro ya está guardado: lo que no se pudo imputar queda a cuenta y se informa.
          if (err instanceof BadRequestException) return null;
          throw err;
        });
        if (r) resultados.push(r);
      }
    }
    if (imputacionesAdicionales.length) {
      const principal = await this.unirAdicionalesAlRecibo(
        imputacionesAdicionales,
        resultados.filter((r) => r.documento === 'recibo').at(-1)?.id,
        dto.emitir !== false,
        typeof dto.fechaEmision === 'string' ? dto.fechaEmision : mov.date,
      );
      if (principal) {
        // Pago solo por adicionales: su recibo es el de la primera imputación.
        const editado = editados.get('');
        if (editado) {
          await this.imputaciones.update(
            { id: principal.id },
            { reciboEditado: editado as never },
          );
        }
        resultados.push(principal);
      }
    }
    return {
      id: mov.id,
      // El cargo creado: para emitirle o adjuntarle el comprobante.
      cargoIds: mov.tipo === 'cargo' ? [mov.id] : [],
      imputaciones: resultados,
    };
  }

  /** Cuotas de un plan, de la primera a la última. */
  private async cuotasDelPlan(planId: string) {
    const cuotas = await this.movimientos.findBy({ planId, tipo: 'cargo' });
    return cuotas
      .sort((a, b) => (a.cuotaNumero ?? 0) - (b.cuotaNumero ?? 0))
      .map((c) => c.id);
  }

  /** Cada adicional queda en la cuenta como un cargo cubierto por este pago. Reintentar no los duplica. */
  private async imputarAdicionales(
    pago: CcMovementEntity,
    adicionales: AdicionalRecibo[],
    clave: string,
    email?: string,
  ) {
    const ids: string[] = [];
    for (const [n, a] of adicionales.entries()) {
      const claveCargo = `${clave}-x${n}`;
      const cargo =
        (await this.movimientos.findOneBy({ idempotencyKey: claveCargo })) ??
        (await this.movimientos.save(
          this.movimientos.create({
            side: pago.side,
            collaboratorId: pago.collaboratorId,
            tipo: 'cargo',
            origen: 'manual',
            concept: a.descripcion,
            amount: a.importe.toFixed(2),
            currency: pago.currency,
            date: pago.date,
            detail: {
              lineas: [
                {
                  descripcion: a.descripcion,
                  cantidad: '',
                  importe: a.importe,
                },
              ],
            },
            idempotencyKey: claveCargo,
            createdBy: email ?? null,
          }),
        ));
      const imputacion = await this.imputar(
        { pagoId: pago.id, cargoId: cargo.id, emitir: false },
        `${claveCargo}-i`,
        email,
      );
      ids.push(imputacion.id);
    }
    return ids;
  }

  /**
   * Un solo recibo por pago: los adicionales salen en el de la imputación principal. Si el pago era
   * solo por adicionales, el primero es el que lleva el recibo.
   */
  private async unirAdicionalesAlRecibo(
    ids: string[],
    principalId: string | undefined,
    emitir: boolean,
    fechaEmision: string,
  ) {
    if (!emitir) return null;
    let principal = principalId;
    let creada: CcImputationEntity | null = null;
    if (!principal) {
      creada = await this.imputaciones.findOneByOrFail({ id: ids[0] });
      creada.documento = 'recibo';
      creada.comprobanteTipo = 'RECIBO';
      creada.comprobanteEstado = 'EMITIDO';
      creada.fechaEmision = fechaEmision;
      await this.imputaciones.save(creada);
      principal = creada.id;
    }
    const resto = ids.filter((id) => id !== principal);
    if (resto.length) {
      await this.imputaciones.update(
        { id: In(resto) },
        { reciboDe: principal },
      );
    }
    return creada ? this.presentarImputacion(creada) : null;
  }

  /**
   * Solo lo cargado a mano y sin comprobantes: lo fiscal se deshace, no se borra. Sus imputaciones
   * sin comprobante se borran con él, y lo que cubrían vuelve a quedar pendiente.
   */
  async eliminarMovimiento(id: string) {
    const m = await this.movimientos.findOneBy({ id });
    if (!m) throw new NotFoundException('Movimiento no encontrado.');
    if (
      m.origen !== 'manual' &&
      m.origen !== 'saldo_inicial' &&
      m.origen !== 'cuota'
    ) {
      throw new BadRequestException(
        'Los cargos del mes y sus ajustes se generan solos: no se eliminan a mano.',
      );
    }
    const propias = await this.imputaciones.find({
      where: [{ pagoId: id }, { cargoId: id }],
    });
    if (
      propias.some((i) => i.comprobanteId || i.documento) ||
      (m.comprobantesPrevios?.length ?? 0) > 0
    ) {
      throw new ConflictException(
        'Tiene comprobantes emitidos: queda en la cuenta como registro.',
      );
    }
    // Sin comprobantes, sus imputaciones (vigentes o deshechas) se van con él: no dejan rastro fiscal.
    if (propias.length) {
      await this.imputaciones.delete({ id: In(propias.map((i) => i.id)) });
    }
    // Sin esto, la cuota borrada volvería a generarse sola: se frena el plan y se van también las
    // cuotas siguientes que todavía no tienen cobros ni factura (las otras quedan como registro).
    if (m.planId) {
      await this.planes.update({ id: m.planId }, { canceledAt: new Date() });
      const siguientes = (
        await this.movimientos.findBy({ planId: m.planId, tipo: 'cargo' })
      ).filter(
        (c) =>
          c.id !== id &&
          (c.cuotaNumero ?? 0) > (m.cuotaNumero ?? 0) &&
          !(c.comprobantesPrevios?.length ?? 0),
      );
      if (siguientes.length) {
        const conImputaciones = new Set(
          (
            await this.imputaciones.findBy({
              cargoId: In(siguientes.map((c) => c.id)),
            })
          ).map((i) => i.cargoId),
        );
        const libres = siguientes.filter((c) => !conImputaciones.has(c.id));
        if (libres.length) {
          await this.movimientos.delete({ id: In(libres.map((c) => c.id)) });
        }
      }
    }
    await this.movimientos.delete({ id });
  }

  // ── Imputar ──────────────────────────────────────────────────────────────

  private comprobanteDelFacturador(id: string, email?: string) {
    return this.facturador.pedir<ComprobanteFacturador>(
      'GET',
      `/comprobantes/${encodeURIComponent(id)}`,
      { email },
    );
  }

  /**
   * Las facturas emitidas por fuera de esta pantalla quedan en el cargo del mes que cubren, para
   * mostrarlas y no emitir otra: las de las líneas del cargo (ítems de Facturación) y las que se
   * hicieron directo en el Facturador a nombre del cliente con un período de servicio que abarca el
   * mes. Se buscan la primera vez y, mientras el cargo no tenga factura, cada tanto al abrir la
   * cuenta; con `forzar`, siempre (antes de emitir). Devuelve false si el Facturador no respondió:
   * se corta acá y se reintenta la próxima vez.
   */
  private async revisarComprobantes(
    movimientos: CcMovementEntity[],
    email?: string,
    forzar = false,
  ): Promise<boolean> {
    const ahora = Date.now();
    const candidatos = movimientos.filter((m) =>
      cargoParaRevisar(m, ahora, forzar),
    );
    if (!candidatos.length) return true;
    try {
      const ambiente = await this.facturacion.ambienteDelFacturador(email);
      const porCliente = new Map<
        string,
        { conocidos: Set<string>; enFacturador: string[] }
      >();
      for (const cargo of candidatos) {
        const clienteId = cargo.clientId!;
        let ctx = porCliente.get(clienteId);
        if (!ctx) {
          ctx = {
            conocidos: await this.comprobantesConocidos(clienteId),
            enFacturador: await this.facturacion.clientesEnFacturador(
              clienteId,
              email,
            ),
          };
          porCliente.set(clienteId, ctx);
        }
        const nuevas: ComprobanteFacturador[] = [];
        const refs = (cargo.detail?.lineas ?? []).flatMap((l) =>
          l.referencia ? [l.referencia] : [],
        );
        const items = refs.length
          ? await this.facturacion.itemsPorReferencia(refs, email)
          : new Map<string, { estado: string; comprobanteId: string | null }>();
        for (const id of facturasDeItems([...items.values()])) {
          if (ctx.conocidos.has(id)) continue;
          const c = await this.comprobanteDelFacturador(id, email);
          if (facturaVigente(c)) nuevas.push(c);
        }
        if (cargo.month) {
          for (const clienteFacturador of ctx.enFacturador) {
            const delPeriodo = await this.facturacion.comprobantesDelPeriodo(
              clienteFacturador,
              cargo.month,
              email,
            );
            const conocidos = new Set([
              ...ctx.conocidos,
              ...nuevas.map((c) => c.id),
            ]);
            nuevas.push(
              ...facturasHechasPorFuera(delPeriodo, conocidos, ambiente),
            );
          }
        }
        for (const c of nuevas) ctx.conocidos.add(c.id);
        // Lo que ya tenía el cargo queda (adjuntos, facturas emitidas antes de cobrar): se suman las nuevas.
        const actual = await this.movimientos.findOneBy({ id: cargo.id });
        const tenia =
          (actual ? actual.comprobantesPrevios : cargo.comprobantesPrevios) ??
          [];
        const previos = [
          ...tenia,
          ...nuevas
            .filter((c) => !tenia.some((p) => p.comprobanteId === c.id))
            .map(comprobantePrevioDe),
        ];
        cargo.comprobantesPrevios = previos.length ? previos : null;
        cargo.comprobanteRevisadoAt = new Date();
        // Solo estas columnas: el resto del cargo pudo haberse regenerado recién.
        await this.movimientos.update(
          { id: cargo.id },
          {
            comprobantesPrevios: cargo.comprobantesPrevios,
            comprobanteRevisadoAt: cargo.comprobanteRevisadoAt,
          },
        );
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `No se pudieron buscar las facturas del Facturador: ${(err as Error).message}`,
      );
      return false;
    }
  }

  /** Ids del Facturador que la cuenta del cliente ya tiene en cuenta (ver `idsConocidos`). */
  private async comprobantesConocidos(clienteId: string) {
    const delCliente = await this.movimientos.findBy({
      side: 'cliente',
      clientId: clienteId,
    });
    const ids = delCliente.map((m) => m.id);
    const imputaciones = ids.length
      ? await this.imputaciones.find({
          where: [{ cargoId: In(ids) }, { pagoId: In(ids) }],
        })
      : [];
    return idsConocidos(delCliente, imputaciones);
  }

  /** Última vez que se trajo del Facturador el estado de una imputación o de un cargo (en memoria). */
  private readonly refrescadoEn = new Map<string, number>();

  /**
   * Lo anulado directo en el Facturador vuelve a la cuenta: las facturas de los cobros y las que
   * cubren un cargo se consultan cada tanto al abrir la cuenta, igual que al cerrar su detalle.
   * Devuelve si se consultó algo (para volver a leer los cargos). Si el Facturador no responde,
   * se corta y se reintenta la próxima vez.
   */
  private async refrescarAnulaciones(
    movimientos: CcMovementEntity[],
    email?: string,
  ): Promise<boolean> {
    const ahora = Date.now();
    const cargos = movimientos.filter(
      (m) => m.side === 'cliente' && m.tipo === 'cargo',
    );
    if (!cargos.length) return false;
    const imputaciones = await this.imputaciones.find({
      where: { cargoId: In(cargos.map((c) => c.id)), reversedAt: IsNull() },
    });
    const pendientes = [
      ...imputacionesParaRefrescar(imputaciones).map((i) => ({
        clave: i.id,
        sincronizar: () => this.sincronizar(i.id, email),
      })),
      ...cargosParaRefrescar(cargos).map((c) => ({
        clave: c.id,
        sincronizar: () => this.sincronizarComprobantesPrevios(c.id, email),
      })),
    ].filter((p) => toca(this.refrescadoEn.get(p.clave), ahora));
    if (!pendientes.length) return false;
    try {
      for (let i = 0; i < pendientes.length; i += 4) {
        await Promise.all(
          pendientes.slice(i, i + 4).map(async (p) => {
            await p.sincronizar();
            this.refrescadoEn.set(p.clave, ahora);
          }),
        );
      }
    } catch (err) {
      this.logger.warn(
        `No se pudo traer el estado de las facturas del Facturador: ${(err as Error).message}`,
      );
    }
    return true;
  }

  /**
   * Lo que se haga con la factura desde su detalle vuelve al cargo: si se anuló, ya no lo cubre (el
   * cargo vuelve a poder emitir), pero queda en sus anuladas, con su nota de crédito, a la vista.
   */
  async sincronizarComprobantesPrevios(cargoId: string, email?: string) {
    const cargo = await this.movimientos.findOneBy({ id: cargoId });
    if (!cargo) throw new NotFoundException('Movimiento no encontrado.');
    const previos: CcComprobantePrevio[] = [];
    const anuladas: CcComprobanteAnulado[] = [];
    for (const p of cargo.comprobantesPrevios ?? []) {
      // Un adjunto no está en el Facturador: queda como está.
      if (p.adjuntoPath) {
        previos.push(p);
        continue;
      }
      const c = await this.comprobanteDelFacturador(p.comprobanteId, email);
      if (facturaSinAnular(c)) {
        previos.push(comprobantePrevioDe(c));
        continue;
      }
      // La nota completa, para su fecha y su total en la cuenta. Si no responde, igual queda la factura.
      const resumen = notaQueAnula(c);
      const nota = resumen
        ? await this.comprobanteDelFacturador(resumen.id!, email).catch(
            () => null,
          )
        : null;
      anuladas.push(comprobanteAnuladoDe(c, nota));
    }
    const todasAnuladas = [
      ...(cargo.comprobantesAnulados ?? []).filter(
        (a) => !anuladas.some((n) => n.comprobanteId === a.comprobanteId),
      ),
      ...anuladas,
    ];
    await this.movimientos.update(
      { id: cargoId },
      {
        comprobantesPrevios: previos.length ? previos : null,
        comprobantesAnulados: todasAnuladas.length ? todasAnuladas : null,
      },
    );
    return previos;
  }

  // ── Facturar un cargo sin cobro ──────────────────────────────────────────

  /**
   * Factura un cargo de cliente antes de cobrarlo, por todo lo que falta facturar o por menos.
   * La factura queda en el cargo como las hechas por fuera: el cargo queda fijo y el cobro que se
   * impute después no emite otra. Se anula desde su detalle, y entonces el cargo vuelve a emitir.
   */
  async emitirFacturaDeCargo(
    cargoId: string,
    dto: {
      importe?: unknown;
      fechaEmision?: unknown;
      /** A qué otra cuenta del cliente se factura (sin valor, la principal). */
      cuentaFacturacionId?: unknown;
    },
    clave: string,
    email?: string,
  ) {
    const inicial = await this.movimientos.findOneBy({ id: cargoId });
    if (!inicial) throw new NotFoundException('Cargo no encontrado.');
    if (inicial.tipo !== 'cargo' || inicial.side !== 'cliente') {
      throw new BadRequestException('Solo se factura un cargo de cliente.');
    }
    // El TC del mes pudo haberse fijado recién: el cargo tiene que estar al día antes de facturar.
    if (inicial.origen === 'mes') {
      const { mesInicio } = await this.obtenerConfig();
      if (mesInicio) {
        await this.generarCargos('cliente', inicial.clientId!, mesInicio);
      }
    }
    const cargo = await this.movimientos.findOneByOrFail({ id: cargoId });
    const revisado =
      cargo.origen !== 'mes' ||
      (await this.revisarComprobantes([cargo], email, true));

    const entidad = await this.clientes.findOneByOrFail({
      id: cargo.clientId!,
    });
    // Se puede facturar aunque el cliente esté marcado como "Recibo", si está dado de alta.
    const cuenta = this.facturacion.cuentaOError(entidad, dto.cuentaFacturacionId);
    await this.facturacion.exigirAltaEnFacturador(cuenta, email);
    if (cargo.comprobantesPrevios?.some((p) => p.adjuntoPath)) {
      throw new ConflictException(
        'Este cargo ya tiene un comprobante adjunto: no se emite otro.',
      );
    }
    // Sin saber si ya se facturó no se emite: podría salir una factura repetida.
    if (!revisado || (cargo.origen === 'mes' && !cargo.comprobanteRevisadoAt)) {
      throw new ServiceUnavailableException(
        'No se pudo consultar el Facturador para ver si este mes ya tiene factura. Probá de nuevo en un momento.',
      );
    }
    // Con pagos parciales también: lo cobrado con su comprobante ya está cubierto; lo cobrado sin
    // comprobante entra en esta factura (después el cobro ya no emite otra, porque el cargo la tiene).
    const imputado = await this.imputaciones.findBy({
      cargoId,
      reversedAt: IsNull(),
    });
    const conComprobante = imputado.filter((i) => i.documento);

    const creditos = await this.movimientos.findBy({
      parentId: cargoId,
      tipo: 'credito',
    });
    const pendiente = redondear(
      Number(cargo.amount) -
        creditos.reduce((t, c) => t + Number(c.amount), 0) -
        conComprobante.reduce((t, i) => t + Number(i.amount), 0),
    );
    // La factura va en pesos: un cargo en dólares se pasa al TC de su mes (el que se fija al facturar).
    const tc =
      cargo.currency === 'USD'
        ? await this.tcUtil(cargo.month ?? cargo.date.slice(0, 7))
        : null;
    const pendienteArs = convertir(pendiente, cargo.currency, 'ARS', tc);
    const previos = cargo.comprobantesPrevios ?? [];
    const facturadoArs = redondear(
      previos.reduce(
        (t, p) =>
          t +
          (p.total == null
            ? 0
            : p.moneda === 'USD'
              ? convertir(p.total, 'USD', 'ARS', tc ?? undefined)
              : p.total),
        0,
      ),
    );
    const restante = redondear(pendienteArs - facturadoArs);
    if (restante <= EPS) {
      throw new ConflictException('Este cargo ya está facturado por completo.');
    }
    const importe =
      dto.importe === undefined || dto.importe === null || dto.importe === ''
        ? restante
        : importeValido(dto.importe);
    if (importe > restante + EPS) {
      throw new BadRequestException(
        `No se puede facturar más de lo que falta: $ ${restante.toFixed(2)}.`,
      );
    }
    const fechaEmision = dto.fechaEmision
      ? fechaValida(dto.fechaEmision, 'La fecha de emisión')
      : hoyArgentina();

    const entero =
      previos.length === 0 &&
      creditos.length === 0 &&
      conComprobante.length === 0 &&
      Math.abs(importe - pendienteArs) <= EPS;
    const { puntoVentaId, conIva } = await this.facturacion.datosEmision(email);
    const lineas = lineasDelComprobante(
      cargo.detail?.lineas ?? [],
      importe,
      entero,
      entero ? cargo.concept : `${cargo.concept} (parcial)`,
    );
    const periodo = rangoMes(cargo.month ?? fechaEmision.slice(0, 7));

    let comprobanteId: string;
    try {
      const creado = await this.facturacion.crearYEmitir(
        {
          clienteTrackerId: cargo.clientId,
          cuentaFacturacionId: cuenta.cuentaId,
          puntoVentaId,
          concepto: 'SERVICIOS',
          moneda: 'ARS',
          fechaEmision,
          fechaServicioDesde: periodo.desde,
          fechaServicioHasta: periodo.hasta,
          fechaVtoPago: sumarDias(fechaEmision, DIAS_VENCIMIENTO),
          lineas: lineas.map((l) => ({
            descripcion: l.descripcion,
            cantidad: '1',
            unidad: 'SERVICIO',
            precioUnitario: netoDeTotal(l.importe, conIva).toFixed(2),
            alicuotaIva: '21',
          })),
        },
        `cc-cargo-${clave}`,
        email,
      );
      comprobanteId = creado.id;
    } catch (err) {
      // ARCA la rechazó: el comprobante existe y queda en el cargo, para corregirlo y reemitirlo
      // desde su detalle sin que el cargo emita otra.
      const respuesta =
        err instanceof HttpException
          ? (err.getResponse() as { comprobante?: { id?: unknown } } | string)
          : null;
      const rechazado =
        respuesta && typeof respuesta === 'object'
          ? respuesta.comprobante?.id
          : undefined;
      if (typeof rechazado === 'string') {
        await this.agregarComprobantePrevio(cargoId, {
          comprobanteId: rechazado,
          tipo: null,
          numero: null,
          total: importe,
          moneda: 'ARS',
          ambiente: null,
        });
      }
      throw err;
    }
    const c = await this.comprobanteDelFacturador(comprobanteId, email);
    const previo = comprobantePrevioDe(c);
    await this.agregarComprobantePrevio(cargoId, previo);
    return previo;
  }

  /**
   * Adjunta a un cargo de cliente un comprobante emitido afuera, sin cobro de por medio. Queda en el
   * cargo como su factura: el cargo queda fijo y el cobro que se impute después no emite otra.
   * Mismo archivo otra vez (un reintento): no se duplica.
   */
  async adjuntarComprobanteACargo(cargoId: string, valor: unknown) {
    const cargo = await this.movimientos.findOneBy({ id: cargoId });
    if (!cargo) throw new NotFoundException('Cargo no encontrado.');
    if (cargo.tipo !== 'cargo' || cargo.side !== 'cliente') {
      throw new BadRequestException(
        'El comprobante adjunto es para los cargos de clientes.',
      );
    }
    const adjunto = await this.adjuntoDe(valor, cargo.clientId);
    if (!adjunto) throw new BadRequestException('Adjuntá el comprobante.');
    const previos = cargo.comprobantesPrevios ?? [];
    const yaEsta = previos.find((p) => p.adjuntoPath === adjunto.path);
    if (yaEsta) return yaEsta;
    if (previos.length) {
      throw new ConflictException('Este cargo ya tiene su comprobante.');
    }
    if (
      await this.imputaciones.existsBy({ cargoId, reversedAt: IsNull() })
    ) {
      throw new ConflictException(
        'Este cargo ya tiene cobros imputados: el comprobante se adjunta al imputar.',
      );
    }
    // Cubre lo que hoy tiene el cargo, en su moneda.
    const previo: CcComprobantePrevio = {
      comprobanteId: `adjunto-${randomUUID()}`,
      tipo: adjunto.tipo,
      numero: adjunto.numero,
      total: Number(cargo.amount),
      moneda: cargo.currency,
      ambiente: null,
      // Emitido afuera: no se sabe cuándo, cuenta desde el día que se carga.
      fecha: hoyArgentina(),
      adjuntoPath: adjunto.path,
      adjuntoNombre: adjunto.nombre,
    };
    await this.agregarComprobantePrevio(cargoId, previo);
    return previo;
  }

  private async adjuntoDelCargo(cargoId: string, comprobanteId: string) {
    const cargo = await this.movimientos.findOneBy({ id: cargoId });
    const previo = cargo?.comprobantesPrevios?.find(
      (p) => p.comprobanteId === comprobanteId && p.adjuntoPath,
    );
    if (!cargo || !previo) {
      throw new NotFoundException('Ese cargo no tiene ese comprobante adjunto.');
    }
    return { cargo, previo };
  }

  async archivoAdjuntoDeCargo(cargoId: string, comprobanteId: string) {
    const { previo } = await this.adjuntoDelCargo(cargoId, comprobanteId);
    const [buffer] = await getStorage(this.firebaseApp)
      .bucket()
      .file(previo.adjuntoPath!)
      .download();
    return {
      buffer,
      tipo:
        TIPO_POR_EXTENSION[previo.adjuntoPath!.split('.').pop() ?? ''] ??
        'application/octet-stream',
    };
  }

  /** Quita un adjunto cargado por error. No anula nada: fue emitido afuera. El cargo vuelve a poder emitir. */
  async quitarAdjuntoDeCargo(cargoId: string, comprobanteId: string) {
    const { cargo } = await this.adjuntoDelCargo(cargoId, comprobanteId);
    const resto = (cargo.comprobantesPrevios ?? []).filter(
      (p) => p.comprobanteId !== comprobanteId,
    );
    await this.movimientos.update(
      { id: cargoId },
      { comprobantesPrevios: resto.length ? resto : null },
    );
  }

  /** Suma la factura al cargo; si ya estaba (un reintento con la misma clave), la actualiza. */
  private async agregarComprobantePrevio(
    cargoId: string,
    previo: CcComprobantePrevio,
  ) {
    const cargo = await this.movimientos.findOneByOrFail({ id: cargoId });
    const otros = (cargo.comprobantesPrevios ?? []).filter(
      (p) => p.comprobanteId !== previo.comprobanteId,
    );
    await this.movimientos.update(
      { id: cargoId },
      {
        comprobantesPrevios: [...otros, previo],
        comprobanteRevisadoAt: cargo.comprobanteRevisadoAt ?? new Date(),
      },
    );
  }

  // ── Comprobante adjunto ──────────────────────────────────────────────────

  /**
   * Guarda el archivo y devuelve lo que se pudo leer de él. Una imagen o un PDF escaneado no se
   * leen: el número se carga a mano. El archivo queda fuera de la imputación hasta guardarla.
   */
  async subirComprobante(file: Express.Multer.File | undefined) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Adjuntá el archivo del comprobante.');
    }
    const tipo = tipoDeArchivo(file.buffer);
    if (!tipo) {
      throw new BadRequestException(
        'El comprobante tiene que ser PDF, PNG o JPG.',
      );
    }
    const detectado =
      tipo.extension === 'pdf'
        ? detectarComprobante(await textoDePdf(file.buffer))
        : { numero: null, tipo: null };
    const path = `${CARPETA_ADJUNTOS}/${randomUUID()}.${tipo.extension}`;
    // Sin token de descarga: el archivo no tiene URL pública.
    await getStorage(this.firebaseApp)
      .bucket()
      .file(path)
      .save(file.buffer, { contentType: tipo.contentType });
    return {
      path,
      // multer entrega el nombre en latin1.
      nombre: Buffer.from(file.originalname, 'latin1').toString('utf8'),
      ...detectado,
    };
  }

  /** El adjunto de un cobro, validado. Un mismo número no puede estar en la cuenta de otro cliente. */
  private async adjuntoDe(valor: unknown, clienteId: string | null) {
    const adjunto = adjuntoValido(valor);
    if (!adjunto) return null;
    const mismoNumero = (
      await this.imputaciones.findBy({
        comprobanteNumero: adjunto.numero,
        reversedAt: IsNull(),
      })
    ).filter(
      (i) =>
        !i.comprobanteTipo ||
        !adjunto.tipo ||
        i.comprobanteTipo === adjunto.tipo,
    );
    if (mismoNumero.length) {
      const cargos = await this.movimientos.findBy({
        id: In(mismoNumero.map((i) => i.cargoId)),
      });
      if (cargos.some((c) => c.clientId !== clienteId)) {
        throw new ConflictException(
          `El comprobante ${adjunto.numero} ya está cargado en la cuenta de otro cliente.`,
        );
      }
    }
    return adjunto;
  }

  async archivoAdjunto(id: string) {
    const i = await this.cargarImputacion(id);
    if (!i.adjuntoPath) {
      throw new NotFoundException(
        'Esa imputación no tiene comprobante adjunto.',
      );
    }
    const [buffer] = await getStorage(this.firebaseApp)
      .bucket()
      .file(i.adjuntoPath)
      .download();
    return {
      buffer,
      tipo:
        TIPO_POR_EXTENSION[i.adjuntoPath.split('.').pop() ?? ''] ??
        'application/octet-stream',
    };
  }

  async imputar(
    dto: DatosImputacion,
    clave: string,
    email?: string,
    /** Ya validado contra lo que se imputa (lo pasa `crearMovimiento`). */
    reciboYaValidado?: CcReciboEditado,
  ) {
    const previa = await this.imputaciones.findOneBy({ idempotencyKey: clave });
    if (previa) return this.emitirSiFalta(previa, email);
    if (typeof dto?.pagoId !== 'string' || typeof dto?.cargoId !== 'string') {
      throw new BadRequestException('Elegí el pago y el cargo.');
    }
    const pagoId = dto.pagoId;
    const cargoId = dto.cargoId;
    const importe =
      dto.importe === undefined || dto.importe === null || dto.importe === ''
        ? undefined
        : importeValido(dto.importe);
    const fechaEmision = dto.fechaEmision
      ? fechaValida(dto.fechaEmision, 'La fecha de emisión')
      : hoyArgentina();

    // Si antes de emitir no se pudo ver en el Facturador si el mes ya tiene factura, no se factura.
    let revisionFallida = false;
    const cargoInicial = await this.movimientos.findOneBy({ id: cargoId });
    if (!cargoInicial) throw new NotFoundException('Cargo no encontrado.');
    if (dto.adjunto && cargoInicial.side !== 'cliente') {
      throw new BadRequestException(
        'El comprobante adjunto es para los cobros a clientes.',
      );
    }
    const adjunto = await this.adjuntoDe(dto.adjunto, cargoInicial.clientId);
    const destinatario = await this.destinatarioDe(
      cargoInicial,
      dto.cuentaFacturacionId,
    );
    // El TC del mes pudo haberse fijado recién: el cargo tiene que estar al día antes de imputar.
    if (cargoInicial.origen === 'mes') {
      const { mesInicio } = await this.obtenerConfig();
      if (mesInicio) {
        await this.generarCargos(
          cargoInicial.side,
          (cargoInicial.clientId ?? cargoInicial.collaboratorId)!,
          mesInicio,
        );
      }
      revisionFallida = !(await this.revisarComprobantes(
        [cargoInicial],
        email,
        true,
      ));
    }
    // Recibo editado en la vista previa: tiene que sumar justo lo que se va a imputar.
    const reciboEditado =
      dto.recibo === undefined || dto.recibo === null
        ? (reciboYaValidado ?? null)
        : (this.recibosEditados(await this.planExistente(dto), [
            { ...(dto.recibo as object), cargoId },
          ]).get(cargoId) ?? null);

    const emitirPedido = dto.emitir !== false;
    const tcPedido = tcOpcional(dto.tipoCambio);

    const imputacion = await this.movimientos.manager.transaction(
      async (tx) => {
        // Bloqueo en orden fijo: dos imputaciones a la vez no se pasan del saldo ni se trancan.
        const filas = await tx.find(CcMovementEntity, {
          where: { id: In([pagoId, cargoId]) },
          order: { id: 'ASC' },
          lock: { mode: 'pessimistic_write' },
        });
        const pago = filas.find((m) => m.id === pagoId);
        const cargo = filas.find((m) => m.id === cargoId);
        if (!pago || !cargo) {
          throw new NotFoundException('Pago o cargo no encontrado.');
        }
        if (pago.tipo !== 'pago' || cargo.tipo !== 'cargo') {
          throw new BadRequestException('Se imputa un pago a un cargo.');
        }
        if (
          pago.side !== cargo.side ||
          pago.clientId !== cargo.clientId ||
          pago.collaboratorId !== cargo.collaboratorId
        ) {
          throw new BadRequestException(
            'El pago y el cargo son de cuentas distintas.',
          );
        }

        const delPago = await tx.find(CcImputationEntity, {
          where: { pagoId },
        });
        const delCargo = await tx.find(CcImputationEntity, {
          where: { cargoId },
        });
        const creditos = await tx.find(CcMovementEntity, {
          where: { parentId: cargoId, tipo: 'credito' },
        });
        const vigente = (i: CcImputationEntity) => !i.reversedAt;
        const disponiblePago = redondear(
          Number(pago.amount) -
            delPago
              .filter(vigente)
              .reduce((t, i) => t + Number(i.paymentAmount), 0),
        );
        const pendienteCargo = redondear(
          Number(cargo.amount) -
            creditos.reduce((t, c) => t + Number(c.amount), 0) -
            delCargo.filter(vigente).reduce((t, i) => t + Number(i.amount), 0),
        );

        // Hace falta TC si pago y cargo difieren, o para pasar a pesos una factura de un pago en USD.
        // Con su factura previa, el cargo no suma otro comprobante, tampoco uno adjunto.
        const adjuntoDelCargo = cargo.comprobantesPrevios?.length
          ? null
          : adjunto;
        const documento = adjuntoDelCargo
          ? ('adjunto' as const)
          : await this.documentoDe(
              cargo,
              emitirPedido && !adjunto && pago.origen !== 'saldo_inicial',
              email,
              undefined,
              destinatario?.cuentaId,
              revisionFallida,
            );
        const requiereTc =
          pago.currency !== cargo.currency ||
          (documento === 'factura' && pago.currency === 'USD');
        const tc = requiereTc
          ? (tcPedido ?? (await this.tcUtil(this.mesDelTc(cargo, pago.date))))
          : tcPedido;

        const calculo = calcularImputacion({
          importe,
          pendienteCargo,
          disponiblePago,
          monedaCargo: cargo.currency,
          monedaPago: pago.currency,
          tc,
        });
        if (!calculo) {
          throw new BadRequestException(
            disponiblePago <= EPS
              ? 'El pago ya está imputado por completo.'
              : 'El cargo ya está cancelado.',
          );
        }
        return tx.save(
          tx.create(CcImputationEntity, {
            pagoId,
            cargoId,
            amount: calculo.importeCargo.toFixed(2),
            paymentAmount: calculo.importePago.toFixed(2),
            exchangeRate: tc != null ? tc.toFixed(4) : null,
            documento,
            // Un adjunto ya está emitido: no pasa por emitirSiFalta, y deshacerlo no anula nada.
            comprobanteEstado: adjuntoDelCargo
              ? 'EMITIDO'
              : documento
                ? 'PENDIENTE'
                : null,
            comprobanteTipo: adjuntoDelCargo?.tipo ?? null,
            comprobanteNumero: adjuntoDelCargo?.numero ?? null,
            adjuntoPath: adjuntoDelCargo?.path ?? null,
            adjuntoNombre: adjuntoDelCargo?.nombre ?? null,
            destinatario:
              documento === 'factura' || documento === 'recibo'
                ? destinatario
                : null,
            reciboEditado: documento === 'recibo' ? reciboEditado : null,
            fechaEmision: documento ? fechaEmision : null,
            idempotencyKey: clave,
            createdBy: email ?? null,
          }),
        );
      },
    );

    return this.emitirSiFalta(imputacion, email);
  }

  /** Qué comprobante corresponde al imputar este cargo (null: ninguno). */
  private async documentoDe(
    cargo: CcMovementEntity,
    emitir: boolean,
    email?: string,
    /** Lo que se eligió emitir a un cliente; sin elegir, el que tiene configurado. */
    elegido?: 'factura' | 'recibo',
    /** Otra cuenta del cliente a la que se emite; sin valor, la principal. */
    cuentaId?: string | null,
    /** No se pudo consultar recién al Facturador si el mes ya tiene factura. */
    revisionFallida = false,
  ) {
    if (!emitir) return null;
    if (cargo.side === 'colaborador') return 'recibo' as const;
    // Ya tiene su factura: el cobro se imputa sin emitir otra, y deshacerlo no la anula.
    if (cargo.comprobantesPrevios?.length) return null;
    const entidad = await this.clientes.findOneByOrFail({
      id: cargo.clientId!,
    });
    const datos = datosCliente(entidad);
    const documento = elegido ?? datos.documento;
    // Sin saber si ya se facturó no se emite: podría salir una factura repetida.
    if (
      documento === 'factura' &&
      cargo.origen === 'mes' &&
      (revisionFallida || !cargo.comprobanteRevisadoAt)
    ) {
      throw new ServiceUnavailableException(
        'No se pudo consultar el Facturador para ver si este mes ya tiene factura. Probá de nuevo en un momento.',
      );
    }
    if (documento === 'factura') {
      await this.facturacion.exigirAltaEnFacturador(
        this.facturacion.cuentaOError(entidad, cuentaId),
        email,
      );
    }
    return documento;
  }

  /** A nombre de qué otra cuenta del cliente se emite (null: la principal). Error si no existe. */
  private async destinatarioDe(
    cargo: CcMovementEntity,
    cuentaId: unknown,
  ): Promise<CcDestinatario | null> {
    if (cuentaId === undefined || cuentaId === null || cuentaId === '') {
      return null;
    }
    if (cargo.side !== 'cliente') {
      throw new BadRequestException(
        'Elegir a qué cuenta se factura es para los cobros a clientes.',
      );
    }
    const entidad = await this.clientes.findOneByOrFail({
      id: cargo.clientId!,
    });
    const c = this.facturacion.cuentaOError(entidad, cuentaId);
    if (!c.cuentaId) return null;
    return {
      cuentaId: c.cuentaId,
      razonSocial: c.razonSocial,
      cuit: c.cuit,
      domicilio: c.domicilio,
    };
  }

  // ── Emitir el comprobante ────────────────────────────────────────────────

  /**
   * La imputación ya está guardada: si ARCA o el Facturador fallan, queda con el error a la vista
   * y se reintenta sin volver a imputar. La clave es fija por imputación e intento, así un
   * reintento no factura dos veces.
   */
  private async emitirSiFalta(i: CcImputationEntity, email?: string) {
    if (
      i.comprobanteEstado !== 'PENDIENTE' &&
      i.comprobanteEstado !== 'ERROR'
    ) {
      await this.cobrosDelCargo(i.cargoId, email);
      return this.presentarImputacion(i);
    }
    const [cargo, pago] = await Promise.all([
      this.movimientos.findOneByOrFail({ id: i.cargoId }),
      this.movimientos.findOneByOrFail({ id: i.pagoId }),
    ]);
    try {
      if (i.documento === 'factura') {
        await this.emitirFactura(i, cargo, pago, email);
      } else {
        await this.emitirRecibo(i, cargo, pago, email);
      }
      i.comprobanteError = null;
    } catch (err) {
      this.anotarError(i, err);
    }
    await this.imputaciones.save(i);
    await this.cobrosDelCargo(i.cargoId, email);
    return this.presentarImputacion(i);
  }

  /** Después de imputar o deshacer: el cobro del cliente va (o se anula) en el Facturador. */
  private async cobrosDelCargo(cargoId: string, email?: string) {
    const cargo = await this.movimientos.findOneBy({ id: cargoId });
    if (cargo?.side === 'cliente' && cargo.clientId) {
      await this.cobrosAlFacturador(cargo.clientId, email, true);
    }
  }

  private readonly cobrosRevisadosEn = new Map<string, number>();

  /**
   * Los cobros del cliente llegan al Facturador como recibos que cancelan sus facturas, y los que
   * se deshicieron se anulan ahí. Al abrir la cuenta se revisa cada tanto; al imputar o deshacer,
   * en el momento. Si el Facturador no responde no corta nada: se reintenta la próxima vez.
   */
  private async cobrosAlFacturador(
    clienteId: string,
    email?: string,
    forzar = false,
  ): Promise<void> {
    const ahora = Date.now();
    if (!forzar && !toca(this.cobrosRevisadosEn.get(clienteId), ahora)) return;
    try {
      const cargos = await this.movimientos.findBy({
        side: 'cliente',
        clientId: clienteId,
        tipo: 'cargo',
      });
      const imputaciones = cargos.length
        ? await this.imputaciones.findBy({
            cargoId: In(cargos.map((c) => c.id)),
          })
        : [];
      const candidatas = imputaciones.filter(
        (i) => !i.reciboDe && i.createdAt >= COBROS_AL_FACTURADOR_DESDE,
      );
      if (candidatas.length) {
        const existentes = await this.facturacion.cobrosPorReferencia(
          candidatas.map((i) => referenciaCobro(i.id)),
          email,
        );
        const { registrar, anular } = cobrosAConciliar(candidatas, existentes);
        const pagos = new Map(
          (
            await this.movimientos.findBy({
              id: In([...new Set(imputaciones.map((i) => i.pagoId))]),
            })
          ).map((p) => [p.id, p]),
        );
        const porCargo = new Map(cargos.map((c) => [c.id, c]));
        for (const i of registrar) {
          const cargo = porCargo.get(i.cargoId);
          const pago = pagos.get(i.pagoId);
          if (!cargo || !pago) continue;
          const facturas = facturasDelCobro(i, cargo);
          const cobro = cobroParaFacturador(
            i,
            pago,
            cargo,
            facturas,
            facturas.length && !i.documento
              ? canceladoAntes(
                  i,
                  imputaciones,
                  (id) => pagos.get(id)?.currency,
                  facturas[0].moneda,
                  tipoDeCambio(
                    { exchangeRate: null },
                    { currency: cargo.currency },
                    cargo,
                    facturas,
                  ),
                )
              : 0,
          );
          if (cobro) {
            await this.facturacion
              .registrarCobro(cobro, email)
              .catch((err: Error) => this.avisoCobro(i.id, err));
          }
        }
        for (const i of anular) {
          await this.facturacion
            .anularCobro(
              referenciaCobro(i.id),
              i.reversalReason ?? 'Se deshizo el cobro en la cuenta corriente.',
              email,
            )
            .catch((err: Error) => this.avisoCobro(i.id, err));
        }
      }
    } catch (err) {
      this.avisoCobro(null, err as Error);
    } finally {
      this.cobrosRevisadosEn.set(clienteId, ahora);
    }
  }

  private avisoCobro(imputacionId: string | null, err: Error) {
    this.logger.warn(
      `No se pudo pasar al Facturador el cobro${imputacionId ? ` de la imputación ${imputacionId}` : ''}: ${err.message}`,
    );
  }

  private anotarError(i: CcImputationEntity, err: unknown) {
    const respuesta =
      err instanceof HttpException
        ? (err.getResponse() as { comprobante?: { id?: unknown } } | string)
        : null;
    const rechazado =
      respuesta && typeof respuesta === 'object'
        ? respuesta.comprobante?.id
        : undefined;
    i.comprobanteError = (err as Error).message.slice(0, 1000);
    if (typeof rechazado === 'string') {
      // ARCA lo rechazó: el comprobante existe, se corrige y se reintenta desde su detalle.
      i.comprobanteId = rechazado;
      i.comprobanteEstado = 'RECHAZADO';
      return;
    }
    i.comprobanteEstado = 'ERROR';
    // Un 4xx es definitivo: el próximo intento necesita otra clave. Un corte o un 5xx no dicen
    // si se emitió: se reusa la misma para que el Facturador devuelva el resultado.
    const status = err instanceof HttpException ? err.getStatus() : 0;
    if (status >= 400 && status < 500) i.intento += 1;
    this.logger.warn(`No se pudo emitir ${i.id}: ${i.comprobanteError}`);
  }

  private conceptoParcial(cargo: CcMovementEntity) {
    return `Pago a cuenta - ${cargo.concept}`;
  }

  private cancelaEntero(i: CcImputationEntity, cargo: CcMovementEntity) {
    return Math.abs(Number(i.amount) - Number(cargo.amount)) <= EPS;
  }

  private async emitirFactura(
    i: CcImputationEntity,
    cargo: CcMovementEntity,
    pago: CcMovementEntity,
    email?: string,
  ) {
    const totalArs =
      pago.currency === 'ARS'
        ? Number(i.paymentAmount)
        : convertir(
            Number(i.paymentAmount),
            'USD',
            'ARS',
            Number(i.exchangeRate),
          );
    const { puntoVentaId, conIva } = await this.facturacion.datosEmision(email);
    const lineas = lineasDelComprobante(
      cargo.detail?.lineas ?? [],
      totalArs,
      this.cancelaEntero(i, cargo),
      this.conceptoParcial(cargo),
    );
    const fechaEmision = i.fechaEmision ?? hoyArgentina();
    const periodo = rangoMes(cargo.month ?? fechaEmision.slice(0, 7));
    const creado = await this.facturacion.crearYEmitir(
      {
        clienteTrackerId: cargo.clientId,
        // Si se eligió otra cuenta del cliente, la factura sale a su nombre (también al reintentar).
        cuentaFacturacionId: i.destinatario?.cuentaId ?? null,
        puntoVentaId,
        concepto: 'SERVICIOS',
        moneda: 'ARS',
        fechaEmision,
        fechaServicioDesde: periodo.desde,
        fechaServicioHasta: periodo.hasta,
        fechaVtoPago: sumarDias(fechaEmision, DIAS_VENCIMIENTO),
        lineas: lineas.map((l) => ({
          descripcion: l.descripcion,
          cantidad: '1',
          unidad: 'SERVICIO',
          // El total del comprobante tiene que dar lo cobrado, con o sin IVA.
          precioUnitario: netoDeTotal(l.importe, conIva).toFixed(2),
          alicuotaIva: '21',
        })),
      },
      `cc-${i.id}-${i.intento}`,
      email,
    );
    this.anotarComprobante(i, creado);
  }

  private anotarComprobante(i: CcImputationEntity, c: ComprobanteConNumero) {
    i.comprobanteId = c.id;
    i.comprobanteEstado = c.estado;
    i.comprobanteTipo = c.tipo ?? i.comprobanteTipo;
    i.comprobanteNumero =
      c.numero != null
        ? numeroDeComprobante(c.puntoVenta, c.numero)
        : i.comprobanteNumero;
  }

  private async emitirRecibo(
    i: CcImputationEntity,
    cargo: CcMovementEntity,
    pago: CcMovementEntity,
    email?: string,
  ) {
    if (cargo.side === 'cliente') {
      const fecha = i.fechaEmision ?? hoyArgentina();
      await this.facturacion.registrarRecibo(
        cargo.clientId!,
        cargo.month ?? fecha.slice(0, 7),
        fecha,
        pago.currency,
        Number(i.paymentAmount).toFixed(2),
        email,
      );
    }
    i.comprobanteEstado = 'EMITIDO';
    i.comprobanteTipo = 'RECIBO';
  }

  private async cargarImputacion(id: string) {
    const i = await this.imputaciones.findOneBy({ id });
    if (!i) throw new NotFoundException('Imputación no encontrada.');
    return i;
  }

  /** Reintenta un comprobante que no se pudo emitir. */
  async reintentar(id: string, email?: string) {
    const i = await this.cargarImputacion(id);
    if (i.reversedAt) {
      throw new ConflictException('La imputación ya se deshizo.');
    }
    return this.emitirSiFalta(i, email);
  }

  /**
   * Le da comprobante a una imputación que se hizo sin él: lo emite (a un cliente, factura o
   * recibo, el que se elija; por defecto el de la cuenta, igual que al imputar) o adjunta uno
   * emitido afuera. Sigue siendo el comprobante de ese cobro, así que un recibo emitido acá también
   * baja el saldo. Si la emisión falla, queda con el error a la vista y se reintenta como siempre.
   */
  async comprobanteDeImputacion(
    id: string,
    dto: {
      fechaEmision?: unknown;
      adjunto?: unknown;
      documento?: unknown;
      cuentaFacturacionId?: unknown;
    },
    email?: string,
  ) {
    if (
      dto.documento !== undefined &&
      dto.documento !== null &&
      dto.documento !== 'factura' &&
      dto.documento !== 'recibo'
    ) {
      throw new BadRequestException(
        'El comprobante a emitir tiene que ser factura o recibo.',
      );
    }
    const elegido = (dto.documento ?? undefined) as
      | 'factura'
      | 'recibo'
      | undefined;
    const i = await this.cargarImputacion(id);
    if (i.reversedAt) {
      throw new ConflictException('La imputación ya se deshizo.');
    }
    // Un reintento de la misma emisión: devuelve o termina lo que ya se pidió.
    if (i.documento) {
      if (dto.adjunto === undefined) return this.emitirSiFalta(i, email);
      throw new ConflictException('Esta imputación ya tiene su comprobante.');
    }
    if (i.reciboDe) {
      throw new ConflictException(
        'Es un adicional: sale en el recibo del pago al que pertenece.',
      );
    }
    const [cargoInicial, pago] = await Promise.all([
      this.movimientos.findOneByOrFail({ id: i.cargoId }),
      this.movimientos.findOneByOrFail({ id: i.pagoId }),
    ]);
    // Igual que al imputar: antes de emitir, ver si el mes ya se facturó por fuera.
    const revisionFallida =
      cargoInicial.origen === 'mes' &&
      cargoInicial.side === 'cliente' &&
      !(await this.revisarComprobantes([cargoInicial], email, true));
    const cargo = await this.movimientos.findOneByOrFail({ id: i.cargoId });
    if (cargo.comprobantesPrevios?.length) {
      throw new ConflictException(
        'Este cargo ya tiene su factura: el cobro no lleva otra.',
      );
    }

    if (dto.adjunto !== undefined) {
      if (cargo.side !== 'cliente') {
        throw new BadRequestException(
          'El comprobante adjunto es para los cobros a clientes.',
        );
      }
      const adjunto = await this.adjuntoDe(dto.adjunto, cargo.clientId);
      if (!adjunto) throw new BadRequestException('Adjuntá el comprobante.');
      i.documento = 'adjunto';
      i.comprobanteEstado = 'EMITIDO';
      i.comprobanteTipo = adjunto.tipo;
      i.comprobanteNumero = adjunto.numero;
      i.adjuntoPath = adjunto.path;
      i.adjuntoNombre = adjunto.nombre;
      i.fechaEmision = hoyArgentina();
      i.comprobanteError = null;
      await this.imputaciones.save(i);
      return this.presentarImputacion(i);
    }

    if (pago.origen === 'saldo_inicial') {
      throw new BadRequestException(
        'Un saldo inicial no lleva comprobante: ya se emitió antes de la cuenta.',
      );
    }
    if (elegido === 'factura' && cargo.side !== 'cliente') {
      throw new BadRequestException(
        'A un colaborador se le emite recibo, no factura.',
      );
    }
    const destinatario = await this.destinatarioDe(
      cargo,
      dto.cuentaFacturacionId,
    );
    const documento = await this.documentoDe(
      cargo,
      true,
      email,
      elegido,
      destinatario?.cuentaId,
      revisionFallida,
    );
    if (!documento) {
      throw new BadRequestException(
        'A esta cuenta no se le emite comprobante.',
      );
    }
    // La factura va en pesos: un cobro en dólares necesita su TC, el mismo que usaría al imputar.
    if (
      documento === 'factura' &&
      pago.currency === 'USD' &&
      !(Number(i.exchangeRate) > 0)
    ) {
      i.exchangeRate = (await this.tcUtil(this.mesDelTc(cargo, pago.date))).toFixed(4);
    }
    i.documento = documento;
    i.destinatario = destinatario;
    i.comprobanteEstado = 'PENDIENTE';
    i.fechaEmision = dto.fechaEmision
      ? fechaValida(dto.fechaEmision, 'La fecha de emisión')
      : hoyArgentina();
    await this.imputaciones.save(i);
    return this.emitirSiFalta(i, email);
  }

  /** Trae el estado real del Facturador (por si se verificó, corrigió o anuló desde su detalle). */
  async sincronizar(id: string, email?: string) {
    const i = await this.cargarImputacion(id);
    if (!i.comprobanteId) return this.presentarImputacion(i);
    const c = await this.facturador.pedir<
      ComprobanteConNumero & {
        notas?: Array<{ estado: string }>;
      }
    >('GET', `/comprobantes/${encodeURIComponent(i.comprobanteId)}`, { email });
    this.anotarComprobante(i, c);
    if (c.estado === 'EMITIDO') i.comprobanteError = null;
    const anulada =
      c.estado === 'ANULADO' ||
      (c.notas ?? []).some((n) => n.estado === 'EMITIDO');
    if (anulada && !i.reversedAt) {
      i.reversedAt = new Date();
      i.reversalReason = 'Anulada con nota de crédito desde el comprobante.';
    }
    await this.imputaciones.save(i);
    return this.presentarImputacion(i);
  }

  /**
   * Deshacer: una factura emitida no se puede borrar, se anula con nota de crédito. Si la nota no
   * sale, la imputación queda como estaba. La fila no se borra: es el rastro de lo emitido.
   */
  async deshacer(id: string, motivo: unknown, email?: string) {
    const i = await this.cargarImputacion(id);
    if (i.reversedAt) return this.presentarImputacion(i);
    if (
      i.comprobanteEstado === 'PENDIENTE_VERIFICACION' ||
      i.comprobanteEstado === 'EMITIENDO'
    ) {
      throw new ConflictException(
        'El comprobante todavía se está emitiendo: verificalo antes de deshacer.',
      );
    }
    if (
      i.documento === 'factura' &&
      i.comprobanteId &&
      i.comprobanteEstado === 'EMITIDO'
    ) {
      const nota = await this.facturacion.anular(
        i.comprobanteId,
        motivo,
        `cc-nc-${i.id}`,
        email,
      );
      if (nota.estado !== 'EMITIDO') {
        throw new ConflictException(
          `La nota de crédito quedó en estado ${nota.estado}: revisala antes de deshacer.`,
        );
      }
    }
    i.reversedAt = new Date();
    i.reversalReason =
      typeof motivo === 'string' && motivo.trim()
        ? motivo.trim().slice(0, 500)
        : null;
    await this.imputaciones.save(i);
    await this.eliminarAdicionales(i.id);
    await this.cobrosDelCargo(i.cargoId, email);
    return this.presentarImputacion(i);
  }

  /** Deshacer un recibo saca también sus adicionales: solo existían por ese recibo. */
  private async eliminarAdicionales(reciboId: string) {
    const adicionales = await this.imputaciones.findBy({ reciboDe: reciboId });
    if (!adicionales.length) return;
    await this.imputaciones.delete({ id: In(adicionales.map((a) => a.id)) });
    await this.movimientos.delete({
      id: In(adicionales.map((a) => a.cargoId)),
      origen: 'manual',
    });
  }

  // ── Recibos ──────────────────────────────────────────────────────────────

  private fechaTexto(ymd: string) {
    const [a, m, d] = ymd.split('-');
    return `${d}/${m}/${a}`;
  }

  private montoTexto(n: number, moneda: CcMoneda) {
    return `$ ${n.toLocaleString('es-AR', {
      minimumFractionDigits: moneda === 'ARS' ? 0 : 2,
      maximumFractionDigits: moneda === 'ARS' ? 0 : 2,
    })}`;
  }

  /** Lo que se imprime en el recibo de un colaborador. */
  private dtoReciboColaborador(d: {
    fecha: string;
    mes: string;
    nombre: string;
    medioPago: string;
    moneda: CcMoneda;
    lineas: CcLineaRecibo[];
  }): GenerateCollaboratorReceiptDto {
    return {
      date: this.fechaTexto(d.fecha),
      fullName: d.nombre,
      monthYear: nombreMes(d.mes),
      paymentMethod: d.medioPago,
      items: d.lineas.map((l) => ({
        // En el recibo la cantidad va en su propia columna, no en la descripción.
        description: l.descripcion,
        quantity: l.cantidad,
        amount: this.montoTexto(l.importe, d.moneda),
      })),
      total: this.montoTexto(sumaDeLineas(d.lineas), d.moneda),
      currency: d.moneda,
    };
  }

  /** El recibo de un cliente lo arma el Facturador, con sus datos (o los de la otra cuenta). */
  private async pdfReciboCliente(
    d: {
      clienteId: string;
      mes: string | null;
      moneda: CcMoneda;
      fecha: string;
      lineas: CcLineaRecibo[];
      destinatario: CcDestinatario | null;
    },
    email?: string,
  ) {
    const { pdf } = await this.facturacion.reciboPdf(
      {
        clienteTrackerId: d.clienteId,
        mes: d.mes ?? undefined,
        moneda: d.moneda,
        fecha: d.fecha,
        lineas: d.lineas.map((l) => ({
          descripcion: l.cantidad
            ? `${l.descripcion} (${l.cantidad})`
            : l.descripcion,
          cantidad: 1,
          unidad: 'SERVICIO',
          precioUnitario: l.importe,
        })),
      },
      email,
      // Se pudo elegir recibo para un cliente al que se le factura: el recibo ya existe.
      true,
      d.destinatario,
    );
    return { buffer: pdf.buffer, tipo: pdf.tipo };
  }

  /** Mismo recibo que arma la pantalla de Colaboradores, con lo que se imputó (o lo editado). */
  private async datosReciboColaborador(i: CcImputationEntity): Promise<{
    dto: GenerateCollaboratorReceiptDto;
    colaborador: CollaboratorEntity;
  }> {
    const [cargo, pago] = await Promise.all([
      this.movimientos.findOneByOrFail({ id: i.cargoId }),
      this.movimientos.findOneByOrFail({ id: i.pagoId }),
    ]);
    const colaborador = await this.colaboradores.findOneByOrFail({
      id: cargo.collaboratorId!,
    });
    const fecha = i.fechaEmision ?? hoyArgentina();
    const adicionales = await this.imputaciones.findBy({
      reciboDe: i.id,
      reversedAt: IsNull(),
    });
    const cargosAdicionales = adicionales.length
      ? await this.movimientos.findBy({
          id: In(adicionales.map((a) => a.cargoId)),
        })
      : [];
    const lineas = lineasDelRecibo(
      cargo.detail?.lineas ?? [],
      Number(i.paymentAmount),
      this.cancelaEntero(i, cargo),
      this.conceptoParcial(cargo),
      adicionales.map((a) => ({
        descripcion:
          cargosAdicionales.find((c) => c.id === a.cargoId)?.concept ?? '',
        importe: Number(a.paymentAmount),
      })),
    );
    const editado = reciboEditadoQueSeImprime(
      i.reciboEditado,
      sumaDeLineas(lineas),
    );
    const medioPago = pago.paymentMethod ?? colaborador.paymentMethod ?? '';
    return {
      colaborador,
      dto: this.dtoReciboColaborador({
        fecha,
        mes: cargo.month ?? fecha.slice(0, 7),
        nombre: editado?.nombre ?? colaborador.name,
        medioPago: editado?.medioPago ?? medioPago,
        moneda: pago.currency,
        lineas: editado?.lineas ?? lineas,
      }),
    };
  }

  async pdfRecibo(id: string, email?: string) {
    const i = await this.cargarImputacion(id);
    if (i.documento !== 'recibo') {
      throw new BadRequestException('Esa imputación no tiene recibo.');
    }
    const cargo = await this.movimientos.findOneByOrFail({ id: i.cargoId });
    if (cargo.side === 'colaborador') {
      const { dto } = await this.datosReciboColaborador(i);
      return {
        buffer: await this.recibosColaborador.generate(dto),
        tipo: 'application/pdf',
      };
    }
    const pago = await this.movimientos.findOneByOrFail({ id: i.pagoId });
    const total = Number(i.paymentAmount);
    const lineas = lineasDelComprobante(
      cargo.detail?.lineas ?? [],
      total,
      this.cancelaEntero(i, cargo),
      this.conceptoParcial(cargo),
    ).map((l) => ({ ...l, cantidad: '' }));
    return this.pdfReciboCliente(
      {
        clienteId: cargo.clientId!,
        mes: cargo.month,
        moneda: pago.currency,
        fecha: i.fechaEmision ?? hoyArgentina(),
        lineas:
          reciboEditadoQueSeImprime(i.reciboEditado, total)?.lineas ?? lineas,
        destinatario: i.destinatario,
      },
      email,
    );
  }

  // ── Vista previa del recibo, antes de imputar ────────────────────────────

  /** Lo pendiente de un cargo, descontados créditos e imputaciones vigentes. */
  private async pendienteDe(cargo: CcMovementEntity) {
    const [imputadas, creditos] = await Promise.all([
      this.imputaciones.findBy({ cargoId: cargo.id, reversedAt: IsNull() }),
      this.movimientos.findBy({ parentId: cargo.id, tipo: 'credito' }),
    ]);
    return redondear(
      Number(cargo.amount) -
        creditos.reduce((t, c) => t + Number(c.amount), 0) -
        imputadas.reduce((t, i) => t + Number(i.amount), 0),
    );
  }

  /** Si al imputar este cargo sale un recibo. Espejo de `documentoDe`, sin sus errores. */
  private async saleRecibo(cargo: CcMovementEntity, emitir: boolean) {
    if (!emitir) return false;
    if (cargo.side === 'colaborador') return true;
    if (cargo.comprobantesPrevios?.length) return false;
    const entidad = await this.clientes.findOneByOrFail({
      id: cargo.clientId!,
    });
    return datosCliente(entidad).documento === 'recibo';
  }

  private async borrador(d: {
    cargo: CcMovementEntity | null;
    side: CcSide;
    cuentaId: string;
    moneda: CcMoneda;
    importePago: number;
    importeCargo: number;
    adicionales: AdicionalRecibo[];
    fecha: string;
    medioPago: string | null;
    cuentaFacturacionId: unknown;
  }): Promise<ReciboBorrador> {
    const cargo = d.cargo;
    const cancelaEntero =
      cargo !== null &&
      Math.abs(d.importeCargo - Number(cargo.amount)) <= EPS;
    const conceptoParcial = cargo ? this.conceptoParcial(cargo) : '';
    let lineas: CcLineaRecibo[];
    let nombre: string;
    if (d.side === 'colaborador') {
      lineas = cargo
        ? lineasDelRecibo(
            cargo.detail?.lineas ?? [],
            d.importePago,
            cancelaEntero,
            conceptoParcial,
            d.adicionales,
          )
        : // Pago solo por adicionales: el recibo son ellos.
          d.adicionales.map((a) => ({
            descripcion: a.descripcion,
            cantidad: '',
            importe: redondear(a.importe),
          }));
      const colaborador = await this.colaboradores.findOneByOrFail({
        id: d.cuentaId,
      });
      nombre = colaborador.name;
    } else {
      lineas = lineasDelComprobante(
        cargo!.detail?.lineas ?? [],
        d.importePago,
        cancelaEntero,
        conceptoParcial,
      ).map((l) => ({ ...l, cantidad: '' }));
      const destinatario = await this.destinatarioDe(
        cargo!,
        d.cuentaFacturacionId,
      );
      const entidad = await this.clientes.findOneByOrFail({ id: d.cuentaId });
      nombre = destinatario?.razonSocial ?? datosCliente(entidad).razonSocial;
    }
    return {
      cargoId: cargo?.id ?? null,
      concepto: cargo?.concept ?? 'Adicionales',
      side: d.side,
      moneda: d.moneda,
      fecha: d.fecha,
      periodo: nombreMes(cargo?.month ?? d.fecha.slice(0, 7)),
      nombre,
      medioPago: d.side === 'colaborador' ? (d.medioPago ?? '') : null,
      lineas,
      total: sumaDeLineas(lineas),
    };
  }

  /**
   * Los recibos que van a salir al imputar, sin guardar nada: los mismos importes que calcula
   * `crearMovimiento` (con `nuevo`) o `imputar` (con `existente`). Las facturas no entran.
   */
  async borradorDeRecibos(body: {
    nuevo?: DatosMovimiento;
    existente?: DatosImputacion;
  }): Promise<ReciboBorrador[]> {
    if (body?.existente) return this.planExistente(body.existente);
    if (body?.nuevo) return this.planNuevo(body.nuevo);
    throw new BadRequestException('Falta el pago a imputar.');
  }

  private async planNuevo(dto: DatosMovimiento): Promise<ReciboBorrador[]> {
    const { side, id } = this.validarCuenta(dto?.side, dto?.cuentaId);
    if (dto.tipo !== undefined && dto.tipo !== 'pago') return [];
    if (!monedaValida(dto.moneda)) {
      throw new BadRequestException('moneda debe ser USD o ARS.');
    }
    const importe = importeValido(dto.importe);
    const fecha = fechaValida(dto.fecha);
    const adicionales = adicionalesValidos(dto.adicionales);
    if (!adicionales) {
      throw new BadRequestException(
        'Cada adicional del recibo necesita descripción e importe mayor a cero.',
      );
    }
    const emitir =
      dto.emitir !== false && (dto.adjunto === undefined || dto.adjunto === null);
    if (!emitir) return [];
    const fechaEmision = dto.fechaEmision
      ? fechaValida(dto.fechaEmision, 'La fecha de emisión')
      : hoyArgentina();
    const tcPedido = tcOpcional(dto.tipoCambio);
    const cargoIds = Array.isArray(dto.imputarACargoIds)
      ? dto.imputarACargoIds.filter((x): x is string => typeof x === 'string')
      : [];
    const cargos = (
      cargoIds.length ? await this.movimientos.findBy({ id: In(cargoIds) }) : []
    )
      .filter(
        (c) =>
          c.tipo === 'cargo' &&
          c.side === side &&
          (side === 'cliente' ? c.clientId : c.collaboratorId) === id,
      )
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      );
    // Como `crearMovimiento`: primero los adicionales, lo que queda va a los cargos.
    let disponible = redondear(
      importe - adicionales.reduce((t, a) => t + a.importe, 0),
    );
    const tramos: Array<{
      cargo: CcMovementEntity;
      importePago: number;
      importeCargo: number;
    }> = [];
    for (const cargo of cargos) {
      if (!(disponible > EPS)) break;
      const tc =
        dto.moneda !== cargo.currency
          ? (tcPedido ?? (await this.tcUtil(this.mesDelTc(cargo, fecha))))
          : tcPedido;
      const calculo = calcularImputacion({
        pendienteCargo: await this.pendienteDe(cargo),
        disponiblePago: disponible,
        monedaCargo: cargo.currency,
        monedaPago: dto.moneda,
        tc,
      });
      if (!calculo) continue;
      disponible = redondear(disponible - calculo.importePago);
      if (await this.saleRecibo(cargo, true)) {
        tramos.push({ cargo, ...calculo });
      }
    }
    const medioPago =
      typeof dto.formaPago === 'string' && dto.formaPago.trim()
        ? dto.formaPago.trim().slice(0, 200)
        : side === 'colaborador'
          ? ((await this.colaboradores.findOneBy({ id }))?.paymentMethod ??
            null)
          : null;
    const comunes = {
      side,
      cuentaId: id,
      moneda: dto.moneda,
      fecha: fechaEmision,
      medioPago,
      cuentaFacturacionId: dto.cuentaFacturacionId,
    };
    const recibos: ReciboBorrador[] = [];
    for (const [n, t] of tramos.entries()) {
      recibos.push(
        await this.borrador({
          ...comunes,
          cargo: t.cargo,
          importePago: t.importePago,
          importeCargo: t.importeCargo,
          // Los adicionales salen en el último recibo (ver `unirAdicionalesAlRecibo`).
          adicionales:
            side === 'colaborador' && n === tramos.length - 1 ? adicionales : [],
        }),
      );
    }
    if (side === 'colaborador' && adicionales.length && !tramos.length) {
      recibos.push(
        await this.borrador({
          ...comunes,
          // Sin cargos, el recibo sale con la fecha del pago si no se eligió otra.
          fecha:
            typeof dto.fechaEmision === 'string' ? fechaEmision : fecha,
          cargo: null,
          importePago: 0,
          importeCargo: 0,
          adicionales,
        }),
      );
    }
    return recibos;
  }

  private async planExistente(dto: DatosImputacion): Promise<ReciboBorrador[]> {
    if (typeof dto?.pagoId !== 'string' || typeof dto?.cargoId !== 'string') {
      throw new BadRequestException('Elegí el pago y el cargo.');
    }
    const [pago, cargo] = await Promise.all([
      this.movimientos.findOneBy({ id: dto.pagoId }),
      this.movimientos.findOneBy({ id: dto.cargoId }),
    ]);
    if (!pago || !cargo) {
      throw new NotFoundException('Pago o cargo no encontrado.');
    }
    if (
      pago.tipo !== 'pago' ||
      cargo.tipo !== 'cargo' ||
      pago.side !== cargo.side ||
      pago.clientId !== cargo.clientId ||
      pago.collaboratorId !== cargo.collaboratorId
    ) {
      throw new BadRequestException('Se imputa un pago a un cargo de la misma cuenta.');
    }
    const emitir =
      dto.emitir !== false &&
      (dto.adjunto === undefined || dto.adjunto === null) &&
      pago.origen !== 'saldo_inicial';
    if (!(await this.saleRecibo(cargo, emitir))) return [];
    const usadas = await this.imputaciones.findBy({
      pagoId: pago.id,
      reversedAt: IsNull(),
    });
    const disponible = redondear(
      Number(pago.amount) -
        usadas.reduce((t, i) => t + Number(i.paymentAmount), 0),
    );
    const tcPedido = tcOpcional(dto.tipoCambio);
    const tc =
      pago.currency !== cargo.currency
        ? (tcPedido ?? (await this.tcUtil(this.mesDelTc(cargo, pago.date))))
        : tcPedido;
    const calculo = calcularImputacion({
      importe:
        dto.importe === undefined || dto.importe === null || dto.importe === ''
          ? undefined
          : importeValido(dto.importe),
      pendienteCargo: await this.pendienteDe(cargo),
      disponiblePago: disponible,
      monedaCargo: cargo.currency,
      monedaPago: pago.currency,
      tc,
    });
    if (!calculo) return [];
    const colaborador =
      cargo.side === 'colaborador'
        ? await this.colaboradores.findOneBy({ id: cargo.collaboratorId! })
        : null;
    return [
      await this.borrador({
        cargo,
        side: cargo.side,
        cuentaId: (cargo.clientId ?? cargo.collaboratorId)!,
        moneda: pago.currency,
        importePago: calculo.importePago,
        importeCargo: calculo.importeCargo,
        adicionales: [],
        fecha: dto.fechaEmision
          ? fechaValida(dto.fechaEmision, 'La fecha de emisión')
          : hoyArgentina(),
        medioPago: pago.paymentMethod ?? colaborador?.paymentMethod ?? null,
        cuentaFacturacionId: dto.cuentaFacturacionId,
      }),
    ];
  }

  /**
   * Recibos editados, por cargo ('' para el de un pago solo por adicionales). Con `plan`, cada uno
   * tiene que ser de un recibo que va a salir y sumar justo lo que se paga. Sin `plan` (un
   * reintento del mismo pago) solo se revisa que estén bien cargados: al imprimir, uno que no
   * sume el total no se usa.
   */
  private recibosEditados(plan: ReciboBorrador[] | null, valor: unknown) {
    if (!Array.isArray(valor)) {
      throw new BadRequestException('Los recibos editados tienen que ser una lista.');
    }
    const editados = new Map<string, CcReciboEditado>();
    for (const item of valor as Array<Record<string, unknown> | null>) {
      const cargoId = typeof item?.cargoId === 'string' ? item.cargoId : null;
      const editado = reciboEditadoValido(item);
      if (!editado) continue;
      if ('error' in editado) throw new BadRequestException(editado.error);
      if (plan) {
        const recibo = plan.find((r) => r.cargoId === cargoId);
        if (!recibo) {
          throw new ConflictException(
            'Cambió lo que se va a imputar: volvé a armar la vista previa del recibo.',
          );
        }
        const suma = sumaDeLineas(editado.lineas);
        if (Math.abs(suma - recibo.total) > EPS) {
          throw new BadRequestException(
            `El recibo de ${recibo.concepto} tiene que sumar ${this.montoTexto(recibo.total, recibo.moneda)} ${recibo.moneda} (lo que se paga), y suma ${this.montoTexto(suma, recibo.moneda)}.`,
          );
        }
        // En el de un cliente el nombre y el medio de pago no se imprimen: los pone el Facturador.
        if (recibo.side === 'cliente') {
          delete editado.nombre;
          delete editado.medioPago;
        }
      }
      editados.set(cargoId ?? '', editado);
    }
    return editados;
  }

  /** El PDF del recibo tal como quedó en la vista previa, sin guardar nada. */
  async pdfVistaPrevia(
    body: {
      side?: unknown;
      cuentaId?: unknown;
      cargoId?: unknown;
      moneda?: unknown;
      fecha?: unknown;
      recibo?: unknown;
      cuentaFacturacionId?: unknown;
    },
    email?: string,
  ) {
    const { side, id } = this.validarCuenta(body?.side, body?.cuentaId);
    if (!monedaValida(body.moneda)) {
      throw new BadRequestException('moneda debe ser USD o ARS.');
    }
    const fecha = fechaValida(body.fecha, 'La fecha de emisión');
    const editado = reciboEditadoValido(body.recibo);
    if (!editado) throw new BadRequestException('Faltan las líneas del recibo.');
    if ('error' in editado) throw new BadRequestException(editado.error);
    const cargo =
      typeof body.cargoId === 'string'
        ? await this.movimientos.findOneBy({ id: body.cargoId })
        : null;
    if (
      cargo &&
      (cargo.side !== side ||
        (side === 'cliente' ? cargo.clientId : cargo.collaboratorId) !== id)
    ) {
      throw new BadRequestException('El cargo es de otra cuenta.');
    }
    const mes = cargo?.month ?? fecha.slice(0, 7);
    if (side === 'colaborador') {
      const colaborador = await this.colaboradores.findOneBy({ id });
      if (!colaborador) throw new NotFoundException('Cuenta no encontrada.');
      return {
        buffer: await this.recibosColaborador.generate(
          this.dtoReciboColaborador({
            fecha,
            mes,
            nombre: editado.nombre ?? colaborador.name,
            medioPago: editado.medioPago ?? '',
            moneda: body.moneda,
            lineas: editado.lineas,
          }),
        ),
        tipo: 'application/pdf',
      };
    }
    if (!cargo) throw new BadRequestException('Elegí el cargo del recibo.');
    return this.pdfReciboCliente(
      {
        clienteId: id,
        mes: cargo.month,
        moneda: body.moneda,
        fecha,
        lineas: editado.lineas,
        destinatario: await this.destinatarioDe(
          cargo,
          body.cuentaFacturacionId,
        ),
      },
      email,
    );
  }

  /** Envío explícito: nunca sale un email solo por imputar. */
  async enviarRecibo(id: string, to: unknown) {
    const i = await this.cargarImputacion(id);
    if (i.documento !== 'recibo') {
      throw new BadRequestException('Esa imputación no tiene recibo.');
    }
    const cargo = await this.movimientos.findOneByOrFail({ id: i.cargoId });
    if (cargo.side !== 'colaborador') {
      throw new BadRequestException(
        'El envío por email es para recibos de colaboradores.',
      );
    }
    const { dto, colaborador } = await this.datosReciboColaborador(i);
    return this.envioRecibos.send(colaborador.id, {
      to: typeof to === 'string' ? to : '',
      receipt: dto,
    });
  }
}

interface ComprobanteConNumero extends ComprobantePublico {
  tipo?: string;
  numero?: number | null;
  puntoVenta?: number;
}
