import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enviarCuentaPorCorreo, type RenglonCuenta } from "@/lib/cuenta-email";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/customers/[customerId]/enviar-estado-cuenta
 *
 * Manda el estado de cuenta COMPLETO de un cliente: todos los consumos de
 * todas sus visitas, agrupados por día, más los pagos y el saldo.
 *
 * Pablo: "cuando pido el resumen de todas las operaciones no me deja
 * enviarlo por correo. Solo se puede mandar las órdenes individuales. creo
 * que lo más importante es el consolidado completo".
 *
 * A discreción: nada sale solo. Acepta `{ para: "otro@correo.com" }` para
 * mandarlo a otra dirección cuando el cliente la pida así.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const { customerId } = await params;
    const body = await req.json().catch(() => ({}));
    const para: string | null = typeof body?.para === "string" ? body.para.trim() : null;

    const cliente = await prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        name: true,
        email: true,
        ledgerEntries: {
          select: { amount: true, type: true, note: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        },
        sessions: {
          orderBy: { openedAt: "asc" },
          select: {
            id: true,
            label: true,
            status: true,
            openedAt: true,
            closedAt: true,
            orders: {
              orderBy: { createdAt: "asc" },
              select: {
                createdAt: true,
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
            payments: { select: { amount: true, method: true } },
          },
        },
      },
    });

    if (!cliente) {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    }

    /* Todos los renglones de todas las sesiones, en orden cronológico.
       El precio del renglón incluye sus extras: OrderItem.unitPrice es solo
       el base y el modificador guarda su priceDelta aparte. */
    const renglones: (RenglonCuenta & { fecha: Date })[] = cliente.sessions.flatMap((s) =>
      s.orders.flatMap((o) =>
        o.orderItems.map((it) => {
          const extras = it.modifiers.reduce((sum, m) => sum + (m.priceDelta || 0), 0);
          const unitario = it.unitPrice + extras;
          return {
            fecha: o.createdAt,
            cantidad: it.quantity,
            nombre: it.menuItem?.name ?? "Platillo",
            variante: it.variant?.name ?? null,
            modificadores: it.modifiers.map((m) => m.modifier.name),
            precioUnitario: unitario / 100,
            total: (it.quantity * unitario) / 100,
          };
        })
      )
    );

    if (renglones.length === 0) {
      return NextResponse.json(
        { error: "Este cliente no tiene consumos registrados que enviar." },
        { status: 400 }
      );
    }

    const total = renglones.reduce((s, r) => s + r.total, 0);
    const pagado = cliente.sessions.reduce(
      (s, ses) => s + ses.payments.reduce((x, p) => x + p.amount, 0),
      0
    ) / 100;

    /* El saldo sale del libro contable, igual que en la ficha: es la fuente
       de verdad de la deuda. */
    const saldo = cliente.ledgerEntries.reduce((s, e) => s + e.amount, 0) / 100;

    const fecha = (d: Date | null) =>
      d
        ? new Date(d).toLocaleDateString("es-MX", {
            day: "2-digit",
            month: "long",
            year: "numeric",
            timeZone: "America/Mexico_City",
          })
        : null;

    const resultado = await enviarCuentaPorCorreo({
      clienteNombre: cliente.name,
      clienteEmail: para || cliente.email || "",
      /* El consolidado abarca varias visitas: se etiqueta como estado de
         cuenta, no como una sesión concreta. */
      sesionLabel: "Estado de cuenta · todas sus visitas",
      abierta: fecha(renglones[0].fecha) ?? "",
      cerrada: fecha(renglones[renglones.length - 1].fecha),
      renglones,
      total,
      pagado,
      saldo: Math.max(0, Math.round(saldo * 100) / 100),
      negocio: "Hangar 5",
    });

    if (!resultado.ok) {
      return NextResponse.json({ error: resultado.error }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      enviadoA: para || cliente.email,
      renglones: renglones.length,
      visitas: cliente.sessions.length,
      total,
      saldo,
    });
  } catch (err) {
    console.error("[POST enviar-estado-cuenta]", err);
    return NextResponse.json({ error: "Error al enviar el estado de cuenta" }, { status: 500 });
  }
}
