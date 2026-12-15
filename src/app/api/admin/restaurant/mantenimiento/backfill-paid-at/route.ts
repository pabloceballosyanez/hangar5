import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/mantenimiento/backfill-paid-at
 *
 * Rellena `Order.paidAt` en las órdenes que YA tienen un Payment COMPLETED
 * pero cuya fecha de pago quedó vacía.
 *
 * ── Por qué ─────────────────────────────────────────────────────────────
 * El bug de la auditoría (#8): al cobrar en efectivo o tarjeta nunca se
 * escribía `paidAt`. Quedaron 605 órdenes cobradas al contado con paidAt
 * NULL — y al no saber el sistema que ya estaban pagadas, al volver a pulsar
 * "Cobrar" se creaba otro Payment.  Esa era la causa de los $3,455 de pagos
 * duplicados que se limpiaron el 14-dic.
 *
 * El código ya no tiene ese hueco (arreglado en b18cb2a). Esto solo deja la
 * base coherente: marca las que ya estaban pagadas.
 *
 * No cambia dinero: ni saldos, ni pagos, ni libros. Solo la fecha en que una
 * orden se dio por pagada — tomada del primer Payment COMPLETED de esa orden.
 *
 * ── Seguridad ───────────────────────────────────────────────────────────
 * Exige { confirmar: "BACKFILL-PAID-AT" }.  Idempotente: solo toca las que
 * tienen paidAt NULL, así que correrlo dos veces no cambia nada.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.confirmar !== "BACKFILL-PAID-AT") {
      return NextResponse.json(
        { error: "Falta confirmar. Manda { confirmar: \"BACKFILL-PAID-AT\" }" },
        { status: 400 }
      );
    }
    const dryRun = body?.dryRun === true;

    /* Órdenes válidas que tienen al menos un pago COMPLETED y paidAt vacío. */
    const pendientes = await prisma.order.findMany({
      where: {
        paidAt: null,
        status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
        payments: { some: { status: "COMPLETED" } },
      },
      select: {
        id: true,
        total: true,
        status: true,
        payments: {
          where: { status: "COMPLETED" },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true, method: true, amount: true },
        },
      },
    });

    /* La fecha es la del primer pago COMPLETED de esa orden. */
    const aMarcar = pendientes
      .map((o) => ({
        id: o.id,
        total: o.total,
        status: o.status,
        paidAt: o.payments[0]?.createdAt ?? null,
        metodos: o.payments.map((p) => p.method),
      }))
      .filter((o) => o.paidAt !== null);

    const totalPesos = aMarcar.reduce((s, o) => s + o.total, 0) / 100;

    if (dryRun) {
      return NextResponse.json({
        ok: true,
        dryRun: true,
        pendientes: aMarcar.length,
        dineroCentavos: aMarcar.reduce((s, o) => s + o.total, 0),
        dineroPesos: totalPesos,
        muestra: aMarcar.slice(0, 8),
      });
    }

    /* En lotes, dentro de transacciones, para no dejar la base a medias. */
    const LOTE = 100;
    let marcadas = 0;
    for (let i = 0; i < aMarcar.length; i += LOTE) {
      const lote = aMarcar.slice(i, i + LOTE);
      await prisma.$transaction(
        lote.map((o) =>
          prisma.order.update({
            where: { id: o.id },
            data: { paidAt: o.paidAt },
          })
        )
      );
      marcadas += lote.length;
    }

    const restantes = await prisma.order.count({
      where: {
        paidAt: null,
        status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
        payments: { some: { status: "COMPLETED" } },
      },
    });

    return NextResponse.json({
      ok: true,
      dryRun: false,
      marcadas,
      dineroPesos: totalPesos,
      pendientesRestantes: restantes,
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message ?? "Error en el backfill" },
      { status: 500 }
    );
  }
}
