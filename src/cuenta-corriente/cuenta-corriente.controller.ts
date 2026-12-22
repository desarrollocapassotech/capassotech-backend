import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { UserRole } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../auth/guards/firebase-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import {
  CuentaCorrienteService,
  type DatosImputacion,
  type DatosMovimiento,
} from './cuenta-corriente.service';

type Usuario = AuthenticatedRequest['user'];

/** El frontend manda una clave por intento: reintentar nunca imputa ni emite dos veces. */
function claveIdempotencia(clave: string | undefined): string {
  if (!clave || !/^[A-Za-z0-9_-]{8,80}$/.test(clave)) {
    throw new BadRequestException('Falta el header Idempotency-Key.');
  }
  return clave;
}

/** Cuenta corriente de clientes y colaboradores. Solo admin y contable. */
@UseGuards(FirebaseAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.CONTABLE)
@Controller('cuenta-corriente')
export class CuentaCorrienteController {
  constructor(private readonly cc: CuentaCorrienteService) {}

  /** Portal de clientes: reemplaza los roles del controller. Solo devuelve la cuenta del usuario. */
  @Roles(UserRole.CLIENT)
  @Get('mi-cuenta')
  miCuenta(@CurrentUser() u: Usuario) {
    return this.cc.miCuenta(u.uid);
  }

  @Get('config')
  config() {
    return this.cc.obtenerConfig();
  }

  @Put('config')
  guardarConfig(
    @CurrentUser() u: Usuario,
    @Body() body: { mesInicio?: unknown },
  ) {
    return this.cc.guardarConfig(body?.mesInicio, u.email);
  }

  /** Para el Panel: lo cobrado a clientes y lo pagado a colaboradores en el año, por mes. */
  @Get('flujo-de-caja')
  flujoDeCaja(@Query('anio') anio?: string) {
    return this.cc.flujoDeCaja(anio);
  }

  /** Para el Panel: cobros y pagos estimados de los meses que vienen, hasta `hasta` (yyyy-MM). */
  @Get('flujo-de-caja/proyeccion')
  proyeccionDeCaja(@Query('hasta') hasta?: string) {
    return this.cc.proyeccionDeCaja(hasta, 'diario');
  }

  /** Para el Panel: lo que el dueño saca cada mes para su sueldo (ARS). */
  @Get('flujo-de-caja/retiros')
  retiros() {
    return this.cc.listarRetiros();
  }

  /** Para la página del retiro: flujo neto del mes en ARS, lo cargado y el sugerido. */
  @Get('flujo-de-caja/retiro')
  resumenParaRetiro(@Query('mes') mes?: string) {
    if (typeof mes !== 'string' || !/^\d{4}-\d{2}$/.test(mes)) {
      throw new BadRequestException('El mes debe tener formato yyyy-MM.');
    }
    return this.cc.resumenParaRetiro(mes);
  }

  /** Lo que la empresa tiene ahorrado al empezar el saldo del Flujo de caja, en ARS (null: cero). */
  @Put('flujo-de-caja/saldo-inicial')
  guardarSaldoInicialEmpresa(@CurrentUser() u: Usuario, @Body() body: { importe?: unknown }) {
    return this.cc.guardarSaldoInicialEmpresa(body?.importe ?? null, u.email);
  }

  /** Porcentaje del flujo neto del mes que se sugiere retirar (null lo quita). */
  @Put('flujo-de-caja/retiro-porcentaje')
  guardarRetiroPorcentaje(@CurrentUser() u: Usuario, @Body() body: { porcentaje?: unknown }) {
    return this.cc.guardarRetiroPorcentaje(body?.porcentaje ?? null, u.email);
  }

  @Put('flujo-de-caja/retiros/:mes')
  guardarRetiro(
    @CurrentUser() u: Usuario,
    @Param('mes') mes: string,
    @Body() body: { importe?: unknown },
  ) {
    return this.cc.guardarRetiro(mes, body?.importe, u.email);
  }

  @Delete('flujo-de-caja/retiros/:mes')
  @HttpCode(204)
  async quitarRetiro(@Param('mes') mes: string) {
    await this.cc.quitarRetiro(mes);
  }

  @Get('cuentas/:side')
  cuentas(@Param('side') side: string) {
    return this.cc.listarCuentas(side);
  }

  @Get('cuentas/:side/:id')
  cuenta(
    @CurrentUser() u: Usuario,
    @Param('side') side: string,
    @Param('id') id: string,
  ) {
    return this.cc.cuenta(side, id, { email: u.email });
  }

  @Post('saldo-inicial')
  saldoInicial(
    @CurrentUser() u: Usuario,
    @Body()
    body: {
      side?: unknown;
      cuentaId?: unknown;
      importe?: unknown;
      moneda?: unknown;
    },
  ) {
    return this.cc.cargarSaldoInicial(body, u.email);
  }

  @Post('movimientos')
  crearMovimiento(
    @CurrentUser() u: Usuario,
    @Headers('idempotency-key') clave: string | undefined,
    @Body() body: DatosMovimiento,
  ) {
    return this.cc.crearMovimiento(
      body ?? {},
      claveIdempotencia(clave),
      u.email,
    );
  }

  @Delete('movimientos/:id')
  @HttpCode(204)
  async eliminarMovimiento(@Param('id', ParseUUIDPipe) id: string) {
    await this.cc.eliminarMovimiento(id);
  }

