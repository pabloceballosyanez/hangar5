import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { formatearHoraMexico } from "@/lib/horario-ubicacion";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/restaurant/kds
 *
 * Órdenes activas de COCINA (restaurante) agrupadas por `prepStation`.
 *
 * ── Reglas duras v3 ──────────────────────────────────────────────────
 * 1. Solo órdenes de cocina: excluye las de `ubicacion.clave === "cafe"`,
 *    que van únicamente a `/cafe`.
 * 2. Jamás mostrar una orden `ONLINE` que no esté pagada (`PENDING_PAYMENT`
 *    ya queda fuera por status, y además se blinda exigiendo `paidAt != null`
 *    o `Payment COMPLETED`).
 * 3. Devuelve `codigoRecogida`, `recogidaTipo`, `recogidaAt`, `recogidaHoraMX`
 *    y `paidAt` para que `/kds` muestre la marca «PEDIDO EN LÍNEA», el nombre
 *    del cliente grande, el código de 4 caracteres y la hora prometida.
 */
export async function GET() {
  try {
    const orders = await prisma.order.findMany({
      where: {
        status: { in: ["PLACED", "IN_KITCHEN", "READY"] },
        entregadoAt: null,
        OR: [
          { ubicacionId: null },
          { ubicacion: { clave: { not: "cafe" } } },
        ],
        NOT: {
          AND: [
            { source: "ONLINE" },
            { paidAt: null },
            { payments: { none: { status: "COMPLETED" } } },
          ],
        },
      },
      orderBy: { createdAt: "asc" },
      include: {
        ubicacion: { select: { clave: true, nombre: true } },
        serviceSession: {
          include: { table: { select: { number: true, name: true, location: true } } },
        },
        table: { select: { number: true, name: true, location: true } },
        orderItems: {
          where: {
            status: { in: ["PENDING", "IN_PREP"] },
          },
          include: {
            menuItem: {
              select: {
                name: true,
                prepStation: true,
                estimatedPrepMinutes: true,
              },
            },
            variant: {
              select: { name: true },
            },
            modifiers: {
              select: { modifierName: true, priceDelta: true },
            },
          },
        },
        payments: {
          select: { method: true, status: true },
        },
      },
    });

    const now = Date.now();
    const grouped: Record<string, Array<Record<string, unknown>>> = {};

    for (const order of orders) {
      if (order.orderItems.length === 0) continue;

      const itemsByStation: Record<string, unknown[]> = {};
      for (const item of order.orderItems) {
        const station = item.menuItem.prepStation;
        if (!itemsByStation[station]) itemsByStation[station] = [];
        itemsByStation[station].push({
          id: item.id,
          status: item.status,
          quantity: item.quantity,
          menuItem: item.menuItem.name,
          variant: item.variant?.name ?? null,
          specialInstructions: item.specialInstructions,
          estimatedPrepMinutes: item.menuItem.estimatedPrepMinutes,
          modifiers: item.modifiers.map((m) => m.modifierName),
          elapsedSeconds: Math.round((now - new Date(item.createdAt).getTime()) / 1000),
        });
      }

      const referenciaTiempo = order.paidAt ?? order.createdAt;
      const minutosParaRecogida = order.recogidaAt
        ? Math.round((new Date(order.recogidaAt).getTime() - now) / 60000)
        : null;

      for (const [station, items] of Object.entries(itemsByStation)) {
        if (!grouped[station]) grouped[station] = [];
        grouped[station].push({
          orderId: order.id,
          orderStatus: order.status,
          table: order.table || order.serviceSession?.table || null,
          customerName: order.customerName,
          notes: order.notes,
          source: order.source,
          codigoRecogida: order.codigoRecogida,
          recogidaTipo: order.recogidaTipo,
          recogidaAt: order.recogidaAt,
          recogidaHoraMX: formatearHoraMexico(order.recogidaAt),
          minutosParaRecogida,
          paidAt: order.paidAt,
          ubicacionClave: order.ubicacion?.clave ?? "restaurante",
          paymentMethod: order.payments[0]?.method || null,
          paymentStatus: order.payments[0]?.status || null,
          createdAt: referenciaTiempo,
          elapsedSeconds: Math.round((now - new Date(referenciaTiempo).getTime()) / 1000),
          items,
        });
      }
    }

    // Priorizar dentro de cada estación: pedidos "ahora" / mesa primero por antigüedad,
    // y pedidos programados cuya recogida es en <= 25 min suben al frente.
    for (const station of Object.keys(grouped)) {
      grouped[station].sort((a, b) => {
        const aProgLejano =
          a.recogidaTipo === "PROGRAMADA" &&
          typeof a.minutosParaRecogida === "number" &&
          a.minutosParaRecogida > 25;
        const bProgLejano =
          b.recogidaTipo === "PROGRAMADA" &&
          typeof b.minutosParaRecogida === "number" &&
          b.minutosParaRecogida > 25;
        if (aProgLejano !== bProgLejano) return aProgLejano ? 1 : -1;
        return (b.elapsedSeconds as number) - (a.elapsedSeconds as number);
      });
    }

    return NextResponse.json(grouped);
  } catch (err) {
    console.error("[GET /api/admin/restaurant/kds]", err);
    return NextResponse.json({ error: "Error al obtener KDS" }, { status: 500 });
  }
}
