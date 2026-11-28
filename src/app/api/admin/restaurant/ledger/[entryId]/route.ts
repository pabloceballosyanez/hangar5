import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/admin/restaurant/ledger/[entryId]
 *
 * Borra un cargo o abono del libro contable de un cliente. Exige
 * confirmación explícita y un motivo, y devuelve lo que borró para que
 * quede rastro.
 *
 * ── Por qué existe ──────────────────────────────────────────────────
 * El libro es la fuente del saldo de un cliente. Cuando un cargo entra
 * dos veces (por ejemplo al cerrar la misma cuenta dos veces seguidas),
 * no había forma de corregirlo desde la app: había que entrar a la base.
 *
 * Solo para correcciones puntuales: el camino normal es que un cargo
 * entre una vez y no haga falta tocarlo.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ entryId: string }> }
) {
  try {
    const { entryId } = await params;
    const body = await req.json().catch(() => ({}));

    if (body?.confirmar !== "BORRAR") {
      return NextResponse.json(
        { error: 'Falta confirmar. Manda {confirmar:"BORRAR", motivo:"…"}' },
        { status: 400 }
      );
    }

    const motivo = typeof body?.motivo === "string" ? body.motivo.trim() : "";
    if (!motivo) {
      return NextResponse.json(
        { error: "Falta el motivo. Un cargo no se borra sin explicar por qué." },
        { status: 400 }
      );
    }

    const entry = await prisma.customerLedgerEntry.findUnique({ where: { id: entryId } });
    if (!entry) {
      return NextResponse.json({ error: "Cargo no encontrado" }, { status: 404 });
    }

    await prisma.customerLedgerEntry.delete({ where: { id: entryId } });

    console.log(
      `[ledger] Cargo borrado ${entryId} · $${entry.amount / 100} · cliente ${entry.customerId} · motivo: ${motivo}`
    );

    return NextResponse.json({
      ok: true,
      borrado: {
        id: entry.id,
        amount: entry.amount / 100,
        type: entry.type,
        note: entry.note,
        customerId: entry.customerId,
        serviceSessionId: entry.serviceSessionId,
      },
      motivo,
    });
  } catch (err) {
    console.error("[DELETE ledger]", err);
    return NextResponse.json({ error: "Error al borrar el cargo" }, { status: 500 });
  }
}
