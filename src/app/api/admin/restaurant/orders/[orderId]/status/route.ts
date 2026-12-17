import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { notifyOrderReady } from "@/lib/whatsapp";
import { ORDER_STATUSES, type OrderStatus } from "@/lib/restaurant-types";
import { verifyPassword } from "@/lib/auth";
import { puede } from "@/lib/permisos";
import { repartirCancelacion, type RepartoCancelacion } from "@/lib/cancelacion";

export const dynamic = "force-dynamic";

class OrderStatusError extends Error {
  status: number;
  extra?: Record<string, unknown>;
  constructor(message: string, status: number, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * ¿La clave que escribieron autoriza una cancelación?
 *
 * Vale la contraseña maestra del dueño, o el PIN de alguien con acceso al
 * panel (gerente). Se compara contra el hash, nunca en claro.
 */
async function autorizarCancelacion(clave: string | undefined): Promise<boolean> {
  if (!clave) return false;

  // La llave del dueño
  const maestra = process.env.ADMIN_PASSWORD;
  if (maestra && clave === maestra) return true;

  // Solo un PIN de 4 dígitos puede ser el de alguien del equipo
  if (!/^\d{4}$/.test(clave)) return false;

  const candidatos = await prisma.staff.findMany({
    where: { isActive: true, pin: { not: null } },
    select: { role: true, pin: true },
  });

  return candidatos.some(
    (c) =>
      puede(c.role, "admin") &&
      (c.pin!.includes(":") ? verifyPassword(clave, c.pin!) : c.pin === clave)
  );
}

// Valid status transitions
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ["PLACED", "CANCELLED"],
  PENDING_PAYMENT: ["IN_KITCHEN", "CANCELLED"],
  AWAITING_PAYMENT: ["IN_KITCHEN", "CANCELLED"],
  PLACED: ["IN_KITCHEN", "CANCELLED"],
  IN_KITCHEN: ["READY", "CANCELLED"],
  READY: ["SERVED", "CANCELLED"],
  SERVED: ["PAID"],
  PAID: [],
  CANCELLED: [],
};

const updateStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  paymentMethod: z.enum(["CASH", "CARD", "TRANSFER", "ON_ACCOUNT"]).optional(),
  supervisorPin: z.string().optional(),
  reason: z.string().optional(),
});

