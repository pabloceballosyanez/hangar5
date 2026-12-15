import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { autorizarSupervisor } from "@/lib/autorizacion";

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

    const { amount, method, note, paidByCustomerId, paidByName, supervisorPin } = parsed.data;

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

    // Operación atómica: ambos registros o ninguno.
    // B (quien paga) NO tiene movimiento en su libro — el dinero entró a caja.
    const { entry, payment } = await prisma.$transaction(async (tx) => {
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

      return { entry: entryCreada, payment: paymentCreado };
    });

    return NextResponse.json({
      ...entry,
      amount: entry.amount / 100,
      paymentId: payment.id,
      paidBy: pagadorNombre ? { id: pagadorId, name: pagadorNombre } : null,
      autorizadoPor,
    }, { status: 201 });
  } catch (err) {
    console.error("[POST /api/admin/restaurant/customers/[customerId]/payments]", err);
    return NextResponse.json({ error: "Error al registrar pago" }, { status: 500 });
  }
}
