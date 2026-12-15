/**
 * Limpieza de datos de la auditoría de cuentas (Hangar 5 — Producción).
 *
 * Qué limpia (EXACTAMENTE Hallazgos #1, #2 y #3 de /tmp/neon-auditoria-cuentas.md):
 *   1. Hallazgo #1: 11 CustomerLedgerEntry CHARGE duplicados/triplicados ($1,945.00)
 *      en 10 sesiones de 9 clientes. NUNCA toca el cargo original.
 *   2. Hallazgo #2: 37 Payment COMPLETED duplicados/octuplicados ($3,455.00)
 *      en 23 órdenes (17 sesiones). Conserva el primer Payment cronológico
 *      de cada orden y elimina únicamente los sobrantes.
 *   3. Hallazgo #3: 23 Payment fantasma históricos del bug viejo ($3,885.00,
 *      del 22 al 25 de noviembre de 2026: orderId IS NULL y serviceSessionId
 *      IS NOT NULL en sesiones que ya tienen Payment por orden).
 *
 * NO toca:
 *   - Hallazgo #4 (5 sesiones abiertas — trabajo operativo de transferencia).
 *   - Hallazgo #5 (abonos de $100 y $989.81 a Pablo Ceballos — pruebas suyas).
 *   - Hallazgo #8 (backfill de Order.paidAt — vive aparte en scripts/backfill-paid-at.ts).
 *
 * Seguridad:
 *   - Por defecto corre en --dry-run (solo lectura, no borra nada).
 *   - Para ejecutar de verdad se requiere EXPLICITAMENTE:
 *       --execute --confirm=LIMPIAR-AUDITORIA-H5
 *   - Corre todo dentro de una única transacción de Prisma.
 *   - Verifica antes/después por cliente y comprueba el cuadre final de cartera:
 *       29 deudores por $30,705.00, 2 saldos a favor (-$1,129.81 y -$695.00),
 *       neto $28,880.19 (al corte auditado).
 *
 * Uso:
 *   DATABASE_URL="file:/ruta/a/db" npx tsx scripts/limpieza-auditoria.ts
 *   DATABASE_URL="file:/ruta/a/db" npx tsx scripts/limpieza-auditoria.ts --dry-run
 *   DATABASE_URL="file:/ruta/a/db" npx tsx scripts/limpieza-auditoria.ts --execute --confirm=LIMPIAR-AUDITORIA-H5
 */

import { prisma } from "@/lib/prisma";

