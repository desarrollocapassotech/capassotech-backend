// Cobros de la cuenta corriente anteriores al 12/12/2026 → Faktia.
//
// Desde el 12/12/2026 el tracker manda solo cada cobro imputado a una factura de Faktia (ver
// src/cuenta-corriente/cobros-facturador.ts). Los anteriores no, porque pueden estar cargados a
// mano en Faktia y mandarlos los duplicaría. Este script los manda, de a uno y a pedido.
//
// Por defecto SOLO LEE: lista los cobros anteriores, cuáles ya están en Faktia y, si se le da
// la base de Faktia, los cobros cargados a mano ahí que podrían ser los mismos.
//   - La base del tracker se lee en una transacción READ ONLY; la de Faktia, también.
//   - A la API de Faktia solo le hace GET.
// Escribe en Faktia únicamente con --enviar, y solo las imputaciones que se le pasen.
//
// Uso (desde la raíz de capassotech-backend, con el .env de producción):
//   npm run build
//   node scripts/cobros-anteriores-faktia.js
//   FAKTIA_DATABASE_URL=postgresql://... node scripts/cobros-anteriores-faktia.js
//   node scripts/cobros-anteriores-faktia.js --enviar <imputacionId>,<imputacionId>
//
// Variables: DATABASE_URL, FACTURADOR_API_URL y FACTURADOR_API_KEY (las del backend);
// FAKTIA_DATABASE_URL es opcional (la base de Faktia, para buscar cobros cargados a mano).

require('dotenv').config();
const path = require('path');
const { Client } = require('pg');

function cargarLogica() {
  const ruta = path.join(
    __dirname,
    '..',
    'dist',
    'cuenta-corriente',
    'cobros-facturador.js',
  );
  try {
    return require(ruta);
  } catch {
    throw new Error(
      'Falta compilar: corré "npm run build" antes (usa dist/cuenta-corriente/cobros-facturador.js).',
    );
  }
}

// ── Faktia (API) ───────────────────────────────────────────────────────────

function apiFaktia() {
  const base = process.env.FACTURADOR_API_URL?.replace(/\/+$/, '');
  const apiKey = process.env.FACTURADOR_API_KEY;
  if (!base || !apiKey)
    throw new Error(
      'Faltan FACTURADOR_API_URL o FACTURADOR_API_KEY en el .env.',
    );
  async function pedir(
    metodo,
    ruta,
    { query = {}, body, idempotencyKey } = {},
  ) {
    const url = new URL(`${base}/v1${ruta}`);
    for (const [k, v] of Object.entries(query)) {
      for (const x of Array.isArray(v) ? v : [v])
        url.searchParams.append(k, String(x));
    }
    const headers = { 'X-Api-Key': apiKey };
    if (body) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    // Render (plan free) puede tardar cerca de un minuto en despertar.
    const res = await fetch(url, {
      method: metodo,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(90_000),
    });
    const texto = await res.text();
    if (!res.ok)
      throw new Error(
        `Faktia respondió ${res.status} a ${metodo} ${ruta}: ${texto.slice(0, 400)}`,
      );
    return texto ? JSON.parse(texto) : null;
  }
  return {
    async cobrosPorReferencia(refs) {
      const mapa = new Map();
      for (let i = 0; i < refs.length; i += 200) {
        const r = await pedir('GET', '/recibos/cobros', {
          query: { referencia: refs.slice(i, i + 200) },
        });
        for (const c of r ?? []) mapa.set(c.referenciaExterna, c);
      }
      return mapa;
    },
    registrarCobro: (cobro) =>
      pedir('POST', '/recibos/cobros', {
        body: cobro,
        idempotencyKey: cobro.referenciaExterna,
      }),
  };
}

// ── Tracker (solo lectura) ─────────────────────────────────────────────────

async function soloLectura(url, leer) {
  const pg = new Client({ connectionString: url });
  await pg.connect();
  try {
    await pg.query('BEGIN TRANSACTION READ ONLY');
    return await leer(
      async (sql, params) => (await pg.query(sql, params)).rows,
    );
  } finally {
    await pg.query('ROLLBACK').catch(() => undefined);
    await pg.end();
  }
}

