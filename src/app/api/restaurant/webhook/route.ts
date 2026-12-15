import { NextRequest, NextResponse } from "next/server";
import { MercadoPagoConfig, Payment } from "mercadopago";
import { prisma } from "@/lib/prisma";
import { createOrderFromCart } from "@/lib/create-order";
import { confirmarPagoOrden } from "@/lib/confirmar-pago-orden";

export const dynamic = "force-dynamic";

/**
 * POST /api/restaurant/webhook
 *
 * Recibe las notificaciones de pago de MercadoPago.
 * Identifica la orden por `external_reference = orderId`, confirma pago
 * (`paidAt` + `Payment COMPLETED` + `IN_KITCHEN` + descuento de inventario)
 * una sola vez de forma idempotente.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      topic?: string;
      type?: string;
      resource?: string;
      data?: { id?: string };
    };

    const topic = body.topic ?? body.type;
    const resourceId = body.resource ?? body.data?.id;

    if (!resourceId || topic !== "payment") {
      return NextResponse.json({ received: true });
    }

    if (!process.env.MP_ACCESS_TOKEN) {
      return NextResponse.json({ received: true });
    }

    const client = new MercadoPagoConfig({ accessToken: process.env.MP_ACCESS_TOKEN });
    const paymentApi = new Payment(client);
    const mpPayment = await paymentApi.get({ id: resourceId as string });

    if (mpPayment.status !== "approved") {
      // Rechazado o pendiente: no se toca la orden (sigue en PENDING_PAYMENT,
      // invisible al KDS y a /cafe).
      return NextResponse.json({ received: true });
    }

    const externalRef = mpPayment.external_reference;
    if (!externalRef) {
      return NextResponse.json({ received: true });
    }

    // 0. Pago de saldo desde recordatorio semanal ("SALDO:<customerId>:<semana>")
    if (externalRef.startsWith("SALDO:")) {
      const [, customerId, semana] = externalRef.split(":");
      const mpIdStr = String(mpPayment.id ?? "");
      if (customerId && mpIdStr) {
        // Idempotencia: si ya acreditamos este mpPaymentId, no duplicar
        const yaExiste = await prisma.payment.findFirst({
          where: { mpPaymentId: mpIdStr, status: "COMPLETED" },
          select: { id: true },
        });
        if (yaExiste) {
          return NextResponse.json({
            received: true,
            tipo: "recordatorio_saldo",
            customerId,
            duplicado: true,
          });
        }

        const montoPesos = Number(mpPayment.transaction_amount ?? 0);
        const montoCentavos = Math.round(montoPesos * 100);
        if (montoCentavos > 0) {
          const cliente = await prisma.customer.findUnique({
            where: { id: customerId },
            select: { id: true, name: true },
          });
          if (cliente) {
            const ahora = new Date();
            await prisma.$transaction(async (tx) => {
              await tx.payment.create({
                data: {
                  customerId,
                  amount: montoCentavos,
                  method: "MP",
                  status: "COMPLETED",
                  mpPaymentId: mpIdStr,
                  note: `Pago en línea desde recordatorio semanal (${semana || ""})`,
                  paidAt: ahora,
                },
              });
              await tx.customerLedgerEntry.create({
                data: {
                  customerId,
                  amount: -montoCentavos,
                  type: "PAYMENT",
                  note: `Pago Mercado Pago (recordatorio ${semana || ""} · MP #${mpIdStr})`,
                },
              });
            });
            return NextResponse.json({
              received: true,
              tipo: "recordatorio_saldo",
              customerId,
              montoCentavos,
            });
          }
        }
      }
      return NextResponse.json({ received: true, tipo: "recordatorio_saldo" });
    }

    // 1. Orden creada antes de MercadoPago (PENDING_PAYMENT)
    const res = await confirmarPagoOrden(externalRef, { id: mpPayment.id });
    if (!res.notFound) {
      return NextResponse.json({
        received: true,
        orderId: externalRef,
        duplicado: Boolean(res.duplicado),
      });
    }

    // 2. Respaldo para flujo viejo (carrito en metadata)
    const metadata = mpPayment.metadata as Record<string, unknown> | undefined;
    const cartDataStr =
      (metadata?.cartData as string | undefined) ?? (metadata?.cart_data as string | undefined);

    if (cartDataStr) {
      try {
        const cartData = JSON.parse(cartDataStr);
        if (cartData.type === "qr_order" && cartData.tableId && cartData.items) {
          const order = await createOrderFromCart({
            tableId: cartData.tableId,
            items: cartData.items,
            customerName: cartData.customerName,
            customerEmail: cartData.customerEmail,
            customerPhone: cartData.customerPhone,
            notes: cartData.notes,
            source: "QR",
            paymentMethod: "MP",
          });

          const ahora = new Date();
          await prisma.order.update({ where: { id: order!.id }, data: { paidAt: ahora } });
          await prisma.payment.updateMany({
            where: { orderId: order!.id },
            data: { status: "COMPLETED", mpPaymentId: String(mpPayment.id), paidAt: ahora },
          });

          return NextResponse.json({ received: true, orderId: order!.id, flujoViejo: true });
        }
      } catch (e) {
        console.error("[webhook] Error creando orden desde metadata:", e);
        return NextResponse.json({ received: true, error: "cart parse error" });
      }
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("[POST /api/restaurant/webhook]", err);
    return NextResponse.json({ received: true });
  }
}
