// Auditoría de SOLO LECTURA: compara la cuenta corriente de clientes del tracker con los
// comprobantes de Faktia. No escribe en ninguna base ni en Faktia:
// - las consultas a Postgres van en una transacción READ ONLY (rechaza cualquier escritura);
// - a Faktia solo se le hacen GET, con la misma API key que usa el tracker.
//
// Uso (desde la raíz de capassotech-backend, con el .env del ambiente a revisar):
//   node scripts/auditoria-cc-faktia.js
//   node scripts/auditoria-cc-faktia.js --json auditoria.json   (además guarda el detalle)
//
// Variables: DATABASE_URL, FACTURADOR_API_URL y FACTURADOR_API_KEY (las mismas del backend).
//
// Qué revisa:
//  1. Facturas que la CC emitió al imputar cobros: que existan en Faktia y que estado, número,
//     total y anulación coincidan.
//  2. Facturas que la CC tiene guardadas en un cargo (hechas por fuera o antes de cobrar) y las
//     que tiene como anuladas: que sigan así en Faktia.
//  3. Facturas y notas emitidas en Faktia que la CC no conoce (el caso de doble facturación).
//  4. Clientes del tracker con movimientos en la CC que factura y no están asociados en Faktia.

require('dotenv').config();
const fs = require('fs');
const { Client } = require('pg');

const TOLERANCIA = 1; // pesos de diferencia que se aceptan por redondeo
const FACTURAS = /^(FACTURA|NOTA_DEBITO)_/;
const NOTAS_CREDITO = /^NOTA_CREDITO_/;

// ── Faktia (solo GET) ──────────────────────────────────────────────────────

function clienteFaktia() {
  const base = process.env.FACTURADOR_API_URL?.replace(/\/+$/, '');
  const apiKey = process.env.FACTURADOR_API_KEY;
  if (!base || !apiKey) {
    throw new Error('Faltan FACTURADOR_API_URL o FACTURADOR_API_KEY en el .env.');
  }
  async function get(ruta, query = {}) {
    const url = new URL(`${base}/v1${ruta}`);
    for (const [k, v] of Object.entries(query)) {
      for (const x of Array.isArray(v) ? v : [v]) {
        if (x !== undefined && x !== '') url.searchParams.append(k, String(x));
      }
    }
    // Render (plan free) puede tardar cerca de un minuto en despertar el servicio.
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'X-Api-Key': apiKey },
      signal: AbortSignal.timeout(90_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const cuerpo = await res.text().catch(() => '');
      throw new Error(`Faktia respondió ${res.status} a GET ${ruta}: ${cuerpo.slice(0, 300)}`);
    }
    return res.json();
  }
  return {
    base,
    async despertar() {
      await fetch(`${base}/health`, { signal: AbortSignal.timeout(90_000) }).catch(() => undefined);
    },
    comprobante: (id) => get(`/comprobantes/${encodeURIComponent(id)}`),
    async todosLosComprobantes() {
      const todos = [];
      for (let pagina = 1; ; pagina++) {
        const r = await get('/comprobantes', { pagina, porPagina: 100 });
        todos.push(...r.items);
        if (!r.items.length || todos.length >= r.total) return todos;
      }
    },
    async clientesPorReferencia(refs) {
      const mapa = new Map();
      for (let i = 0; i < refs.length; i += 200) {
        const r = await get('/clientes/referencias', { referencia: refs.slice(i, i + 200) });
        for (const v of r ?? []) mapa.set(v.referenciaExterna, v.cliente);
      }
      return mapa;
    },
  };
}

// ── Tracker (solo lectura) ─────────────────────────────────────────────────