function fmtPesos(centavos: number): string {
  const signo = centavos < 0 ? "-" : "";
  const abs = Math.abs(centavos) / 100;
  return `${signo}$${abs.toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtFechaMx(d: Date): string {
  // America/Mexico_City es UTC-6 fijo
  const mx = new Date(d.getTime() - 6 * 60 * 60 * 1000);
  return mx.toISOString().replace("T", " ").slice(0, 19);
}

// ── Lista exacta de los 11 CustomerLedgerEntry duplicados del Hallazgo #1 ──
// Cada entrada incluye su originalId para verificar en DB que el original
// existe y NUNCA se borra.
interface DuplicadoLedger {
  cliente: string;
  sessionId: string;
  originalId: string;
  duplicadoId: string;
  montoEsperado: number; // centavos
}

const HALLAZGO_1_DUPLICADOS: DuplicadoLedger[] = [
  {
    cliente: "Kenji Hochuli Ueda",
    sessionId: "cmx3ip1me0018dvkop9pxy48t",
    originalId: "cmx3ipeg3001fdvkoq57ekp7x",
    duplicadoId: "cmx3lonh70002dwkbwl12o78i",
    montoEsperado: 4000,
  },
  {
    cliente: "Alexander Vallancourt",
    sessionId: "cmx9np5p90119e1jxo2895u78",
    originalId: "cmx9npfbm011le1jxd6vl01xd",
    duplicadoId: "cmx9npns2011se1jxfpnbezv8",
    montoEsperado: 5500,
  },
  {
    cliente: "Joaquin Hubbard (alumno)",
    sessionId: "cmxascins01q3e1jx9zsg6yyc",
    originalId: "cmxasdeap01qfe1jxxn5et8he",
    duplicadoId: "cmxasdmhn01qme1jxonjunbmx",
    montoEsperado: 1500,
  },
  {
    cliente: "Pablo Ceballos",
    sessionId: "cmxati6ld01txe1jxagx2t1co",
    originalId: "cmxatij9201u7e1jxfptpxfil",
    duplicadoId: "cmxauyvn901xee1jxptovfc76",
    montoEsperado: 4000,
  },
  {
    cliente: "Eli Maly",
    sessionId: "cmxb2ywj902dqe1jxondxb9ts",
    originalId: "cmxb33h2a02e1e1jx2rb6g043",
    duplicadoId: "cmxb33qh002e8e1jxm4yyfw2f",
    montoEsperado: 12000,
  },
  {
    cliente: "Reynaldo Martinez Cano",
    sessionId: "cmxdlr0oz04bbe1jxwu26r558",
    originalId: "cmxdlshdk04cee1jxoqhxbw6h",
    duplicadoId: "cmxdlsmhe04cge1jxk4c833q5",
    montoEsperado: 11000,
  },
  {
    cliente: "Reynaldo Martinez Cano",
    sessionId: "cmxdlr0oz04bbe1jxwu26r558",
    originalId: "cmxdlshdk04cee1jxoqhxbw6h",
    duplicadoId: "cmxdlsr4704cke1jxmb1o9oa6",
    montoEsperado: 11000,
  },
  {
    cliente: "Reynaldo Martinez Cano",
    sessionId: "cmxe2byk204rye1jxieil8m81",
    originalId: "cmxe2dvhk04t9e1jx1ha49041",
    duplicadoId: "cmxe2gfx604u0e1jx7ucd6tp7",
    montoEsperado: 47500,
  },
  {
    cliente: "Eduardo Hugo Porter",
    sessionId: "cmxficatz00hof6obp4zb6i1k",
    originalId: "cmxfid2c800ijf6obck68kxu5",
    duplicadoId: "cmxfify9800k0f6obmytqzcv9",
    montoEsperado: 20500,
  },
  {
    cliente: "Miguel y Sonia",
    sessionId: "cmxfiewbw00iof6obqo6gxmzw",
    originalId: "cmxfifspw00jtf6obwfy1gw94",
    duplicadoId: "cmxfig6uz00k6f6obpgvh1816",
    montoEsperado: 45500,
  },
  {
    cliente: "Matt Jenci glamping",
    sessionId: "cmxfj65fo00n6f6oba21ozmpd",
    originalId: "cmxfj6sff00nrf6obat3ep9au",
    duplicadoId: "cmxfj70sb00nwf6obzuk8m4og",
    montoEsperado: 32000,
  },
];

// Saldos esperados al corte de la auditoría para los 9 clientes (en centavos)
const SALDOS_ESPERADOS_CORTE: Record<string, { antes: number; despues: number }> = {
  "Miguel y Sonia": { antes: 100000, despues: 54500 },
  "Alexander Vallancourt": { antes: 123500, despues: 118000 },
  "Reynaldo Martinez Cano": { antes: 0, despues: -69500 },
  "Pablo Ceballos": { antes: -108981, despues: -112981 },
  "Matt Jenci glamping": { antes: 122500, despues: 90500 },
  "Eduardo Hugo Porter": { antes: 57000, despues: 36500 },
  "Eli Maly": { antes: 438000, despues: 426000 },
  "Kenji Hochuli Ueda": { antes: 48000, despues: 44000 },
  "Joaquin Hubbard (alumno)": { antes: 208000, despues: 206500 },
};

// ── Lista exacta de las 23 órdenes del Hallazgo #2 (37 pagos sobrantes, $3,455) ──
const HALLAZGO_2_ORDENES: string[] = [
  "cmwwfyfbo0004dtowsj4cwxr9",
  "cmwwfyvn1000gdtow1k9ni6fx",
  "cmx3jzioc001ldvkopet08tfz",
  "cmx53msif007tdul63jnfznmm",
  "cmx6gmse600qtdul6nnqiit9g",
  "cmx6h1gmb00rhdul6uthws366",
  "cmx6io5px00vldul6hfnlbid8",
  "cmx7xj0bv0044e1jxcf793ey5",
  "cmxc8yzdz037ne1jxywgr0zwt",
  "cmxca8lmb03ate1jxidtgnym5",
  "cmxcgroms03tme1jx77z135ox",
  "cmxgym1f000r5ezj6iogldcjz",
  "cmxjcek3f0171ezj64oew08th",
  "cmxjeb0pl01bvezj6ghluv7mf",
  "cmxkvb3yu02jlezj64b4ozan0",
  "cmxm482n303brezj6d7o158c5",
  "cmxm7indw03hyezj6mafusogy",
  "cmxm7j6k803i7ezj6ppkuyamo",
  "cmxm8ga2y000fg9mwc8omp4ff",
  "cmxm978a4002tg9mw2v5ereuq",
  "cmxm97grg0032g9mw7ec4j7yo",
  "cmxmalldt006tg9mwu0o85ikg",
  "cmxmay1r40082g9mwudxpophd",
];

// ── Lista exacta de los 23 Payment fantasma del Hallazgo #3 ($3,885) ──
const HALLAZGO_3_PAYMENT_IDS: string[] = [
  "cmwsr5oct000sduifrk655zfq",
  "cmwtq3hhf000jdxj355wqhrb0",
  "cmwtq5gul001jdxj3rug7mu83",
  "cmwtq82y60026dxj3ul4tc6ee",
  "cmwtq9z20002idxj3za02gf0q",
  "cmwtqck6u0030dxj3cg6fhlvu",
  "cmwtqdx5o003cdxj3d2curxcm",
  "cmwv5pj20000iduj2dhckjymk",
  "cmwv5ujee0019duj2hdmxv6w0",
  "cmwv5wo3t0026duj2qtyq7sjl",
  "cmwv600ca0036duj2a9h2a1xb",
  "cmwv60xw9003tduj2y93ilwml",
  "cmwv622dm004eduj2alzhp3c6",
  "cmwv62xix004vduj24fkr79jg",
  "cmwv63h9w005aduj208zp100m",
  "cmwv65og2005nduj2xuq5ckx8",
  "cmwva62sm000xdyko2su8kazv",
  "cmwvccogu002fdyko2ckylxne",
  "cmwvcddkq002sdykoqc7n6xau",
  "cmwvgvqvt005sdykofekzg2f3",
  "cmwvgx4uv006adyko5db7ibze",
  "cmwwfzc42000sdtowa4yqcha1",
  "cmwwg1msk000xdtowxdfzyxcc",
];

async function resumenCartera() {
  const entries = await prisma.customerLedgerEntry.findMany({
    select: {
      customerId: true,
      amount: true,
      customer: { select: { name: true } },
    },
  });
  const porCliente = new Map<string, { name: string; saldo: number }>();
  for (const e of entries) {
    const prev = porCliente.get(e.customerId);
    if (prev) {
      prev.saldo += e.amount;
    } else {
      porCliente.set(e.customerId, { name: e.customer.name.trim(), saldo: e.amount });
    }
  }
  const deudores = [...porCliente.values()].filter((c) => c.saldo > 0);
  const aFavor = [...porCliente.values()].filter((c) => c.saldo < 0);
  const totalDeuda = deudores.reduce((s, c) => s + c.saldo, 0);
  const totalAFavor = aFavor.reduce((s, c) => s + c.saldo, 0);
  const neto = totalDeuda + totalAFavor;
  return { porCliente, deudores, aFavor, totalDeuda, totalAFavor, neto };
}

async function totalCobradoReal(): Promise<{ count: number; total: number }> {
  const agg = await prisma.payment.aggregate({
    where: { status: "COMPLETED", method: { not: "ON_ACCOUNT" } },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return { count: agg._count._all, total: agg._sum.amount ?? 0 };
}

async function main() {
  const args = process.argv.slice(2);
  const wantsExecute = args.includes("--execute");
  const confirmArg = args.find((a) => a.startsWith("--confirm="));
  const confirmed = confirmArg === "--confirm=LIMPIAR-AUDITORIA-H5";
  const dryRun = !wantsExecute || args.includes("--dry-run");

  if (wantsExecute && !confirmed) {
    console.error(
      "ERROR: Para ejecutar el borrado real debes pasar --execute --confirm=LIMPIAR-AUDITORIA-H5"
    );
    process.exit(1);
  }

  console.log("===================================================================");
  console.log(
    dryRun
      ? "LIMPIEZA AUDITORIA H5 — MODO DRY-RUN (NO SE BORRA NADA)"
      : "LIMPIEZA AUDITORIA H5 — MODO EJECUCION REAL"
  );
  console.log(`Base de datos: ${process.env.DATABASE_URL || "file:./prisma/dev.db"}`);
  console.log("===================================================================\n");

  const carteraAntes = await resumenCartera();
  const cobradoAntes = await totalCobradoReal();

  console.log("--- ESTADO INICIAL ---");
  console.log(
    `Cartera: ${carteraAntes.deudores.length} deudores por ${fmtPesos(carteraAntes.totalDeuda)}, ` +
      `${carteraAntes.aFavor.length} saldo(s) a favor por ${fmtPesos(carteraAntes.totalAFavor)}, ` +
      `neto ${fmtPesos(carteraAntes.neto)}`
  );
  console.log(
    `Cobrado en Payment (COMPLETED, sin ON_ACCOUNT): ${cobradoAntes.count} pagos por ${fmtPesos(cobradoAntes.total)}\n`
  );

  // ── 1. Validar Hallazgo #1 ──────────────────────────────────────────
  console.log("=== HALLAZGO #1: 11 CustomerLedgerEntry CHARGE duplicados ===");
  const idsLedgerABorrar: Array<{
    id: string;
    customerId: string;
    cliente: string;
    sessionId: string;
    amount: number;
    createdAt: Date;
    originalId: string;
  }> = [];

  for (const item of HALLAZGO_1_DUPLICADOS) {
    if (item.duplicadoId === item.originalId) {
      throw new Error(`ERROR DE SEGURIDAD: duplicadoId === originalId (${item.duplicadoId})`);
    }
    const original = await prisma.customerLedgerEntry.findUnique({
      where: { id: item.originalId },
    });
    if (!original) {
      throw new Error(
        `ABORTADO: No existe el cargo ORIGINAL ${item.originalId} (${item.cliente}). Nunca se borra un duplicado sin verificar su original.`
      );
    }
    const dup = await prisma.customerLedgerEntry.findUnique({
      where: { id: item.duplicadoId },
      include: { customer: { select: { name: true } } },
    });
    if (!dup) {
      console.log(
        `  [OMITIDO - ya no existe] ${item.duplicadoId} (${item.cliente}, ${fmtPesos(item.montoEsperado)})`
      );
      continue;
    }
    if (dup.type !== "CHARGE" || dup.serviceSessionId !== item.sessionId) {
      throw new Error(
        `ABORTADO: ${dup.id} no coincide con tipo=CHARGE o sessionId=${item.sessionId}`
      );
    }
    if (dup.amount !== item.montoEsperado) {
      throw new Error(
        `ABORTADO: ${dup.id} tiene monto ${dup.amount}, esperaba ${item.montoEsperado}`
      );
    }

    idsLedgerABorrar.push({
      id: dup.id,
      customerId: dup.customerId,
      cliente: dup.customer.name.trim(),
      sessionId: item.sessionId,
      amount: dup.amount,
      createdAt: dup.createdAt,
      originalId: item.originalId,
    });
    console.log(
      `  [BORRAR] ${dup.id} | ${dup.customer.name.trim()} | sesion=${item.sessionId} | ` +
        `monto=${fmtPesos(dup.amount)} | fecha_mx=${fmtFechaMx(dup.createdAt)} | conserva original=${item.originalId}`
    );
  }
  const totalH1 = idsLedgerABorrar.reduce((s, x) => s + x.amount, 0);
  console.log(`  Subtotal Hallazgo #1: ${idsLedgerABorrar.length} registros, ${fmtPesos(totalH1)}\n`);

  // Proyección de saldos por cliente (los 9 del Hallazgo #1)
  console.log("--- IMPACTO EN SALDOS DE LOS 9 CLIENTES ---");
  const deltaPorClienteId = new Map<string, number>();
  for (const x of idsLedgerABorrar) {
    deltaPorClienteId.set(x.customerId, (deltaPorClienteId.get(x.customerId) ?? 0) + x.amount);
  }
  const clientesAfectadosInfo: Array<{
    customerId: string;
    nombre: string;
    antes: number;
    despuesEsperado: number;
  }> = [];
  for (const [customerId, delta] of deltaPorClienteId.entries()) {
    const actual = carteraAntes.porCliente.get(customerId);
    const nombre = actual?.name ?? customerId;
    const antes = actual?.saldo ?? 0;
    const despues = antes - delta;
    clientesAfectadosInfo.push({ customerId, nombre, antes, despuesEsperado: despues });
    const ref = SALDOS_ESPERADOS_CORTE[nombre];
    const notaRef = ref
      ? despues === ref.despues
        ? " [CUADRA CON REPORTE]"
        : ` [NOTA: reporte esperaba ${fmtPesos(ref.despues)} al corte 14-dic]`
      : "";
    console.log(
      `  ${nombre.padEnd(26)} ${fmtPesos(antes).padStart(11)} -> ${fmtPesos(despues).padStart(11)} (libera ${fmtPesos(delta)})${notaRef}`
    );
  }
  console.log("");

  // ── 2. Validar Hallazgo #2 ──────────────────────────────────────────
  console.log("=== HALLAZGO #2: 37 Payment duplicados en 23 órdenes ===");
  const idsPagosH2ABorrar: Array<{
    id: string;
    orderId: string;
    amount: number;
    method: string;
    createdAt: Date;
    conservadoId: string;
  }> = [];

  for (const orderId of HALLAZGO_2_ORDENES) {
    const orden = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        payments: {
          where: { status: "COMPLETED", method: { not: "ON_ACCOUNT" } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
        serviceSession: { select: { label: true, customer: { select: { name: true } } } },
      },
    });
    if (!orden) {
      console.log(`  [AVISO] Orden ${orderId} no encontrada`);
      continue;
    }
    if (orden.payments.length <= 1) {
      console.log(`  [OMITIDO - ya limpia] Orden ${orderId} (${orden.payments.length} pago)`);
      continue;
    }

    const [conservado, ...sobrantes] = orden.payments;
    const sumaAntes = orden.payments.reduce((s, p) => s + p.amount, 0);
    const etiqueta = orden.serviceSession?.customer?.name ?? orden.serviceSession?.label ?? "(sin sesión)";

    // Seguridad: el conservado debe cubrir el total de la orden
    if (conservado.amount < orden.total) {
      throw new Error(
        `ABORTADO: En orden ${orderId}, el primer pago ${conservado.id} (${conservado.amount}) es menor que order.total (${orden.total}). Revisar manualmente.`
      );
    }

    console.log(
      `  Orden ${orderId} (${etiqueta}, total=${fmtPesos(orden.total)}): ` +
        `${orden.payments.length} pagos (${fmtPesos(sumaAntes)}) -> 1 pago (${fmtPesos(conservado.amount)}) | conserva ${conservado.id}`
    );
    for (const p of sobrantes) {
      idsPagosH2ABorrar.push({
        id: p.id,
        orderId,
        amount: p.amount,
        method: p.method,
        createdAt: p.createdAt,
        conservadoId: conservado.id,
      });
      console.log(
        `    [BORRAR] ${p.id} | ${p.method} | ${fmtPesos(p.amount)} | fecha_mx=${fmtFechaMx(p.createdAt)}`
      );
    }
  }
  const totalH2 = idsPagosH2ABorrar.reduce((s, x) => s + x.amount, 0);
  console.log(
    `  Subtotal Hallazgo #2: ${idsPagosH2ABorrar.length} pagos sobrantes, ${fmtPesos(totalH2)}\n`
  );

  // ── 3. Validar Hallazgo #3 ──────────────────────────────────────────
  console.log("=== HALLAZGO #3: 23 Payment fantasma del bug viejo (22-25 nov) ===");
  const idsPagosH3ABorrar: Array<{
    id: string;
    sessionId: string;
    amount: number;
    method: string;
    createdAt: Date;
  }> = [];

  for (const paymentId of HALLAZGO_3_PAYMENT_IDS) {
    const p = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p) {
      console.log(`  [OMITIDO - ya no existe] ${paymentId}`);
      continue;
    }
    if (p.orderId !== null || !p.serviceSessionId || p.method === "ON_ACCOUNT" || p.status !== "COMPLETED") {
      throw new Error(
        `ABORTADO: Payment ${p.id} no cumple criterios de Hallazgo #3 (orderId=${p.orderId}, sessionId=${p.serviceSessionId}, method=${p.method}, status=${p.status})`
      );
    }
    // Verificar que la sesión tiene pagos por orden COMPLETED
    const pagosPorOrden = await prisma.payment.count({
      where: {
        serviceSessionId: p.serviceSessionId,
        orderId: { not: null },
        status: "COMPLETED",
      },
    });
    if (pagosPorOrden === 0) {
      throw new Error(
        `ABORTADO: Sesión ${p.serviceSessionId} del pago ${p.id} no tiene pagos por orden COMPLETED`
      );
    }

    idsPagosH3ABorrar.push({
      id: p.id,
      sessionId: p.serviceSessionId,
      amount: p.amount,
      method: p.method,
      createdAt: p.createdAt,
    });
    console.log(
      `  [BORRAR] ${p.id} | sesion=${p.serviceSessionId} | ${p.method} | ${fmtPesos(p.amount)} | fecha_mx=${fmtFechaMx(p.createdAt)}`
    );
  }
  const totalH3 = idsPagosH3ABorrar.reduce((s, x) => s + x.amount, 0);
  console.log(
    `  Subtotal Hallazgo #3: ${idsPagosH3ABorrar.length} pagos fantasma, ${fmtPesos(totalH3)}\n`
  );

  // ── Resumen total antes de ejecutar ─────────────────────────────────
  const totalPagosABorrar = idsPagosH2ABorrar.length + idsPagosH3ABorrar.length;
  const totalDineroPagos = totalH2 + totalH3;
  console.log("=== RESUMEN DE LIMPIEZA ===");
  console.log(`  Hallazgo #1 (CustomerLedgerEntry): ${idsLedgerABorrar.length} registros  (${fmtPesos(totalH1)})`);
  console.log(`  Hallazgo #2 (Payment duplicados):  ${idsPagosH2ABorrar.length} registros  (${fmtPesos(totalH2)})`);
  console.log(`  Hallazgo #3 (Payment fantasma):    ${idsPagosH3ABorrar.length} registros  (${fmtPesos(totalH3)})`);
  console.log(`  TOTAL Payment a limpiar:           ${totalPagosABorrar} registros  (${fmtPesos(totalDineroPagos)})`);
  console.log(
    `  Cobrado proyectado: ${fmtPesos(cobradoAntes.total)} -> ${fmtPesos(cobradoAntes.total - totalDineroPagos)}`
  );

  if (dryRun) {
    // Calcular proyección de cartera post-borrado sin modificar la DB
    const proy = new Map<string, { name: string; saldo: number }>();
    for (const [cid, info] of carteraAntes.porCliente.entries()) {
      const delta = deltaPorClienteId.get(cid) ?? 0;
      proy.set(cid, { name: info.name, saldo: info.saldo - delta });
    }
    const deudoresProy = [...proy.values()].filter((c) => c.saldo > 0);
    const aFavorProy = [...proy.values()].filter((c) => c.saldo < 0);
    const totalDeudaProy = deudoresProy.reduce((s, c) => s + c.saldo, 0);
    const totalAFavorProy = aFavorProy.reduce((s, c) => s + c.saldo, 0);
    const netoProy = totalDeudaProy + totalAFavorProy;

    console.log("\n--- PROYECCION FINAL DE CARTERA (DRY-RUN) ---");
    console.log(`  Deudores: ${deudoresProy.length} clientes por ${fmtPesos(totalDeudaProy)} (esperado corte: 29 por $30,705.00)`);
    console.log(
      `  Saldos a favor: ${aFavorProy.length} clientes (${aFavorProy
        .map((c) => `${c.name} ${fmtPesos(c.saldo)}`)
        .join(", ")}) (esperado corte: 2: -$1,129.81 y -$695.00)`
    );
    console.log(`  Neto del libro: ${fmtPesos(netoProy)} (esperado corte: $28,880.19)`);
    console.log("\nDRY-RUN completado. Ningún registro fue modificado.");
    console.log(
      "Para aplicar de verdad ejecuta:\n  npx tsx scripts/limpieza-auditoria.ts --execute --confirm=LIMPIAR-AUDITORIA-H5"
    );
    await prisma.$disconnect();
    return;
  }

  // ── EJECUCIÓN REAL EN UNA SOLA TRANSACCIÓN ──────────────────────────
  console.log("\nEjecutando borrado dentro de transacción...");
  const resultado = await prisma.$transaction(async (tx) => {
    const rH1 =
      idsLedgerABorrar.length > 0
        ? await tx.customerLedgerEntry.deleteMany({
            where: { id: { in: idsLedgerABorrar.map((x) => x.id) } },
          })
        : { count: 0 };

    const todosPagosIds = [
      ...idsPagosH2ABorrar.map((x) => x.id),
      ...idsPagosH3ABorrar.map((x) => x.id),
    ];
    const rPagos =
      todosPagosIds.length > 0
        ? await tx.payment.deleteMany({
            where: { id: { in: todosPagosIds } },
          })
        : { count: 0 };

    return { ledgerBorrados: rH1.count, pagosBorrados: rPagos.count };
  });

  console.log(
    `Borrado completado: ${resultado.ledgerBorrados} CustomerLedgerEntry, ${resultado.pagosBorrados} Payment.\n`
  );

  // ── VERIFICACIÓN POST-BORRADO ───────────────────────────────────────
  const carteraDespues = await resumenCartera();
  const cobradoDespues = await totalCobradoReal();

  console.log("--- VERIFICACION POST-BORRADO ---");
  console.log("Saldos reales de los 9 clientes después de limpiar:");
  for (const c of clientesAfectadosInfo) {
    const real = carteraDespues.porCliente.get(c.customerId)?.saldo ?? 0;
    const ok = real === c.despuesEsperado ? "OK" : "MISMATCH";
    console.log(
      `  [${ok}] ${c.nombre.padEnd(26)} antes=${fmtPesos(c.antes).padStart(11)} -> ahora=${fmtPesos(real).padStart(11)}`
    );
  }

  console.log("\nCuadre final de cartera:");
  console.log(
    `  Deudores: ${carteraDespues.deudores.length} por ${fmtPesos(carteraDespues.totalDeuda)}` +
      (carteraDespues.deudores.length === 29 && carteraDespues.totalDeuda === 3070500
        ? " [OK]"
        : " [DIFIERE DEL CORTE 14-DIC]")
  );
  console.log(
    `  Saldos a favor: ${carteraDespues.aFavor.length} (${carteraDespues.aFavor
      .map((c) => `${c.name} ${fmtPesos(c.saldo)}`)
      .join(", ")})`
  );
  console.log(
    `  Neto cartera: ${fmtPesos(carteraDespues.neto)}` +
      (carteraDespues.neto === 2888019 ? " [OK]" : " [DIFIERE DEL CORTE 14-DIC]")
  );
  console.log(
    `  Cobrado en Payment: ${cobradoDespues.count} pagos por ${fmtPesos(cobradoDespues.total)} (liberados ${fmtPesos(cobradoAntes.total - cobradoDespues.total)})`
  );

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("ERROR:", err);
  await prisma.$disconnect();
  process.exit(1);
});
