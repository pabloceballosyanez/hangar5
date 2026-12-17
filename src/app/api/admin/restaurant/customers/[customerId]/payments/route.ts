import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { autorizarSupervisor } from "@/lib/autorizacion";
import {
  construirClaveIdempotencia,
  ejecutarConIdempotencia,
} from "@/lib/idempotencia";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ customerId: string }> };

const paymentSchema = z.object({
  amount: z.number().positive("El monto debe ser positivo"),
  method: z.enum(["CASH", "CARD", "TRANSFER", "MP"]),
  note: z.string().optional().nullable(),
  /** Si otra persona paga la deuda de este cliente (B2: pagar por otro). */
  paidByCustomerId: z.string().optional().nullable(),
  /** Nombre libre si quien pagó no está dado de alta como cliente. */
  paidByName: z.string().max(120).optional().nullable(),
  /** PIN de supervisor: obligatorio cuando paga otra persona (movimiento entre cuentas). */
  supervisorPin: z.string().optional().nullable(),
  /** Clave anti-doble-clic / reintento de red (opcional; también se acepta header Idempotency-Key). */
  idempotencyKey: z.string().max(128).optional().nullable(),
  key: z.string().max(128).optional().nullable(),
  /** Confirmación explícita cuando el saldo actual es <= 0 o el abono excede la deuda. */
  confirmarExcedente: z.boolean().optional().default(false),
});

// POST: registrar un pago contra el saldo del cliente (propio o pagado por otro)
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { customerId } = await params;
    const body = await req.json();
    const parsed = paymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const {
      amount,
      method,
      note,
      paidByCustomerId,
      paidByName,
      supervisorPin,
      idempotencyKey,
      key,
      confirmarExcedente,
    } = parsed.data;

    // Verificar que el cliente deudor existe
    const customer = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    }

    // Resolver si paga otra persona (B2)
    let pagadorNombre: string | null = null;
    let pagadorId: string | null = null;
    if (paidByCustomerId && paidByCustomerId !== customerId) {
      const pagador = await prisma.customer.findUnique({
        where: { id: paidByCustomerId },
        select: { id: true, name: true },
      });
      if (!pagador) {
        return NextResponse.json({ error: "El cliente que paga no existe" }, { status: 404 });
      }
      pagadorNombre = pagador.name;
      pagadorId = pagador.id;
    } else if (paidByName && paidByName.trim()) {
      pagadorNombre = paidByName.trim();
    }

    let autorizadoPor: string | null = null;
    if (pagadorNombre) {
      const auth = await autorizarSupervisor(supervisorPin || "");
      if (!auth.ok) {
        return NextResponse.json(
          { error: auth.motivo || "Se requiere PIN de supervisor para registrar pago de un tercero" },
          { status: 403 }
        );
      }
      autorizadoPor = auth.nombre ?? null;
    }

    // amount viene en pesos, guardamos en centavos
    const amountCents = Math.round(amount * 100);
    const notaLimpia = note?.trim() || "";

    const claveExplicita =
      idempotencyKey || key || req.headers.get("idempotency-key") || null;

    const { clave, ttlMs } = construirClaveIdempotencia(
      `customer-payment:${customerId}`,
      claveExplicita,
      {
        customerId,
        amountCents,
        method,
        note: notaLimpia,
        paidByCustomerId: pagadorId,
        paidByName: pagadorNombre,
      }
    );

    const { respuesta, repetida } = await ejecutarConIdempotencia(
      clave,
      ttlMs,
      async () => {
        const etiquetaTercero = pagadorNombre
          ? `pagó ${pagadorNombre}${pagadorId ? ` (#${pagadorId.slice(-6)})` : ""}${autorizadoPor ? ` · autorizó ${autorizadoPor}` : ""}`
          : null;

        const notaLibro = etiquetaTercero
          ? notaLimpia
            ? `${notaLimpia} · ${etiquetaTercero}`
            : `Pago en ${method} · ${etiquetaTercero}`
          : notaLimpia || `Pago en ${method}`;

        const notaPayment = etiquetaTercero
          ? notaLimpia
            ? `${notaLimpia} · ${etiquetaTercero}`
            : `Pago por otro · ${etiquetaTercero}`
          : notaLimpia || `Pago manual desde admin`;

        // Operación atómica: comprobar saldo + escribir ambos registros o ninguno.
        // B (quien paga) NO tiene movimiento en su libro — el dinero entró a caja.
        const resultado = await prisma.$transaction(async (tx) => {
          const agg = await tx.customerLedgerEntry.aggregate({
            where: { customerId },
            _sum: { amount: true },
          });
          const saldoActualCents = agg._sum.amount ?? 0;

          if (!confirmarExcedente && (saldoActualCents <= 0 || amountCents > saldoActualCents)) {
            const saldoActual = saldoActualCents / 100;
            const saldoResultante = (saldoActualCents - amountCents) / 100;
            const mensaje =
              saldoActualCents <= 0
                ? `Este cliente no tiene deuda pendiente (saldo actual: $${saldoActual.toFixed(2)}). Confirma si deseas registrar un saldo a favor.`
                : `El abono ($${(amountCents / 100).toFixed(2)}) excede el saldo pendiente ($${saldoActual.toFixed(2)}) y dejará $${Math.abs(saldoResultante).toFixed(2)} a favor. Confirma para continuar.`;
            return {
              requiereConfirmacion: true as const,
              saldoActual,
              saldoResultante,
              error: mensaje,
            };
          }

          const entryCreada = await tx.customerLedgerEntry.create({
            data: {
              customerId,
              amount: -amountCents, // negativo = pago que reduce la deuda de A
              type: "PAYMENT",
              note: notaLibro,
            },
          });

          const paymentCreado = await tx.payment.create({
            data: {
              customerId,
              amount: amountCents,
              method,
              status: "COMPLETED",
              note: notaPayment,
              paidAt: new Date(),
            },
          });

          return {
            requiereConfirmacion: false as const,
            entry: entryCreada,
            payment: paymentCreado,
          };
        });

        if (resultado.requiereConfirmacion) {
          return {
            status: 409,
            body: {
              error: resultado.error,
              requiereConfirmacionExcedente: true,
              saldoActual: resultado.saldoActual,
              saldoResultante: resultado.saldoResultante,
            },
          };
        }

        const { entry, payment } = resultado;
        return {
          status: 201,
          body: {
            ...entry,
            amount: entry.amount / 100,
            paymentId: payment.id,
            paidBy: pagadorNombre ? { id: pagadorId, name: pagadorNombre } : null,
            autorizadoPor,
          },
        };
      }
    );

    const headers: HeadersInit = repetida ? { "X-Idempotent-Replay": "1" } : {};
    return NextResponse.json(respuesta.body, { status: respuesta.status, headers });
  } catch (err) {
    console.error("[POST /api/admin/restaurant/customers/[customerId]/payments]", err);
    return NextResponse.json({ error: "Error al registrar pago" }, { status: 500 });
  }
}