async function leerTracker(pg) {
  const q = async (sql) => (await pg.query(sql)).rows;
  // Una consulta por vez: un mismo cliente de pg no corre consultas en paralelo.
  const clientes = await q(`SELECT id, name, razon_social, cuit, billing_document, billing_accounts
         FROM tracker.clients`);
  const movimientos = await q(`SELECT id, client_id, tipo, origen, month, concept, amount, currency, date,
              comprobantes_previos, comprobantes_anulados, comprobante_revisado_at
         FROM tracker.cc_movements WHERE side = 'cliente'`);
  const imputaciones = await q(`SELECT i.id, i.pago_id, i.cargo_id, i.amount, i.payment_amount, i.exchange_rate,
              i.documento, i.destinatario, i.comprobante_id, i.comprobante_tipo,
              i.comprobante_numero, i.comprobante_estado, i.comprobante_error,
              i.fecha_emision, i.reversed_at, i.created_at,
              p.currency AS pago_moneda, c.client_id, c.month AS cargo_mes, c.concept AS cargo_concepto
         FROM tracker.cc_imputations i
         JOIN tracker.cc_movements c ON c.id = i.cargo_id
         JOIN tracker.cc_movements p ON p.id = i.pago_id
        WHERE c.side = 'cliente'`);
  const [config] = await q(`SELECT start_month FROM tracker.cc_config WHERE id = 1`);
  return { clientes, movimientos, imputaciones, mesInicio: config?.start_month ?? null };
}

// ── Comparación (pura: se puede probar sin bases) ──────────────────────────

const num = (x) => (x === null || x === undefined ? null : Number(x));
const numeroDe = (c) =>
  c.numero == null ? null : `${String(c.puntoVenta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}`;
const anuladaEnFaktia = (c) =>
  c.estado === 'ANULADO' || (c.notas ?? []).some((n) => NOTAS_CREDITO.test(n.tipo) && n.estado === 'EMITIDO');
const mesDe = (c) => (c.periodo?.desde ?? c.fechaEmision ?? '').slice(0, 7);

/**
 * @param tracker   lo leído de la base del tracker
 * @param faktia    { porId: Map<id, comprobante|null>, todos: comprobante[], vinculados: Map<ref, cliente> }
 */
