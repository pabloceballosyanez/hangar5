/**
 * Backfill de Order.entregadoAt (Hora de entrega para estado de cuenta).
 *
 * Qué hace:
 *   Encuentra todas las órdenes con `status = 'SERVED'` y `entregadoAt IS NULL`
 *   que tienen al menos un evento `OrderStatusEvent` con `toStatus = 'SERVED'`,
 *   y rellena `Order.entregadoAt` con el `timestamp` del primer evento SERVED
 *   de esa orden (el momento real en que se entregó físicamente, excluyendo
 *   eventos posteriores SERVED→SERVED de "Cobro registrado").
 *
 * Seguridad:
 *   - Por defecto corre en --dry-run (no modifica la base).
 *   - Para ejecutar de verdad se requiere:
 *       --execute --confirm=BACKFILL-ENTREGADO-AT-H5
 *     (o simplemente --confirm=BACKFILL-ENTREGADO-AT-H5 sin --dry-run).
 *   - Es 100% idempotente: correrlo dos veces no vuelve a tocar órdenes ya marcadas.
 *
 * Uso:
 *   DATABASE_URL="file:/ruta/a/db" npx tsx scripts/backfill-entregado-at.ts --dry-run
 *   DATABASE_URL="file:/ruta/a/db" npx tsx scripts/backfill-entregado-at.ts --execute --confirm=BACKFILL-ENTREGADO-AT-H5
 */

import { prisma } from "@/lib/prisma";

function fmtFechaMx(d: Date): string {
  return new Intl.DateTimeFormat("es-MX", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "America/Mexico_City",
  }).format(d);
}

async function main() {
  const args = process.argv.slice(2);
  const explicitDryRun = args.includes("--dry-run");
  const wantsExecute = args.includes("--execute");
  const confirmed = args.includes("--confirm=BACKFILL-ENTREGADO-AT-H5");
  const dryRun = explicitDryRun || (!wantsExecute && !confirmed);

  if (wantsExecute && !confirmed) {
    console.error(
      "ERROR: Para ejecutar el backfill real debes pasar --execute --confirm=BACKFILL-ENTREGADO-AT-H5"
    );
    process.exit(1);
  }

  console.log("===================================================================");
  console.log(
    dryRun
      ? "BACKFILL Order.entregadoAt — MODO DRY-RUN (NO SE MODIFICA NADA)"
      : "BACKFILL Order.entregadoAt — MODO EJECUCION REAL"
  );
  console.log(`Base de datos: ${process.env.DATABASE_URL || "file:./prisma/dev.db"}`);
  console.log("===================================================================\n");

  // Leer en dos consultas separadas (sin nested include) para evitar P2029
  // (límite de parámetros SQLite en IN (...) cuando hay >999 órdenes).
  const candidatas = await prisma.order.findMany({
    where: {
      status: "SERVED",
      entregadoAt: null,
    },
    select: {
      id: true,
      source: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const eventosPorOrden = new Map<
    string,
    Array<{ id: string; fromStatus: string; timestamp: Date }>
  >();

  const CHUNK = 400;
  for (let i = 0; i < candidatas.length; i += CHUNK) {
    const ids = candidatas.slice(i, i + CHUNK).map((o) => o.id);
    const evs = await prisma.orderStatusEvent.findMany({
      where: {
        orderId: { in: ids },
        toStatus: "SERVED",
      },
      select: { id: true, orderId: true, fromStatus: true, timestamp: true },
      orderBy: [{ timestamp: "asc" }, { id: "asc" }],
    });
    for (const ev of evs) {
      let lista = eventosPorOrden.get(ev.orderId);
      if (!lista) {
        lista = [];
        eventosPorOrden.set(ev.orderId, lista);
      }
      lista.push(ev);
    }
  }

  const aActualizar: Array<{
    orderId: string;
    source: string;
    createdAt: Date;
    entregadoAt: Date;
  }> = [];
  const sinEvento: string[] = [];

  for (const o of candidatas) {
    const statusEvents = eventosPorOrden.get(o.id) ?? [];
    // Preferir el primer evento donde fromStatus !== 'SERVED' (entrega física real);
    // si no hubiera, el primer evento toStatus='SERVED'.
    const ev =
      statusEvents.find((e) => e.fromStatus !== "SERVED") ?? statusEvents[0];
    if (!ev) {
      sinEvento.push(o.id);
      continue;
    }
    aActualizar.push({
      orderId: o.id,
      source: o.source,
      createdAt: o.createdAt,
      entregadoAt: ev.timestamp,
    });
  }

  const porFuente = new Map<string, number>();
  for (const x of aActualizar) {
    porFuente.set(x.source, (porFuente.get(x.source) ?? 0) + 1);
  }

  console.log("--- RESUMEN DE ORDENES SERVED CON entregadoAt=NULL ---");
  console.log(`  Candidatas totales (status=SERVED, entregadoAt=NULL): ${candidatas.length}`);
  console.log(`  Con evento OrderStatusEvent(toStatus='SERVED'):       ${aActualizar.length}`);
  console.log(`  Sin evento SERVED (se omiten):                        ${sinEvento.length}`);
  for (const [src, cnt] of porFuente.entries()) {
    console.log(`    · ${src}: ${cnt}`);
  }

  if (aActualizar.length > 0) {
    console.log("\nMuestra (primeras 5):");
    for (const item of aActualizar.slice(0, 5)) {
      console.log(
        `  order=${item.orderId} (${item.source}) creada=${fmtFechaMx(item.createdAt)} -> entregadoAt=${fmtFechaMx(item.entregadoAt)}`
      );
    }
  }

  if (dryRun) {
    console.log("\nDRY-RUN completado. Ninguna orden fue modificada.");
    console.log(
      "Para aplicar de verdad ejecuta:\n  npx tsx scripts/backfill-entregado-at.ts --execute --confirm=BACKFILL-ENTREGADO-AT-H5"
    );
    await prisma.$disconnect();
    return;
  }

  console.log("\nAplicando backfill en lotes transaccionales...");
  const LOTE = 200;
  let actualizadas = 0;
  for (let i = 0; i < aActualizar.length; i += LOTE) {
    const lote = aActualizar.slice(i, i + LOTE);
    await prisma.$transaction(
      lote.map((item) =>
        prisma.order.update({
          where: { id: item.orderId },
          data: { entregadoAt: item.entregadoAt },
        })
      )
    );
    actualizadas += lote.length;
  }

  const restantes = await prisma.order.count({
    where: {
      status: "SERVED",
      entregadoAt: null,
    },
  });

  console.log(`Backfill completado: ${actualizadas} órdenes actualizadas.`);
  console.log(`Verificación: órdenes SERVED con entregadoAt=NULL restantes = ${restantes}`);

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("ERROR:", err);
  await prisma.$disconnect();
  process.exit(1);
});
