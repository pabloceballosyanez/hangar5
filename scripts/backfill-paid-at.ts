/**
 * Backfill de Order.paidAt (Hallazgo #8 de la auditoría de cuentas).
 *
 * Qué hace:
 *   Encuentra todas las órdenes válidas (no CANCELLED, DRAFT ni PENDING_PAYMENT)
 *   que tienen `Order.paidAt IS NULL` pero ya cuentan con al menos un
 *   `Payment` con `status = 'COMPLETED'`, y rellena `Order.paidAt` con el
 *   `Payment.createdAt` del primer pago COMPLETED de esa orden (o `paidAt` si
 *   existe — en este proyecto `createdAt` siempre está presente y coincide).
 *
 * Seguridad:
 *   - Por defecto corre en --dry-run (no modifica la base).
 *   - Para ejecutar de verdad se requiere:
 *       --execute --confirm=BACKFILL-PAID-AT-H5
 *   - Es 100% idempotente: correrlo dos veces no vuelve a tocar órdenes ya marcadas.
 *
 * Uso:
 *   DATABASE_URL="file:/ruta/a/db" npx tsx scripts/backfill-paid-at.ts
 *   DATABASE_URL="file:/ruta/a/db" npx tsx scripts/backfill-paid-at.ts --execute --confirm=BACKFILL-PAID-AT-H5
 */

import { prisma } from "@/lib/prisma";

function fmtPesos(centavos: number): string {
  return `$${(centavos / 100).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function main() {
  const args = process.argv.slice(2);
  const wantsExecute = args.includes("--execute");
  const confirmed = args.includes("--confirm=BACKFILL-PAID-AT-H5");
  const dryRun = !wantsExecute || args.includes("--dry-run");

  if (wantsExecute && !confirmed) {
    console.error(
      "ERROR: Para ejecutar el backfill real debes pasar --execute --confirm=BACKFILL-PAID-AT-H5"
    );
    process.exit(1);
  }

  console.log("===================================================================");
  console.log(
    dryRun
      ? "BACKFILL Order.paidAt — MODO DRY-RUN (NO SE MODIFICA NADA)"
      : "BACKFILL Order.paidAt — MODO EJECUCION REAL"
  );
  console.log(`Base de datos: ${process.env.DATABASE_URL || "file:./prisma/dev.db"}`);
  console.log("===================================================================\n");

  // Seleccionar todas las órdenes válidas con paidAt IS NULL que ya tienen Payment COMPLETED
  const candidatas = await prisma.order.findMany({
    where: {
      paidAt: null,
      status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
      payments: { some: { status: "COMPLETED" } },
    },
    select: {
      id: true,
      status: true,
      source: true,
      total: true,
      createdAt: true,
      payments: {
        where: { status: "COMPLETED" },
        select: { id: true, method: true, amount: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
    orderBy: { createdAt: "asc" },
  });

  // Desglose por estado y tipo de pago
  let contadoCount = 0;
  let contadoTotal = 0;
  let aCuentaCount = 0;
  let aCuentaTotal = 0;
  let statusPaidCount = 0;
  let statusPaidTotal = 0;

  const aActualizar: Array<{ orderId: string; fechaPago: Date; status: string; total: number }> = [];

  for (const o of candidatas) {
    const primerPago = o.payments[0];
    if (!primerPago) continue;
    aActualizar.push({
      orderId: o.id,
      fechaPago: primerPago.createdAt,
      status: o.status,
      total: o.total,
    });
    if (o.status === "PAID") {
      statusPaidCount++;
      statusPaidTotal += o.total;
    } else if (o.payments.every((p) => p.method === "ON_ACCOUNT")) {
      aCuentaCount++;
      aCuentaTotal += o.total;
    } else {
      contadoCount++;
      contadoTotal += o.total;
    }
  }

  const totalCentavos = aActualizar.reduce((s, x) => s + x.total, 0);

  console.log("--- RESUMEN DE ORDENES A ACTUALIZAR ---");
  console.log(`  No-PAID contado (CASH/CARD/TRANSFER/MP): ${contadoCount} órdenes (${fmtPesos(contadoTotal)})`);
  console.log(`  No-PAID a cuenta (ON_ACCOUNT):           ${aCuentaCount} órdenes (${fmtPesos(aCuentaTotal)})`);
  console.log(`  Con status='PAID' pero paidAt=NULL:      ${statusPaidCount} órdenes (${fmtPesos(statusPaidTotal)})`);
  console.log(`  TOTAL a rellenar Order.paidAt:           ${aActualizar.length} órdenes (${fmtPesos(totalCentavos)})`);

  if (aActualizar.length > 0) {
    console.log("\nMuestra (primeras 5):");
    for (const item of aActualizar.slice(0, 5)) {
      console.log(
        `  order=${item.orderId} status=${item.status} total=${fmtPesos(item.total)} -> paidAt=${item.fechaPago.toISOString()}`
      );
    }
  }

  if (dryRun) {
    console.log("\nDRY-RUN completado. Ninguna orden fue modificada.");
    console.log(
      "Para aplicar de verdad ejecuta:\n  npx tsx scripts/backfill-paid-at.ts --execute --confirm=BACKFILL-PAID-AT-H5"
    );
    await prisma.$disconnect();
    return;
  }

  console.log("\nAplicando backfill en transacción...");
  await prisma.$transaction(async (tx) => {
    for (const item of aActualizar) {
      await tx.order.update({
        where: { id: item.orderId },
        data: { paidAt: item.fechaPago },
      });
    }
  });

  const restantes = await prisma.order.count({
    where: {
      paidAt: null,
      status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
      payments: { some: { status: "COMPLETED" } },
    },
  });

  console.log(`Backfill completado: ${aActualizar.length} órdenes actualizadas.`);
  console.log(`Verificación: órdenes pagadas con paidAt=NULL restantes = ${restantes}`);

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("ERROR:", err);
  await prisma.$disconnect();
  process.exit(1);
});
