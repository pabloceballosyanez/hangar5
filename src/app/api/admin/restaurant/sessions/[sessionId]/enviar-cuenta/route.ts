import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enviarCuentaPorCorreo, type RenglonCuenta } from "@/lib/cuenta-email";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/sessions/[sessionId]/enviar-cuenta
 *
 * Manda la cuenta de una sesión al correo del cliente, con el detalle de
 * lo consumido. A discreción: alguien del equipo toca el botón y se manda.
 *
 * Acepta `{ para: "otro@correo.com" }` para mandarla a una dirección
 * distinta cuando el cliente la pide así.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { sessionId } = await params;
    const body = await req.json().catch(() => ({}));
    const para: string | null = typeof body?.para === "string" ? body.para.trim() : null;

    const sesion = await prisma.serviceSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        label: true,
        type: true,
        status: true,
        openedAt: true,
        closedAt: true,
        customer: { select: { name: true, email: true } },
        orders: {
          select: {
            orderItems: {
              select: {
                quantity: true,
                unitPrice: true,
                menuItem: { select: { name: true } },
                variant: { select: { name: true } },
                modifiers: {
                  select: { priceDelta: true, modifier: { select: { name: true } } },
                },
              },
            },
          },
        },
        payments: { select: { amount: true } },
      },
    });

    if (!sesion) {
      return NextResponse.json({ error: "Cuenta no encontrada" }, { status: 404 });
    }

    /* Los renglones vienen en centavos; la plantilla trabaja en pesos. */
    const renglones: RenglonCuenta[] = sesion.orders.flatMap((o) =>
      o.orderItems.map((it) => {
        /* El precio del renglón incluye sus extras. Sin esto el correo
           también salía $20 corto: se imprimía el precio base y el
           cliente veía un total que no cuadraba con sus platillos. */
        const extras = it.modifiers.reduce((s, m) => s + (m.priceDelta || 0), 0);
        const unitarioConExtras = it.unitPrice + extras;
        return {
          cantidad: it.quantity,
          nombre: it.menuItem?.name ?? "Platillo",
          variante: it.variant?.name ?? null,
          modificadores: it.modifiers.map((m) => m.modifier.name),
          precioUnitario: unitarioConExtras / 100,
          total: (it.quantity * unitarioConExtras) / 100,
        };
      })
    );

    const total = renglones.reduce((s, r) => s + r.total, 0);
    const pagado = sesion.payments.reduce((s, p) => s + p.amount, 0) / 100;

    const fecha = (d: Date | null) =>
      d ? new Date(d).toLocaleDateString("es-MX", { day: "2-digit", month: "long", year: "numeric" }) : null;

    const resultado = await enviarCuentaPorCorreo({
      clienteNombre: sesion.customer?.name ?? sesion.label ?? "Cliente",
      clienteEmail: para || sesion.customer?.email || "",
      sesionLabel: sesion.label || "Cuenta",
      abierta: fecha(sesion.openedAt) ?? "",
      cerrada: fecha(sesion.closedAt),
      renglones,
      total,
      pagado,
      /* Lo que quede a deber es deuda en el libro del cliente, no un cobro
         doble: si el cliente ya pagó todo, saldo = 0 y no se imprime. */
      saldo: Math.max(0, Math.round((total - pagado) * 100) / 100),
      negocio: "Hangar 5",
    });

    if (!resultado.ok) {
      return NextResponse.json({ error: resultado.error }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      enviadoA: para || sesion.customer?.email,
      renglones: renglones.length,
      total,
    });
  } catch (err) {
    console.error("[POST enviar-cuenta]", err);
    return NextResponse.json({ error: "Error al enviar la cuenta" }, { status: 500 });
  }
}
