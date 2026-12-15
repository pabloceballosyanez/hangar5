import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { autorizarSupervisor } from "@/lib/autorizacion";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ customerId: string }> };

const transferSchema = z.object({
  toCustomerId: z.string().min(1, "Cliente destino requerido"),
  /** Monto en pesos (ej. 250 o 120.50). Si se omite, se transfiere el saldo completo del origen (> 0). */
  amount: z.number().positive("El monto debe ser mayor a cero").optional(),
  motivo: z.string().max(240).optional().nullable(),
  supervisorPin: z.string().min(1, "Se requiere PIN de supervisor"),
});

/**
 * POST /api/admin/restaurant/customers/[customerId]/transferir
 *
 * Transfiere deuda (saldo) del cliente origen (`customerId`, A) al cliente
 * destino (`toCustomerId`, B).
 *
 * ── Cómo queda el libro ───────────────────────────────────────────────
 *  · Cliente A (origen):  ADJUSTMENT negativo (-montoCentavos)
 *  · Cliente B (destino): CHARGE positivo (+montoCentavos)
 *  · Suma neta entre los dos = 0 (no se crea ni se destruye dinero).
 *  · Ambos llevan nota con "Transferido de <A> a <B>" + motivo + referencia
 *    cruzada corta (ref: TRF-XXXXXX) para auditoría.
 *  · Exige PIN de supervisor (SUPER_ADMIN o GERENTE).
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { customerId: fromCustomerId } = await params;
    const body = await req.json().catch(() => null);
    const parsed = transferSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Datos inválidos para la transferencia", detalle: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { toCustomerId, amount, motivo, supervisorPin } = parsed.data;

    if (fromCustomerId === toCustomerId) {
      return NextResponse.json(
        { error: "No se puede transferir saldo al mismo cliente" },
        { status: 400 }
      );
    }

    const auth = await autorizarSupervisor(supervisorPin);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.motivo || "PIN de supervisor inválido" },
        { status: 403 }
      );
    }

    const motivoLimpio = motivo?.trim() || "";
    const refCodigo = `TRF-${randomUUID().slice(0, 6).toUpperCase()}`;

    const resultado = await prisma.$transaction(async (tx) => {
      const [origen, destino] = await Promise.all([
        tx.customer.findUnique({
          where: { id: fromCustomerId },
          select: { id: true, name: true, isActive: true },
        }),
        tx.customer.findUnique({
          where: { id: toCustomerId },
          select: { id: true, name: true, isActive: true },
        }),
      ]);

      if (!origen) throw new Error("ORIGEN_NO_ENCONTRADO");
      if (!destino) throw new Error("DESTINO_NO_ENCONTRADO");

      const [aggOrigenAntes, aggDestinoAntes] = await Promise.all([
        tx.customerLedgerEntry.aggregate({
          where: { customerId: fromCustomerId },
          _sum: { amount: true },
        }),
        tx.customerLedgerEntry.aggregate({
          where: { customerId: toCustomerId },
          _sum: { amount: true },
        }),
      ]);

      const saldoOrigenAntes = aggOrigenAntes._sum.amount ?? 0;
      const saldoDestinoAntes = aggDestinoAntes._sum.amount ?? 0;

      const montoCentavos =
        amount !== undefined ? Math.round(amount * 100) : saldoOrigenAntes;

      if (montoCentavos <= 0) {
        throw new Error("SIN_SALDO_PARA_TRANSFERIR");
      }

      if (saldoOrigenAntes <= 0 || montoCentavos > saldoOrigenAntes) {
        throw new Error("MONTO_EXCEDE_SALDO");
      }

      const baseNota = motivoLimpio
        ? `Transferido de ${origen.name} a ${destino.name} · ${motivoLimpio}`
        : `Transferido de ${origen.name} a ${destino.name}`;
      const sufijo = ` [${refCodigo} · autorizó ${auth.nombre}]`;

      const entryOrigen = await tx.customerLedgerEntry.create({
        data: {
          customerId: fromCustomerId,
          amount: -montoCentavos,
          type: "ADJUSTMENT",
          note: `${baseNota}${sufijo}`,
        },
      });

      const entryDestino = await tx.customerLedgerEntry.create({
        data: {
          customerId: toCustomerId,
          amount: montoCentavos,
          type: "CHARGE",
          note: `${baseNota} (ref ${entryOrigen.id.slice(-6)})${sufijo}`,
        },
      });

      // Completar referencia cruzada bidireccional en el asiento de origen
      await tx.customerLedgerEntry.update({
        where: { id: entryOrigen.id },
        data: {
          note: `${baseNota} (ref ${entryDestino.id.slice(-6)})${sufijo}`,
        },
      });

      const [aggOrigenDespues, aggDestinoDespues] = await Promise.all([
        tx.customerLedgerEntry.aggregate({
          where: { customerId: fromCustomerId },
          _sum: { amount: true },
        }),
        tx.customerLedgerEntry.aggregate({
          where: { customerId: toCustomerId },
          _sum: { amount: true },
        }),
      ]);

      const saldoOrigenDespues = aggOrigenDespues._sum.amount ?? 0;
      const saldoDestinoDespues = aggDestinoDespues._sum.amount ?? 0;

      return {
        referencia: refCodigo,
        autorizadoPor: auth.nombre,
        montoCentavos,
        monto: montoCentavos / 100,
        origen: {
          id: origen.id,
          name: origen.name,
          saldoAntes: saldoOrigenAntes / 100,
          saldoDespues: saldoOrigenDespues / 100,
          entryId: entryOrigen.id,
        },
        destino: {
          id: destino.id,
          name: destino.name,
          saldoAntes: saldoDestinoAntes / 100,
          saldoDespues: saldoDestinoDespues / 100,
          entryId: entryDestino.id,
        },
        netoAntes: (saldoOrigenAntes + saldoDestinoAntes) / 100,
        netoDespues: (saldoOrigenDespues + saldoDestinoDespues) / 100,
      };
    });

    console.log(
      `[transferir] ${resultado.referencia} · $${resultado.monto.toFixed(2)} de ${resultado.origen.name} a ${resultado.destino.name} · autorizó ${auth.nombre}`
    );

    return NextResponse.json({ ok: true, ...resultado }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "ORIGEN_NO_ENCONTRADO") {
      return NextResponse.json({ error: "Cliente origen no encontrado" }, { status: 404 });
    }
    if (msg === "DESTINO_NO_ENCONTRADO") {
      return NextResponse.json({ error: "Cliente destino no encontrado" }, { status: 404 });
    }
    if (msg === "SIN_SALDO_PARA_TRANSFERIR") {
      return NextResponse.json(
        { error: "El cliente origen no tiene deuda pendiente para transferir" },
        { status: 400 }
      );
    }
    if (msg === "MONTO_EXCEDE_SALDO") {
      return NextResponse.json(
        { error: "El monto a transferir no puede superar el saldo pendiente del cliente origen" },
        { status: 400 }
      );
    }
    console.error("[POST /api/admin/restaurant/customers/[customerId]/transferir]", err);
    return NextResponse.json({ error: "Error al transferir saldo" }, { status: 500 });
  }
}
