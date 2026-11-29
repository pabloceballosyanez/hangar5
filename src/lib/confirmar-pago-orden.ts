import { prisma } from "@/lib/prisma";
import { descontarInventarioDeOrden } from "@/lib/descontar-inventario";
import { fechaMexicoADate, obtenerAhoraMexico } from "@/lib/horario-ubicacion";

/**
 * Confirma el pago de una orden pendiente y recién entonces la envía al KDS / barra.
 *
 * Se usa tanto desde el webhook real de MercadoPago como desde el simulador de
 * pago en preview (cuando no hay `MP_ACCESS_TOKEN` o `IS_PREVIEW === "true"`),
 * garantizando que ambos caminos sigan exactamente las mismas reglas:
 *   1. Idempotencia: si ya tiene un `Payment COMPLETED` o `paidAt`, no duplica.
 *   2. Escribe `Order.paidAt = ahora` y `Payment.status = "COMPLETED"`.
 *   3. Si `recogidaTipo === "AHORA"`, recalcula `recogidaAt = ahora + prepMinutos`
 *      para que el reloj corra desde que pagó, no desde que abrió MercadoPago.
 *   4. Pasa `Order.status = "IN_KITCHEN"` y descuenta inventario del almacén
 *      de la ubicación (solo si venía de `PENDING_PAYMENT`).
 */
export async function confirmarPagoOrden(
  orderId: string,
  mpPayment?: { id?: string | number | null }
): Promise<{ ok: boolean; duplicado?: boolean; notFound?: boolean }> {
  const orden = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      payments: true,
      orderItems: true,
      ubicacion: { select: { prepMinutos: true } },
    },
  });

  if (!orden) return { ok: false, notFound: true };

  const yaPagada =
    Boolean(orden.paidAt) || orden.payments.some((p) => p.status === "COMPLETED");
  if (yaPagada) {
    return { ok: true, duplicado: true };
  }

  const ahora = new Date();
  const hayQueDescontar = orden.status === "PENDING_PAYMENT";

  // Si pidió "lo antes posible", la hora prometida arranca cuando se confirma el pago
  let recogidaAtActualizada = orden.recogidaAt;
  if (orden.recogidaTipo === "AHORA") {
    const prep = orden.ubicacion?.prepMinutos ?? 15;
    const mx = obtenerAhoraMexico(ahora);
    recogidaAtActualizada = fechaMexicoADate(mx.ymd, mx.minutosDelDia + prep);
  }

  await prisma.$transaction(async (tx) => {
    if (hayQueDescontar) {
      await descontarInventarioDeOrden(tx, orderId);
    }

    const pasaACocina =
      orden.status === "PENDING_PAYMENT" ||
      orden.status === "AWAITING_PAYMENT" ||
      orden.status === "PLACED" ||
      orden.status === "DRAFT";

    if (pasaACocina) {
      await tx.orderStatusEvent.create({
        data: { orderId, fromStatus: orden.status, toStatus: "IN_KITCHEN" },
      });
    }

    await tx.order.update({
      where: { id: orderId },
      data: {
        ...(pasaACocina ? { status: "IN_KITCHEN" } : {}),
        paidAt: ahora,
        recogidaAt: recogidaAtActualizada,
      },
    });

    const pago = orden.payments[0];
    if (pago) {
      await tx.payment.update({
        where: { id: pago.id },
        data: {
          status: "COMPLETED",
          mpPaymentId: mpPayment?.id ? String(mpPayment.id) : pago.mpPaymentId,
          paidAt: ahora,
        },
      });
    } else {
      await tx.payment.create({
        data: {
          orderId,
          amount: orden.total,
          method: "MP",
          status: "COMPLETED",
          mpPaymentId: mpPayment?.id ? String(mpPayment.id) : null,
          paidAt: ahora,
        },
      });
    }
  });

  return { ok: true, duplicado: false };
}