function comparar(tracker, faktia) {
  const nombre = new Map(
    tracker.clientes.map((c) => [c.id, /[A-Za-z0-9]/.test(c.razon_social ?? '') ? c.razon_social.trim() : c.name]),
  );
  const hallazgos = [];
  const anotar = (grupo, cliente, detalle, extra = {}) =>
    hallazgos.push({ grupo, cliente: nombre.get(cliente) ?? cliente ?? '(sin cliente)', detalle, ...extra });
  const conocidos = new Set();
  let revisadas = 0;

  // 1. Facturas emitidas al imputar.
  for (const i of tracker.imputaciones) {
    if (!i.comprobante_id || i.documento !== 'factura') continue;
    conocidos.add(i.comprobante_id);
    revisadas++;
    const ref = `${i.cargo_concepto} (imputación ${i.id})`;
    const c = faktia.porId.get(i.comprobante_id);
    if (!c) {
      anotar('1. Factura de la CC que Faktia no tiene', i.client_id, `${ref}: comprobante ${i.comprobante_id} no existe en este Faktia (¿otro ambiente?).`);
      continue;
    }
    if (c.ambiente === 'HOMOLOGACION') {
      anotar('1. Factura de la CC en homologación', i.client_id, `${ref}: ${c.tipo} ${numeroDe(c) ?? ''} es de prueba, sin validez fiscal.`);
    }
    const anulada = anuladaEnFaktia(c);
    if (anulada && !i.reversed_at) {
      anotar('1. Anulada en Faktia y vigente en la CC', i.client_id, `${ref}: ${c.tipo} ${numeroDe(c)} tiene nota de crédito, pero el cobro sigue imputado con esa factura.`);
    }
    if (!anulada && i.reversed_at && c.estado === 'EMITIDO') {
      anotar('1. Deshecha en la CC y vigente en Faktia', i.client_id, `${ref}: la imputación se deshizo, pero ${c.tipo} ${numeroDe(c)} sigue emitida y sin nota de crédito.`);
    }
    const estadoCc = i.comprobante_estado;
    if (estadoCc && estadoCc !== c.estado && !(anulada && i.reversed_at)) {
      anotar('1. Estado distinto', i.client_id, `${ref}: la CC dice ${estadoCc} y Faktia ${c.estado}.`);
    }
    if (c.numero != null && i.comprobante_numero && i.comprobante_numero !== numeroDe(c)) {
      anotar('1. Número distinto', i.client_id, `${ref}: la CC dice ${i.comprobante_numero} y Faktia ${numeroDe(c)}.`);
    }
    if (c.estado === 'EMITIDO' || c.estado === 'ANULADO') {
      const esperado =
        i.pago_moneda === 'ARS' ? num(i.payment_amount) : num(i.payment_amount) * (num(i.exchange_rate) ?? NaN);
      const total = num(c.importes?.total);
      if (Number.isFinite(esperado) && Math.abs(esperado - total) > TOLERANCIA) {
        anotar('1. Total distinto', i.client_id, `${ref}: lo cobrado en pesos da ${esperado.toFixed(2)} y la factura ${numeroDe(c)} es de ${total.toFixed(2)}.`);
      }
    }
  }

  // 2. Facturas guardadas en los cargos.
  for (const m of tracker.movimientos) {
    for (const p of m.comprobantes_previos ?? []) {
      if (p.adjuntoPath) continue;
      conocidos.add(p.comprobanteId);
      revisadas++;
      const c = faktia.porId.get(p.comprobanteId);
      const ref = `${m.concept}${m.month ? ` (${m.month})` : ''}`;
      if (!c) {
        anotar('2. Factura de un cargo que Faktia no tiene', m.client_id, `${ref}: ${p.tipo ?? ''} ${p.numero ?? p.comprobanteId} no existe en este Faktia.`);
      } else if (anuladaEnFaktia(c)) {
        anotar('2. Cargo cubierto por una factura anulada', m.client_id, `${ref}: ${c.tipo} ${numeroDe(c)} está anulada en Faktia, pero la CC la sigue tomando como la factura del cargo (no va a emitir otra).`);
      }
    }
    for (const a of m.comprobantes_anulados ?? []) {
      if (a.adjuntoPath) continue;
      conocidos.add(a.comprobanteId);
      if (a.notaCredito?.comprobanteId) conocidos.add(a.notaCredito.comprobanteId);
      revisadas++;
      const c = faktia.porId.get(a.comprobanteId);
      if (c && !anuladaEnFaktia(c)) {
        anotar('2. Anulada en la CC y vigente en Faktia', m.client_id, `${m.concept}: ${c.tipo} ${numeroDe(c)} figura anulada en la CC, pero en Faktia sigue emitida sin nota de crédito.`);
      }
    }
  }

  // 3. Comprobantes de Faktia que la CC no conoce.
  const conocidosPorId = new Map(faktia.todos.map((c) => [c.id, c]));
  const clientePorFaktia = new Map();
  for (const [ref, cli] of faktia.vinculados) clientePorFaktia.set(cli.id, ref.split('/')[0]);
  const cargosDelMes = new Map(
    tracker.movimientos.filter((m) => m.tipo === 'cargo' && m.origen === 'mes').map((m) => [`${m.client_id}|${m.month}`, m]),
  );
  let soloEnFaktia = 0;
  for (const c of faktia.todos) {
    if (!c.cae || conocidos.has(c.id)) continue;
    if (!['EMITIDO', 'ANULADO'].includes(c.estado)) continue;
    // Lo facturado antes del mes en que arranca la CC no tiene cargo con qué compararse.
    if (tracker.mesInicio && mesDe(c) < tracker.mesInicio) continue;
    const esNota = NOTAS_CREDITO.test(c.tipo);
    // Una nota de crédito de una factura que la CC conoce sale de "deshacer": está bien.
    if (esNota && c.asociado && conocidos.has(c.asociado.id)) continue;
    if (!esNota && !FACTURAS.test(c.tipo)) continue;
    soloEnFaktia++;
    const clienteTracker = clientePorFaktia.get(c.cliente?.id) ?? null;
    const mes = mesDe(c);
    const cargo = clienteTracker ? cargosDelMes.get(`${clienteTracker}|${mes}`) : null;
    const quien = clienteTracker ?? `${c.cliente?.razonSocial ?? '?'} (no asociado al tracker)`;
    const anulada = anuladaEnFaktia(c) ? ' Está anulada.' : '';
    const sobreCargo = cargo
      ? ` Cubre el mes del cargo "${cargo.concept}", que la CC no tiene marcado como facturado: al imputar un cobro puede emitir otra.`
      : '';
    anotar(
      '3. Emitida en Faktia y desconocida en la CC',
      clienteTracker,
      `${c.tipo} ${numeroDe(c)} del ${c.fechaEmision}, período ${mes}, total ${c.moneda} ${c.importes?.total}.${anulada}${sobreCargo}`,
      clienteTracker ? {} : { cliente: quien },
    );
  }

  // 4. Clientes que facturan sin asociar en Faktia.
  const conMovimientos = new Set(tracker.movimientos.map((m) => m.client_id));
  for (const c of tracker.clientes) {
    if (!conMovimientos.has(c.id) || c.billing_document === 'recibo') continue;
    if (!faktia.vinculados.has(c.id)) {
      anotar('4. Cliente que factura y no está asociado en Faktia', c.id, 'Tiene movimientos en la CC y se le emite factura, pero no está asociado a ningún cliente de Faktia.');
    }
  }

  return {
    resumen: {
      facturasDeLaCcRevisadas: revisadas,
      comprobantesEnFaktia: conocidosPorId.size,
      emitidosEnFaktiaSinCc: soloEnFaktia,
      diferencias: hallazgos.length,
    },
    hallazgos,
  };
}

