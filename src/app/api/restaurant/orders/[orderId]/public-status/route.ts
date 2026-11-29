import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { formatearHoraMexico } from "@/lib/horario-ubicacion";

export const dynamic = "force-dynamic";

/**
 * GET /api/restaurant/orders/[orderId]/public-status
 *
 * Endpoint público de lectura para la pantalla de confirmación y seguimiento
 * (`/pedir/confirmacion` y `/menu/[qrToken]/confirmation`).
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await params;
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        source: true,
        customerName: true,
        codigoRecogida: true,
        recogidaTipo: true,
        recogidaAt: true,
        paidAt: true,
        entregadoAt: true,
        subtotal: true,
        tax: true,
        total: true,
        notes: true,
        createdAt: true,
        ubicacion: {
          select: { clave: true, nombre: true, prepMinutos: true },
        },
        payments: {
          select: { method: true, status: true, paidAt: true },
        },
        orderItems: {
          select: {
            id: true,
            status: true,
            quantity: true,
            unitPrice: true,
            menuItem: { select: { name: true } },
            variant: { select: { name: true } },
            modifiers: { select: { modifierName: true, priceDelta: true } },
            specialInstructions: true,
          },
        },
      },
    });

    if (!order) {
      return NextResponse.json({ error: "Orden no encontrada" }, { status: 404 });
    }

    const pagado =
      Boolean(order.paidAt) ||
      order.payments.some((p) => p.status === "COMPLETED") ||
      order.status === "PAID";

    return NextResponse.json({
      id: order.id,
      status: order.status,
      source: order.source,
      customerName: order.customerName,
      codigoRecogida: order.codigoRecogida,
      recogidaTipo: order.recogidaTipo,
      recogidaAt: order.recogidaAt,
      recogidaHoraMX: formatearHoraMexico(order.recogidaAt),
      paidAt: order.paidAt,
      pagado,
      entregadoAt: order.entregadoAt,
      ubicacion: order.ubicacion
        ? {
            clave: order.ubicacion.clave,
            nombre:
              order.ubicacion.clave === "cafe"
                ? "Café «El Despegue»"
                : "Cocina del Restaurante",
            puntoRecogida:
              order.ubicacion.clave === "cafe"
                ? "Recoger en la barra del Café «El Despegue»"
                : "Recoger en la cocina del Restaurante",
            prepMinutos: order.ubicacion.prepMinutos,
          }
        : null,
      subtotal: order.subtotal / 100,
      tax: order.tax / 100,
      total: order.total / 100,
      notes: order.notes,
      createdAt: order.createdAt,
      orderItems: order.orderItems.map((it) => ({
        id: it.id,
        status: it.status,
        quantity: it.quantity,
        unitPrice: it.unitPrice / 100,
        menuItem: it.menuItem,
        variant: it.variant,
        modifiers: it.modifiers.map((m) => ({
          modifierName: m.modifierName,
          priceDelta: m.priceDelta / 100,
        })),
        specialInstructions: it.specialInstructions,
      })),
    });
  } catch (err) {
    console.error("[GET /api/restaurant/orders/[orderId]/public-status]", err);
    return NextResponse.json({ error: "Error al obtener orden" }, { status: 500 });
  }
}