  @Patch('movimientos/:id/moneda')
  cambiarMoneda(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { moneda?: unknown; tipoCambio?: unknown },
  ) {
    return this.cc.cambiarMoneda(id, body?.moneda, body?.tipoCambio);
  }

  @Post('movimientos/:id/comprobantes-previos/sincronizar')
  @HttpCode(200)
  sincronizarComprobantesPrevios(
    @CurrentUser() u: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cc.sincronizarComprobantesPrevios(id, u.email);
  }

  /** Factura un cargo de cliente antes de cobrarlo (todo lo que falta facturar, o `importe`). */
  @Post('movimientos/:id/factura')
  @HttpCode(200)
  emitirFacturaDeCargo(
    @CurrentUser() u: Usuario,
    @Headers('idempotency-key') clave: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: { importe?: unknown; fechaEmision?: unknown; cuentaFacturacionId?: unknown },
  ) {
    return this.cc.emitirFacturaDeCargo(
      id,
      body ?? {},
      claveIdempotencia(clave),
      u.email,
    );
  }

  /** Adjunta a un cargo un comprobante emitido afuera (ya subido), sin cobro de por medio. */
  @Post('movimientos/:id/comprobante-adjunto')
  @HttpCode(200)
  adjuntarComprobanteACargo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { adjunto?: unknown },
  ) {
    return this.cc.adjuntarComprobanteACargo(id, body?.adjunto);
  }

  @Get('movimientos/:id/comprobante-adjunto/:comprobanteId')
  async adjuntoDeCargo(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('comprobanteId') comprobanteId: string,
    @Res() res: Response,
  ) {
    const r = await this.cc.archivoAdjuntoDeCargo(id, comprobanteId);
    res.setHeader('Content-Type', r.tipo);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(r.buffer);
  }

  @Delete('movimientos/:id/comprobante-adjunto/:comprobanteId')
  @HttpCode(204)
  async quitarAdjuntoDeCargo(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('comprobanteId') comprobanteId: string,
  ) {
    await this.cc.quitarAdjuntoDeCargo(id, comprobanteId);
  }

  /** Guarda el comprobante emitido afuera y devuelve el número que se pudo leer. */
  @Post('comprobantes-adjuntos')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  subirComprobante(@UploadedFile() file: Express.Multer.File) {
    return this.cc.subirComprobante(file);
  }

  @Get('imputaciones/:id/adjunto')
  async adjunto(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const r = await this.cc.archivoAdjunto(id);
    res.setHeader('Content-Type', r.tipo);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(r.buffer);
  }

  @Post('imputaciones')
  imputar(
    @CurrentUser() u: Usuario,
    @Headers('idempotency-key') clave: string | undefined,
    @Body() body: DatosImputacion,
  ) {
    return this.cc.imputar(body ?? {}, claveIdempotencia(clave), u.email);
  }

  @Post('imputaciones/:id/reintentar')
  @HttpCode(200)
  reintentar(
    @CurrentUser() u: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cc.reintentar(id, u.email);
  }

  /**
   * Emite (sin `adjunto`) o adjunta el comprobante de una imputación que se hizo sin él.
   * Con `documento` ('factura' o 'recibo') se elige qué emitir a un cliente; sin él, el del cliente.
   * Con `cuentaFacturacionId`, a nombre de otra de sus cuentas.
   */
  @Post('imputaciones/:id/comprobante')
  @HttpCode(200)
  comprobanteDeImputacion(
    @CurrentUser() u: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      fechaEmision?: unknown;
      adjunto?: unknown;
      documento?: unknown;
      cuentaFacturacionId?: unknown;
    },
  ) {
    return this.cc.comprobanteDeImputacion(id, body ?? {}, u.email);
  }

  @Post('imputaciones/:id/sincronizar')
  @HttpCode(200)
  sincronizar(
    @CurrentUser() u: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cc.sincronizar(id, u.email);
  }

  @Post('imputaciones/:id/deshacer')
  @HttpCode(200)
  deshacer(
    @CurrentUser() u: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { motivo?: unknown },
  ) {
    return this.cc.deshacer(id, body?.motivo, u.email);
  }

  @Get('imputaciones/:id/recibo.pdf')
  async recibo(
    @CurrentUser() u: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const r = await this.cc.pdfRecibo(id, u.email);
    res.setHeader('Content-Type', r.tipo);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(r.buffer);
  }

  /**
   * Los recibos que van a salir al imputar (`nuevo`: lo mismo que POST movimientos; `existente`:
   * lo mismo que POST imputaciones), como se imprimen si no se editan. No guarda nada.
   */
  @Post('recibos/borrador')
  @HttpCode(200)
  borradorDeRecibos(
    @Body() body: { nuevo?: DatosMovimiento; existente?: DatosImputacion },
  ) {
    return this.cc.borradorDeRecibos(body ?? {});
  }

  /** PDF de un recibo armado en la vista previa, antes de emitirlo. No guarda nada. */
  @Post('recibos/vista-previa.pdf')
  @HttpCode(200)
  async vistaPreviaRecibo(
    @CurrentUser() u: Usuario,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const r = await this.cc.pdfVistaPrevia(body ?? {}, u.email);
    res.setHeader('Content-Type', r.tipo);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(r.buffer);
  }

  @Post('imputaciones/:id/recibo/email')
  @HttpCode(200)
  enviarRecibo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { to?: unknown },
  ) {
    return this.cc.enviarRecibo(id, body?.to);
  }
}
