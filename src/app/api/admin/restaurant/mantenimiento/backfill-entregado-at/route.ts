import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/mantenimiento/backfill-entregado-at
 *
 * Rellena `Order.entregadoAt` en las órdenes SERVED que no lo tienen, con la
 * hora del evento `SERVED` de su historial (`OrderStatusEvent`).
 *
 * ── Por qué ─────────────────────────────────────────────────────────────
 * Pablo: "en el registro deberíamos poner la hora de entrega del producto.
 * Eso aclara mejor la cuenta porque es cuando el cliente tiene en su memoria
 * el consumo."
 *
 * El campo existe y se escribe al entregar (status → SERVED), pero las
 * órdenes anteriores a eso quedaron con entregadoAt = NULL. Verificado:
 * las 1,091 SERVED sin hora tienen todas su evento SERVED en
 * OrderStatusEvent. Es la hora real de entrega.
 *
 * ── Seguridad ───────────────────────────────────────────────────────────
 * Exige { confirmar: "BACKFILL-ENTREGADO-AT" }. Idempotente: solo toca las
 * que tienen entregadoAt NULL. No cambia dinero: solo la fecha de entrega.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.confirmar !== "BACKFILL-ENTREGADO-AT") {
      return NextResponse.json(
        { error: 'Falta confirmar. Manda { confirmar: "BACKFILL-ENTREGADO-AT" }' },
        { status: 400 }
      );
    }
    const dryRun = body?.dryRun === true;

    /* Los IDs primero (barato), y los eventos POR LOTE: traer los 1,091
       con sus eventos anidados rebasa el tope de parámetros de SQLite. */
    const ids = (
      await prisma.order.findMany({
        where: { status: "SERVED", entregadoAt: null },
        select: { id: true },
      })
    ).map((o) => o.id);

    const aMarcar: { id: string; entregadoAt: Date }[] = [];
    const TAM = 300;
    for (let i = 0; i < ids.length; i += TAM) {
      const lote = ids.slice(i, i + TAM);
      const eventos = await prisma.orderStatusEvent.findMany({
        where: { orderId: { in: lote }, toStatus: "SERVED" },
        orderBy: { timestamp: "asc" },
        select: { orderId: true, timestamp: true, fromStatus: true },
      });
      const porOrden = new Map<string, { ts: Date; from: string }[]>();
      for (const e of eventos) {
        if (!porOrden.has(e.orderId)) porOrden.set(e.orderId, []);
        porOrden.get(e.orderId)!.push({ ts: e.timestamp, from: e.fromStatus });
      }
      for (const id of lote) {
        const evs = porOrden.get(id);
        if (!evs || evs.length === 0) continue;
        /* Prioriza un evento que NO venga de SERVED (esa es la entrega
           real; SERVED→SERVED son "cobro registrado"). */
        const entrega = evs.find((e) => e.from !== "SERVED") ?? evs[0];
        aMarcar.push({ id, entregadoAt: entrega.ts });
      }
    }
    const pendientes = ids;

    if (dryRun) {
      return NextResponse.json({
        ok: true,
        dryRun: true,
        candidatas: pendientes.length,
        conEvento: aMarcar.length,
        sinEvento: pendientes.length - aMarcar.length,
        muestra: aMarcar.slice(0, 5),
      });
    }

    const LOTE = 200;
    let marcadas = 0;
    for (let i = 0; i < aMarcar.length; i += LOTE) {
      const lote = aMarcar.slice(i, i + LOTE);
      await prisma.$transaction(
        lote.map((o) =>
          prisma.order.update({
            where: { id: o.id },
            data: { entregadoAt: o.entregadoAt },
          })
        )
      );
      marcadas += lote.length;
    }

    const restantes = await prisma.order.count({
      where: { status: "SERVED", entregadoAt: null },
    });

    return NextResponse.json({
      ok: true,
      dryRun: false,
      marcadas,
      pendientesRestantes: restantes,
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message ?? "Error en el backfill" },
      { status: 500 }
    );
  }
}