// ─── PUT: update order status ─────────────────────────────────────────────────
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await params;
    const body = await req.json();
    const parsed = updateStatusSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const { status: newStatus, paymentMethod, supervisorPin, reason } = parsed.data;

    /* Autorización de cancelación (PBKDF2 fuera de la transacción para no
       retener el lock de SQLite mientras se verifica el hash del PIN). */
    if (newStatus === "CANCELLED") {
      const autorizado = await autorizarCancelacion(supervisorPin);
      if (!autorizado) {
        return NextResponse.json(
          { error: "Se necesita la clave de un gerente o del dueño" },
          { status: 403 }
        );
      }
    }

    /* Toda lectura de estado, validación de TRANSITIONS, validación de crédito
       y el cambio de estado viven DENTRO de la transacción con un updateMany
       atómico filtrado por el estado actual (count === 1). Dos peticiones
       simultáneas (p. ej. SERVED → PAID con ON_ACCOUNT) nunca pueden pasar
       ambas: la segunda obtiene count === 0 → 409 sin crear doble CHARGE/Payment. */
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new OrderStatusError("Orden no encontrada", 404);
      }

      const currentStatus = order.status as OrderStatus;
      const allowed = TRANSITIONS[currentStatus];

      if (!allowed.includes(newStatus)) {
        throw new OrderStatusError(
          `Transición inválida: ${currentStatus} → ${newStatus}`,
          409,
          { allowedTransitions: allowed }
        );
      }

      let reparto: RepartoCancelacion | null = null;
      if (newStatus === "CANCELLED") {
        const items = await tx.orderItem.findMany({
          where: { orderId },
          select: { id: true, status: true, quantity: true, unitPrice: true },
        });
        reparto = repartirCancelacion(items);
      }

      // 🔒 Validate IN_KITCHEN → READY: all items must be READY/SERVED/CANCELLED
      if (currentStatus === "IN_KITCHEN" && newStatus === "READY") {
        const items = await tx.orderItem.findMany({
          where: { orderId },
          select: { id: true, status: true },
        });
        const pendingItems = items.filter(
          (i) => i.status !== "READY" && i.status !== "SERVED" && i.status !== "CANCELLED"
        );
        if (pendingItems.length > 0) {
          throw new OrderStatusError(
            `No se puede forzar a READY: ${pendingItems.length} ítem(s) aún no están listos`,
            409,
            { pendingItems: pendingItems.map((i) => i.id) }
          );
        }
      }

      // Validate ON_ACCOUNT inside the transaction: must have customer with credit & within limit
      if (newStatus === "PAID" && paymentMethod === "ON_ACCOUNT") {
        const sessionWithCustomer = await tx.serviceSession.findUnique({
          where: { id: order.serviceSessionId ?? "" },
          select: {
            customerId: true,
            customer: { select: { id: true, name: true, hasCredit: true, creditLimit: true } },
          },
        });
        if (!sessionWithCustomer?.customerId) {
          throw new OrderStatusError("No hay cliente asociado para cargo a cuenta", 400);
        }
        if (!sessionWithCustomer.customer?.hasCredit) {
          throw new OrderStatusError("El cliente no tiene crédito habilitado", 400);
        }
        const creditLimit = sessionWithCustomer.customer.creditLimit;
        if (creditLimit != null) {
          const ledgerSum = await tx.customerLedgerEntry.aggregate({
            where: { customerId: sessionWithCustomer.customerId },
            _sum: { amount: true },
          });
          const currentBalance = ledgerSum._sum.amount || 0;
          if (currentBalance + order.total > creditLimit) {
            throw new OrderStatusError(
              `Límite de crédito excedido (saldo actual: $${(currentBalance / 100).toFixed(2)}, límite: $${(creditLimit / 100).toFixed(2)})`,
              400
            );
          }
        }
      }

      /* Cancelación parcial:
         · nada cobrable  → CANCELLED
         · algo cobrable  → SERVED, porque ya se entregó y falta cobrar */
      const estadoFinal =
        newStatus === "CANCELLED" && reparto && !reparto.todoCancelado
          ? "SERVED"
          : newStatus;

      if (newStatus === "CANCELLED" && reparto && reparto.seCancelan.length > 0) {
        await tx.orderItem.updateMany({
          where: { id: { in: reparto.seCancelan.map((i) => i.id) } },
          data: { status: "CANCELLED" },
        });
      }

      /* Recalcular el total cuando se cancela algo. */
      let nuevoTotal: number | undefined;
      let nuevoSubtotal: number | undefined;

      if (newStatus === "CANCELLED" && reparto && reparto.seCancelan.length > 0) {
        const vivos = await tx.orderItem.findMany({
          where: { orderId, status: { not: "CANCELLED" } },
          select: {
            quantity: true,
            unitPrice: true,
            modifiers: { select: { priceDelta: true } },
          },
        });
        const unitIncluyeMods = order.source === "MOSTRADOR" || order.source === "ONLINE";
        nuevoSubtotal = vivos.reduce((s, i) => {
          const extras = unitIncluyeMods
            ? 0
            : i.modifiers.reduce((mSum, m) => mSum + (m.priceDelta || 0), 0);
          return s + (i.unitPrice + extras) * i.quantity;
        }, 0);
        nuevoTotal = nuevoSubtotal;
      }

      /* 🔒 Transición ATÓMICA con updateMany condicionado al estado actual.
         Si otro request simultáneo ya movió el status, count === 0 → 409
         y no se crea ningún Payment ni CustomerLedgerEntry duplicado. */
      const ahora = new Date();
      const reclamo = await tx.order.updateMany({
        where: { id: orderId, status: currentStatus },
        data: {
          status: estadoFinal,
          ...(newStatus === "SERVED" ? { entregadoAt: ahora } : {}),
          ...(nuevoTotal !== undefined ? { total: nuevoTotal } : {}),
          ...(nuevoSubtotal !== undefined ? { subtotal: nuevoSubtotal } : {}),
          ...(newStatus === "PAID" && !order.paidAt ? { paidAt: ahora } : {}),
        },
      });

      if (reclamo.count === 0) {
        throw new OrderStatusError(
          `La orden ya cambió de estado antes de completar ${currentStatus} → ${newStatus}`,
          409
        );
      }

      const statusEvent = await tx.orderStatusEvent.create({
        data: {
          orderId,
          fromStatus: currentStatus,
          toStatus: estadoFinal,
          actorName: newStatus === "CANCELLED" ? "Supervisor" : null,
          reason:
            newStatus === "CANCELLED"
              ? [
                  reason?.trim() || null,
                  reparto && !reparto.todoCancelado
                    ? `Cancelación parcial: ${reparto.seCancelan.length} ítem(s) cancelados, ` +
                      `${reparto.seCobran.length} entregados se cobran`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || null
              : null,
        },
      });

      const updated = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          orderItems: true,
          payments: true,
          serviceSession: { include: { table: true, customer: true } },
          table: true,
        },
      });

      // When PAID: create payment only if paymentMethod is specified
      if (newStatus === "PAID" && paymentMethod) {
        const pending = updated.payments.find((p) => p.status === "PENDING");
        const saldandoCredito = pending?.method === "ON_ACCOUNT";

        /* Idempotencia: si esta orden YA tiene pagos COMPLETED que cubren
           su total (por ejemplo, cobrada antes desde PUT /sessions/[id]),
           NO volver a crear un Payment ni otro CHARGE en el libro. */
        const pagadoCompletado = updated.payments
          .filter((p) => p.status === "COMPLETED")
          .reduce((s, p) => s + p.amount, 0);
        const yaCubierta = order.total > 0 && pagadoCompletado >= order.total;

        if (!yaCubierta) {
          if (saldandoCredito && updated.serviceSession?.customerId) {
            await tx.customerLedgerEntry.create({
              data: {
                customerId: updated.serviceSession.customerId,
                amount: -order.total, // negativo = pago, baja el saldo
                type: "PAYMENT",
                serviceSessionId: updated.serviceSessionId,
                note: `Pago de orden #${order.id.slice(-6)}`,
              },
            });
          } else if (paymentMethod === "ON_ACCOUNT") {
            const customerId = updated.serviceSession?.customerId;
            if (customerId) {
              await tx.customerLedgerEntry.create({
                data: {
                  customerId,
                  amount: order.total,
                  type: "CHARGE",
                  serviceSessionId: updated.serviceSessionId,
                  note: `Orden #${order.id.slice(-6)}`,
                },
              });
            }
          }

          // Complete any pending payment first
          if (pending) {
            await tx.payment.update({
              where: { id: pending.id },
              data: {
                status: "COMPLETED",
                paidAt: ahora,
                method: saldandoCredito
                  ? paymentMethod
                  : pending.method === "MP"
                    ? paymentMethod
                    : pending.method,
              },
            });
          } else {
            await tx.payment.create({
              data: {
                orderId,
                amount: order.total,
                method: paymentMethod,
                status: "COMPLETED",
                paidAt: ahora,
                ...(paymentMethod === "ON_ACCOUNT" && updated.serviceSession?.customerId
                  ? { customerId: updated.serviceSession.customerId }
                  : {}),
              },
            });
          }
        }

        // Auto-close session if all orders are now PAID (only if order has a session)
        if (updated.serviceSessionId) {
          const sessionOrders = await tx.order.findMany({
            where: { serviceSessionId: updated.serviceSessionId },
            select: { status: true },
          });
          const allDone = sessionOrders.every(
            (o) => o.status === "PAID" || o.status === "CANCELLED"
          );
          if (allDone) {
            await tx.serviceSession.updateMany({
              where: { id: updated.serviceSessionId, status: "OPEN" },
              data: { status: "CLOSED", closedAt: ahora },
            });
          }
        }
      }

      if (newStatus === "SERVED") {
        const yaPagada = updated.payments?.some((p) => p.status === "COMPLETED");
        if (yaPagada) {
          await tx.orderStatusEvent.create({
            data: { orderId, fromStatus: "SERVED", toStatus: "SERVED" },
          });
        }
      }

      return { order: updated, statusEvent };
    });

    // ── WhatsApp: aviso al cliente cuando su pedido está listo ──────────────
    // Fire-and-forget: nunca bloquea ni rompe el flujo de cocina.
    if (newStatus === "READY") {
      void notifyOrderReady(orderId);
    }

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof OrderStatusError) {
      return NextResponse.json(
        { error: err.message, ...(err.extra ?? {}) },
        { status: err.status }
      );
    }
    console.error("[PUT /api/admin/restaurant/orders/[orderId]/status]", err);
    return NextResponse.json({ error: "Error al actualizar estado de la orden" }, { status: 500 });
  }
}
