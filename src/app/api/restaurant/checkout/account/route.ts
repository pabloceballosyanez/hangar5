import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

class AccountCheckoutError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const ESTADOS_CARGABLES = ["AWAITING_PAYMENT", "PLACED", "DRAFT"] as const;

/**
 * POST /api/restaurant/checkout/account
 * Body: { orderId: string }
 *
 * Charges the order to the customer's account (ledger).
 * The order moves to IN_KITCHEN immediately.
 * A CHARGE ledger entry is created for the customer.
 *
 * Requires: customerEmail on the order (used to find customer with credit).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orderId } = body as { orderId?: string };

    if (!orderId) {
      return NextResponse.json({ error: "orderId requerido" }, { status: 400 });
    }

    const { qrToken } = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          payments: true,
          table: true,
          serviceSession: { include: { table: true } },
        },
      });

      if (!order) {
        throw new AccountCheckoutError("Orden no encontrada", 404);
      }

      if (!ESTADOS_CARGABLES.includes(order.status as (typeof ESTADOS_CARGABLES)[number])) {
        throw new AccountCheckoutError("La orden ya fue procesada", 409);
      }

      if (order.paidAt || order.payments.length > 0) {
        throw new AccountCheckoutError("La orden ya tiene un pago registrado", 409);
      }

      if (!order.customerEmail) {
        throw new AccountCheckoutError(
          "Se requiere email del cliente para cargar a cuenta",
          400
        );
      }

      const customer = await tx.customer.findUnique({
        where: { email: order.customerEmail },
      });

      if (!customer) {
        throw new AccountCheckoutError(
          "Cliente no registrado. Contacta al administrador para recibir crédito.",
          400
        );
      }

      if (!customer.hasCredit) {
        throw new AccountCheckoutError(
          "No tienes crédito habilitado. Contacta al administrador.",
          403
        );
      }

      // Lock atómico: solo una petición concurrente puede pasar la orden a IN_KITCHEN.
      // Si count === 0, otra petición ya la tomó → abortamos sin crear CHARGE ni Payment.
      const reclamo = await tx.order.updateMany({
        where: {
          id: orderId,
          status: { in: [...ESTADOS_CARGABLES] },
          paidAt: null,
        },
        data: { status: "IN_KITCHEN" },
      });

      if (reclamo.count === 0) {
        throw new AccountCheckoutError("La orden ya fue procesada", 409);
      }

      await tx.orderStatusEvent.create({
        data: { orderId, fromStatus: order.status, toStatus: "IN_KITCHEN" },
      });

      // Create a CHARGE ledger entry (customer now owes this amount)
      await tx.customerLedgerEntry.create({
        data: {
          customerId: customer.id,
          amount: order.total, // positive = customer owes us
          type: "CHARGE",
          serviceSessionId: order.serviceSessionId, // null for QR orders — OK
          note: `Cargo a cuenta: orden ${orderId.slice(-8)}`,
        },
      });

      // Record an ON_ACCOUNT payment (status PENDING until settled)
      await tx.payment.create({
        data: {
          orderId,
          customerId: customer.id,
          amount: order.total,
          method: "ON_ACCOUNT",
          status: "PENDING",
          note: "Cargado a cuenta del cliente",
        },
      });

      const token =
        order.table?.qrToken || order.serviceSession?.table?.qrToken || "t1";
      return { qrToken: token };
    });

    return NextResponse.json({
      success: true,
      redirectUrl: `/menu/${qrToken}/confirmation?orderId=${orderId}&status=account`,
    });
  } catch (err) {
    if (err instanceof AccountCheckoutError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/restaurant/checkout/account]", err);
    return NextResponse.json(
      { error: "Error al cargar a cuenta" },
      { status: 500 }
    );
  }
}