const leerTracker = (url) =>
  soloLectura(url, async (q) => {
    const clientes = await q(
      `SELECT id, name, razon_social FROM tracker.clients`,
    );
    const movimientos =
      await q(`SELECT id, client_id, tipo, origen, concept, amount, currency, date::text AS date,
              payment_method, comprobantes_previos
         FROM tracker.cc_movements WHERE side = 'cliente'`);
    const imputaciones =
      await q(`SELECT i.id, i.pago_id, i.cargo_id, i.payment_amount, i.exchange_rate,
              i.recibo_de, i.documento, i.comprobante_id, i.comprobante_numero, i.comprobante_estado,
              i.reversed_at, i.created_at
         FROM tracker.cc_imputations i
         JOIN tracker.cc_movements c ON c.id = i.cargo_id
        WHERE c.side = 'cliente'`);
    return { clientes, movimientos, imputaciones };
  });

// ── Qué se mandaría (puro) ─────────────────────────────────────────────────

/**
 * Los cobros anteriores al corte, armados igual que los manda el tracker. Cada uno lleva
 * `cobro` (lo que iría a Faktia) o `motivo` (por qué no va).
 */
function cobrosAnteriores(tracker, logica) {
  const {
    COBROS_AL_FACTURADOR_DESDE,
    facturasDelCobro,
    cobroParaFacturador,
    canceladoAntes,
    tipoDeCambio,
  } = logica;
  const nombre = new Map(
    tracker.clientes.map((c) => [
      c.id,
      /[A-Za-z0-9]/.test(c.razon_social ?? '') ? c.razon_social.trim() : c.name,
    ]),
  );
  const movs = new Map(
    tracker.movimientos.map((m) => [
      m.id,
      {
        id: m.id,
        clientId: m.client_id,
        tipo: m.tipo,
        origen: m.origen,
        concept: m.concept,
        amount: m.amount,
        currency: m.currency,
        date: m.date,
        paymentMethod: m.payment_method,
        comprobantesPrevios: m.comprobantes_previos,
      },
    ]),
  );
  const imps = tracker.imputaciones.map((i) => ({
    id: i.id,
    pagoId: i.pago_id,
    cargoId: i.cargo_id,
    paymentAmount: i.payment_amount,
    exchangeRate: i.exchange_rate,
    reciboDe: i.recibo_de,
    documento: i.documento,
    comprobanteId: i.comprobante_id,
    comprobanteNumero: i.comprobante_numero,
    comprobanteEstado: i.comprobante_estado,
    reversedAt: i.reversed_at,
    createdAt: new Date(i.created_at),
  }));
  const salida = [];
  for (const i of imps) {
    if (i.reciboDe || i.reversedAt || i.createdAt >= COBROS_AL_FACTURADOR_DESDE)
      continue;
    const cargo = movs.get(i.cargoId);
    const pago = movs.get(i.pagoId);
    if (!cargo || !pago || pago.tipo !== 'pago') continue;
    const base = {
      imputacionId: i.id,
      cliente: nombre.get(cargo.clientId) ?? cargo.clientId ?? '(sin cliente)',
      fecha: pago.date,
      pagado: `${pago.currency} ${Number(i.paymentAmount).toFixed(2)}`,
      cargo: cargo.concept,
    };
    if (pago.origen === 'saldo_inicial') {
      salida.push({ ...base, motivo: 'saldo inicial, no es un cobro' });
      continue;
    }
    const facturas = facturasDelCobro(i, cargo);
    if (!facturas.length) {
      salida.push({
        ...base,
        motivo: `sin factura en Faktia (documento: ${i.documento ?? 'factura previa'})`,
      });
      continue;
    }
    const cobro = cobroParaFacturador(
      i,
      pago,
      cargo,
      facturas,
      !i.documento
        ? canceladoAntes(
            i,
            imps,
            (id) => movs.get(id)?.currency,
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
    const numeros = new Map(
      (cargo.comprobantesPrevios ?? []).map((p) => [
        p.comprobanteId,
        `${p.tipo ?? 'Factura'} ${p.numero ?? ''}`.trim(),
      ]),
    );
    if (i.comprobanteId)
      numeros.set(
        i.comprobanteId,
        `Factura ${i.comprobanteNumero ?? ''}`.trim(),
      );
    salida.push(
      cobro
        ? {
            ...base,
            cobro,
            facturas: cobro.comprobantes.map(
              (c) =>
                `${numeros.get(c.comprobanteId) ?? c.comprobanteId} (${c.importe})`,
            ),
          }
        : {
            ...base,
            motivo:
              'no queda nada por cancelar (falta tipo de cambio o ya está cubierta)',
          },
    );
  }
  return salida.sort(
    (a, b) =>
      a.cliente.localeCompare(b.cliente) || a.fecha.localeCompare(b.fecha),
  );
}

// ── Faktia (base, solo lectura y opcional) ─────────────────────────────────

/** Cobros cargados a mano en Faktia para los clientes de esas facturas: los que podrían repetirse. */
const leerFaktia = (url, comprobanteIds) =>
  soloLectura(url, async (q) => {
    if (!comprobanteIds.length) return { aMano: [], cobrosDeFacturas: [] };
    const comprobantes = await q(
      `SELECT c.id, c."tenantId", c."clienteId" FROM comprobantes c WHERE c.id = ANY($1)`,
      [comprobanteIds],
    );
    const tenants = [...new Set(comprobantes.map((c) => c.tenantId))];
    const clientes = [
      ...new Set(comprobantes.map((c) => c.clienteId).filter(Boolean)),
    ];
    // Lo que ya cancela esas facturas en la CC de Faktia.
    const cobrosDeFacturas = await q(
      `SELECT d."comprobanteId", h.origen, h.concepto, h.numero, h.fecha::text AS fecha, imp.importe::text AS importe
         FROM imputaciones_cuenta_corriente imp
         JOIN movimientos_cuenta_corriente d ON d.id = imp."debeId"
         JOIN movimientos_cuenta_corriente h ON h.id = imp."haberId"
        WHERE d."comprobanteId" = ANY($1) AND h.origen IN ('RECIBO', 'MANUAL')`,
      [comprobanteIds],
    );
    // Cobros sin anular de esos clientes que no vinieron del tracker: recibos y cobros sin recibo.
    const aMano = await q(
      `SELECT cl."razonSocial" AS cliente, h.origen, h.concepto, h.numero, h.fecha::text AS fecha,
              h.moneda::text AS moneda, h.importe::text AS importe
         FROM movimientos_cuenta_corriente h
         JOIN clientes cl ON cl.id = h."clienteId" AND cl."tenantId" = h."tenantId"
         LEFT JOIN recibos r ON r.id = h."reciboId"
        WHERE h."tenantId" = ANY($1) AND h."clienteId" = ANY($2) AND h.tipo = 'HABER'
          AND h.origen IN ('RECIBO', 'MANUAL')
          AND (r.id IS NULL OR r."referenciaExterna" IS NULL)
          AND NOT EXISTS (SELECT 1 FROM movimientos_cuenta_corriente a WHERE a."anulaId" = h.id)
        ORDER BY cl."razonSocial", h.fecha`,
      [tenants, clientes],
    );
    // Recibos de cobro sin cliente cargado (no tocan la CC de Faktia, pero pueden ser el mismo cobro).
    const sinCliente = await q(
      `SELECT r."contraparteNombre" AS cliente, 'RECIBO sin cliente' AS origen, r.numero, r.fecha::text AS fecha,
              r.moneda::text AS moneda, r.total::text AS importe
         FROM recibos r
        WHERE r."tenantId" = ANY($1) AND r.tipo = 'COBRO' AND r."clienteId" IS NULL
          AND r."anuladoEn" IS NULL AND r."referenciaExterna" IS NULL
        ORDER BY r.fecha`,
      [tenants],
    );
    return { aMano: [...aMano, ...sinCliente], cobrosDeFacturas };
  });

// ── Main ───────────────────────────────────────────────────────────────────

function argumento(nombre) {
  const i = process.argv.indexOf(nombre);
  return i >= 0 ? (process.argv[i + 1] ?? '') : null;
}

async function main() {
  const logica = cargarLogica();
  if (!process.env.DATABASE_URL)
    throw new Error('Falta DATABASE_URL en el .env.');
  const faktia = apiFaktia();
  const enviar = argumento('--enviar');

  const cobros = cobrosAnteriores(
    await leerTracker(process.env.DATABASE_URL),
    logica,
  );
  const conCobro = cobros.filter((c) => c.cobro);
  const yaEstan = await faktia.cobrosPorReferencia(
    conCobro.map((c) => c.cobro.referenciaExterna),
  );
  const aMandar = conCobro.filter(
    (c) => !yaEstan.has(c.cobro.referenciaExterna),
  );

  // Con la base de Faktia: las facturas que ya tienen un cobro aplicado ahí (posible duplicado).
  const revisarFaktia = Boolean(process.env.FAKTIA_DATABASE_URL);
  const { aMano, cobrosDeFacturas } = revisarFaktia
    ? await leerFaktia(process.env.FAKTIA_DATABASE_URL, [
        ...new Set(
          aMandar.flatMap((c) =>
            c.cobro.comprobantes.map((x) => x.comprobanteId),
          ),
        ),
      ])
    : { aMano: [], cobrosDeFacturas: [] };
  const cobradas = new Set(cobrosDeFacturas.map((x) => x.comprobanteId));
  const duplicado = (c) =>
    c.cobro.comprobantes.some((x) => cobradas.has(x.comprobanteId));

  if (enviar !== null) {
    const ids = new Set(
      enviar
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    if (!ids.size)
      throw new Error('Pasá las imputaciones a mandar: --enviar <id>,<id>');
    for (const id of ids) {
      const c = conCobro.find((x) => x.imputacionId === id);
      if (!c) {
        console.log(
          `✗ ${id}: no es un cobro anterior que vaya a Faktia; no se manda.`,
        );
      } else if (yaEstan.has(c.cobro.referenciaExterna)) {
        console.log(`= ${id}: ya está en Faktia; no se manda.`);
      } else if (duplicado(c)) {
        console.log(
          `✗ ${id}: su factura ya tiene un cobro aplicado en Faktia; no se manda.`,
        );
      } else {
        try {
          const r = await faktia.registrarCobro(c.cobro);
          console.log(
            `✓ ${id}: ${c.cliente}, ${c.fecha}, ${c.pagado} → recibo ${r.id}`,
          );
        } catch (err) {
          console.log(`✗ ${id}: ${err.message}`);
        }
      }
    }
    return;
  }

  console.log(
    `Cobros anteriores al ${logica.COBROS_AL_FACTURADOR_DESDE.toISOString().slice(0, 10)}: ${cobros.length}`,
  );
  console.log('');
  for (const c of cobros) {
    const estado = !c.cobro
      ? `no va: ${c.motivo}`
      : yaEstan.has(c.cobro.referenciaExterna)
        ? 'ya está en Faktia'
        : duplicado(c)
          ? `POSIBLE DUPLICADO: la factura ya tiene un cobro en Faktia (${c.facturas.join(', ')})`
          : `A MANDAR, cancela ${c.facturas.join(', ')}`;
    console.log(`- ${c.cliente} | ${c.fecha} | ${c.pagado} | ${c.cargo}`);
    console.log(`  ${estado} | imputación ${c.imputacionId}`);
  }

  const listos = aMandar.filter((c) => !duplicado(c));
  console.log('');
  console.log(
    `A mandar: ${listos.length}${revisarFaktia ? ` (más ${aMandar.length - listos.length} posibles duplicados)` : ''}`,
  );
  if (listos.length)
    console.log(`  --enviar ${listos.map((c) => c.imputacionId).join(',')}`);

  console.log('');
  if (revisarFaktia) {
    console.log(
      `Cobros cargados a mano en Faktia para esos clientes: ${aMano.length}`,
    );
    for (const x of aMano) {
      console.log(
        `- ${x.cliente} | ${x.fecha} | ${x.moneda} ${x.importe} | ${x.origen} ${x.concepto ?? ''} ${x.numero ?? ''}`,
      );
    }
  } else {
    console.log(
      'Sin FAKTIA_DATABASE_URL: no se revisó si en Faktia hay cobros cargados a mano.',
    );
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { cobrosAnteriores };
