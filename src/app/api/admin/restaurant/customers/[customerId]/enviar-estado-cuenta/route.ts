import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  enviarCuentaPorCorreo,
  type DiaCorreo,
  type RenglonCuenta,
} from "@/lib/cuenta-email";
import { estadoCuentaCliente } from "@/lib/estado-cuenta-cliente";
import { fechaLargaMx } from "@/lib/fechas-mx";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/customers/[customerId]/enviar-estado-cuenta
 *
 * Manda el estado de cuenta COMPLETO por día:
 *  · cada consumo con su HORA DE ENTREGA y forma de pago (pagado en el momento vs a cuenta)
 *  · todos los ABONOS con fecha, hora y método (efectivo, tarjeta, transferencia, MercadoPago)
 *  · total de cada día: consumido, pagado y saldo del día
 *  · resumen general separando lo pagado en el momento de lo que quedó a cuenta,
 *    y saldo actual (pendiente, al corriente o a favor).
 *
 * A discreción: nada sale solo. Acepta `{ para: "otro@correo.com" }` para
 * mandarlo a otra dirección (o pruebas).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const { customerId } = await params;
    const body = await req.json().catch(() => ({}));
    const para: string | null = typeof body?.para === "string" ? body.para.trim() : null;
    const modoPrueba: boolean = body?.modoPrueba === true;

    const cliente = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, email: true },
    });

    if (!cliente) {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    }

    const estado = await estadoCuentaCliente(customerId);

    // Orden cronológico: del día más antiguo al más reciente
    const diasOrdenados = estado.dias.slice().reverse();

    const diasCorreo: DiaCorreo[] = diasOrdenados.map((d) => {
      const pagadoEnMomento =
        Math.round(
          d.movimientos
            .filter((m) => m.tipo === "CARGO" && m.pagado)
            .reduce((s, m) => s + m.total, 0) * 100
        ) / 100;
      const aCuenta =
        Math.round(
          d.movimientos
            .filter((m) => m.tipo === "CARGO" && !m.pagado)
            .reduce((s, m) => s + m.total, 0) * 100
        ) / 100;

      return {
        dia: d.dia,
        etiqueta: d.etiqueta,
        movimientos: d.movimientos.map((m) => ({
          tipo: m.tipo,
          hora: m.hora,
          area: m.area,
          nombre: m.nombre,
          cantidad: m.cantidad,
          variante: m.variante,
          modificadores: m.modificadores,
          precioUnitario: m.precioUnitario,
          formaPago: m.formaPago,
          metodo: m.metodo,
          pagado: m.pagado,
          total: m.total,
        })),
        consumido: d.cargos,
        pagadoEnMomento,
        aCuenta,
        abonos: d.abonos,
        pagado: d.pagado,
        saldo: d.saldo,
      };
    });

    const todosMovimientos = diasOrdenados.flatMap((d) => d.movimientos);
    if (todosMovimientos.length === 0) {
      return NextResponse.json(
        { error: "Este cliente no tiene movimientos registrados que enviar." },
        { status: 400 }
      );
    }

    const renglones: RenglonCuenta[] = todosMovimientos
      .filter((m) => m.tipo === "CARGO")
      .map((r) => ({
        cantidad: r.cantidad,
        nombre: r.nombre,
        variante: r.area,
        modificadores: r.modificadores,
        precioUnitario: r.precioUnitario,
        total: r.total,
        hora: r.hora,
        formaPago: r.formaPago,
        pagado: r.pagado,
      }));

    const pagadoEnMomentoTotal =
      Math.round(diasCorreo.reduce((s, d) => s + d.pagadoEnMomento, 0) * 100) / 100;
    const consumoACuentaTotal =
      Math.round(diasCorreo.reduce((s, d) => s + d.aCuenta, 0) * 100) / 100;
    const abonosACuentaTotal =
      Math.round(diasCorreo.reduce((s, d) => s + d.abonos, 0) * 100) / 100;

    const primeraFecha = todosMovimientos[0]?.fecha ?? null;
    const ultimaFecha = todosMovimientos[todosMovimientos.length - 1]?.fecha ?? null;

    const resultado = await enviarCuentaPorCorreo({
      clienteNombre: cliente.name,
      clienteEmail: para || cliente.email || "",
      sesionLabel: "Estado de cuenta · todas sus visitas",
      abierta: primeraFecha ? fechaLargaMx(primeraFecha) : "",
      cerrada: ultimaFecha ? fechaLargaMx(ultimaFecha) : null,
      renglones,
      dias: diasCorreo,
      resumen: {
        consumidoTotal: estado.totalConsumido,
        pagadoEnMomento: pagadoEnMomentoTotal,
        consumoACuenta: consumoACuentaTotal,
        abonosACuenta: abonosACuentaTotal,
        pagadoTotal: estado.totalPagado,
        saldoActual: estado.saldo, // conserva signo: negativo = saldo a favor
      },
      total: estado.totalConsumido,
      pagado: estado.totalPagado,
      saldo: estado.saldo,
      negocio: "Hangar 5",
      sinCopia: modoPrueba,
    });

    if (!resultado.ok) {
      return NextResponse.json({ error: resultado.error }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      enviadoA: para || cliente.email,
      renglones: renglones.length,
      abonos: todosMovimientos.filter((m) => m.tipo === "ABONO").length,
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
