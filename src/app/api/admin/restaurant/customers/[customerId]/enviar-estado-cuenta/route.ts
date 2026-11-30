import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enviarCuentaPorCorreo, type RenglonCuenta } from "@/lib/cuenta-email";
import { estadoCuentaCliente } from "@/lib/estado-cuenta-cliente";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/customers/[customerId]/enviar-estado-cuenta
 *
 * Manda el estado de cuenta COMPLETO: todas las visitas, todo lo consumido
 * (restaurante, café, servicios y alojamiento), lo pagado y el saldo.
 *
 * ── Dos correcciones sobre la versión anterior ──────────────────────
 *
 * 1. Usa src/lib/estado-cuenta-cliente.ts, el MISMO helper que la ficha.
 *    Antes cada uno armaba su lista por separado y el correo nunca incluía
 *    las compras de mostrador del café (serviceSessionId = null).
 *
 * 2. El "pagado" estaba mal calculado: se sumaban TODOS los payments de las
 *    sesiones, incluidos los de método ON_ACCOUNT. Pero "a su cuenta" no es
 *    dinero que entró: es la deuda. El correo le decía al cliente que había
 *    pagado lo que en realidad debía.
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
      select: { id: true, name: true, email: true },
    });

    if (!cliente) {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    }

    const estado = await estadoCuentaCliente(customerId);

    /* El formato del correo espera una lista plana de renglones; se aplana
       de los días que ya vienen agrupados y ordenados. */
    const renglones: (RenglonCuenta & { fecha: Date })[] = estado.dias
      .slice()
      .reverse() // el correo va del más viejo al más nuevo
      .flatMap((d) =>
      d.movimientos.filter((m) => m.tipo === "CARGO").map((r) => ({
        fecha: r.fecha,
        cantidad: r.cantidad,
        nombre: r.nombre,
        /* La procedencia va en el nombre del renglón: el cliente quiere
           saber si fue en la cocina o en el café. */
        variante: r.area,
        modificadores: r.modificadores,
        precioUnitario: r.precioUnitario,
        total: r.total,
      }))
    );

    if (renglones.length === 0) {
      return NextResponse.json(
        { error: "Este cliente no tiene consumos registrados que enviar." },
        { status: 400 }
      );
    }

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
      sesionLabel: "Estado de cuenta · todas sus visitas",
      abierta: fecha(renglones[0].fecha) ?? "",
      cerrada: fecha(renglones[renglones.length - 1].fecha),
      renglones,
      total: estado.totalConsumido,
      pagado: estado.totalPagado,
      saldo: Math.max(0, estado.saldo),
      negocio: "Hangar 5",
    });

    if (!resultado.ok) {
      return NextResponse.json({ error: resultado.error }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      enviadoA: para || cliente.email,
      renglones: renglones.length,
      visitas: estado.visitas,
      total: estado.totalConsumido,
      pagado: estado.totalPagado,
      saldo: estado.saldo,
      areas: estado.areas.map((a) => ({ area: a.area, subtotal: a.subtotal })),
    });
  } catch (err) {
    console.error("[POST enviar-estado-cuenta]", err);
    return NextResponse.json({ error: "Error al enviar el estado de cuenta" }, { status: 500 });
  }
}