// ── Main ───────────────────────────────────────────────────────────────────

async function main() {
  const salida = (() => {
    const i = process.argv.indexOf('--json');
    return i > -1 ? process.argv[i + 1] : null;
  })();
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL en el .env.');

  const faktia = clienteFaktia();
  const pg = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
  });
  await pg.connect();
  try {
    const base = new URL(process.env.DATABASE_URL);
    console.log(`Tracker: base "${base.pathname.slice(1)}" en ${base.hostname}`);
    console.log(`Faktia:  ${faktia.base}`);
    console.log('Despertando Faktia (puede tardar un minuto)…');
    await faktia.despertar();

    // Todas las lecturas en una transacción READ ONLY: Postgres rechaza cualquier escritura.
    await pg.query('BEGIN TRANSACTION READ ONLY');
    const tracker = await leerTracker(pg);
    await pg.query('COMMIT');
    const ids = new Set();
    for (const i of tracker.imputaciones) if (i.comprobante_id && i.documento === 'factura') ids.add(i.comprobante_id);
    for (const m of tracker.movimientos) {
      for (const p of [...(m.comprobantes_previos ?? []), ...(m.comprobantes_anulados ?? [])]) {
        if (!p.adjuntoPath) ids.add(p.comprobanteId);
      }
    }
    const todos = await faktia.todosLosComprobantes();
    const porId = new Map(todos.map((c) => [c.id, c]));
    for (const id of ids) if (!porId.has(id)) porId.set(id, await faktia.comprobante(id));
    const refs = tracker.clientes.flatMap((c) => [
      c.id,
      ...(Array.isArray(c.billing_accounts) ? c.billing_accounts : []).map((a) => `${c.id}/${a.id}`),
    ]);
    const vinculados = await faktia.clientesPorReferencia(refs);

    const r = comparar(tracker, { porId, todos, vinculados });
    console.log('');
    console.log(`Facturas de la CC revisadas: ${r.resumen.facturasDeLaCcRevisadas}`);
    console.log(`Comprobantes en Faktia:      ${r.resumen.comprobantesEnFaktia}`);
    console.log(`Diferencias:                 ${r.resumen.diferencias}`);
    const grupos = new Map();
    for (const h of r.hallazgos) grupos.set(h.grupo, [...(grupos.get(h.grupo) ?? []), h]);
    for (const [grupo, hs] of [...grupos].sort()) {
      console.log(`\n${grupo} (${hs.length})`);
      for (const h of hs) console.log(`  - ${h.cliente}: ${h.detalle}`);
    }
    if (!r.hallazgos.length) console.log('\nTodo coincide.');
    if (salida) {
      fs.writeFileSync(salida, JSON.stringify(r, null, 2));
      console.log(`\nDetalle guardado en ${salida}`);
    }
  } finally {
    await pg.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { comparar };
