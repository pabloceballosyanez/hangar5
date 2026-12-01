import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { autorizarSupervisor } from "@/lib/autorizacion";

export const dynamic = "force-dynamic";

/**
 * Pagos de nómina: cerrar la semana y pagar lo acumulado.
 *
 * Pablo: "Pago por semana (marco días, cierro semana)".
 *
 * El pago toma TODOS los días pendientes de esa persona en el rango y los
 * liga al pago. Así un día no se puede pagar dos veces: en cuanto tiene
 * pagoId, deja de aparecer como pendiente.
 *
 * Pide PIN de administrador: manejar dinero de nómina no puede quedar al
 * alcance de cualquiera con PIN.
 */

const schema = z.object({
  staffId: z.string().min(1),
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  metodo: z.enum(["CASH", "TRANSFER"]),
  notas: z.string().max(300).optional().nullable(),
  supervisorPin: z.string().min(1),
});

const ETIQUETA_METODO: Record<string, string> = {
  CASH: "Efectivo",
  TRANSFER: "Transferencia",
};

/**
 * GET /api/admin/restaurant/nomina/pagos?staffId=
 *
 * Los pagos registrados, con el detalle de cuántos días cubrió cada uno.
 */
export async function GET(req: NextRequest) {
  const staffId = new URL(req.url).searchParams.get("staffId");

  const pagos = await prisma.pagoStaff.findMany({
    where: staffId ? { staffId } : undefined,
    include: {
      staff: { select: { name: true, role: true } },
      dias: { select: { fecha: true, turno: true, monto: true }, orderBy: { fecha: "asc" } },
    },
    orderBy: { fechaPago: "desc" },
    take: 100,
  });

  return NextResponse.json(
    pagos.map((p) => ({
      id: p.id,
      staffId: p.staffId,
      staffNombre: p.staff.name,
      monto: p.monto / 100,
      metodo: p.metodo,
      etiquetaMetodo: ETIQUETA_METODO[p.metodo] ?? p.metodo,
      fechaPago: p.fechaPago,
      desde: p.desde,
      hasta: p.hasta,
      notas: p.notas,
      registradoPor: p.registradoPor,
      dias: p.dias.length,
    }))
  );
}

/**
 * POST — registra el pago de la semana.
 *
 * Todo va en una transacción: el pago y la liga de sus días. Si algo falla a
 * la mitad, no queda un pago huérfano ni días marcados como pagados sin
 * pago que los respalde.
 */
export async function POST(req: NextRequest) {
  try {
    const cuerpo = await req.json().catch(() => ({}));
    const parseo = schema.safeParse(cuerpo);
    if (!parseo.success) {
      return NextResponse.json(
        { error: "Faltan datos", detalle: parseo.error.issues },
        { status: 400 }
      );
    }
    const d = parseo.data;

    if (d.desde > d.hasta) {
      return NextResponse.json(
        { error: "La fecha inicial no puede ser posterior a la final" },
        { status: 400 }
      );
    }

    const staff = await prisma.staff.findUnique({ where: { id: d.staffId } });
    if (!staff) {
      return NextResponse.json({ error: "Esa persona no existe" }, { status: 404 });
    }

    /* Días pendientes de esa persona en el rango. */
    const pendientes = await prisma.diaTrabajado.findMany({
      where: {
        staffId: d.staffId,
        pagoId: null,
        fecha: { gte: d.desde, lte: d.hasta },
      },
      orderBy: { fecha: "asc" },
    });

    if (pendientes.length === 0) {
      return NextResponse.json(
        { error: `No hay días pendientes de ${staff.name} entre ${d.desde} y ${d.hasta}.` },
        { status: 400 }
      );
    }

    const quien = await autorizarSupervisor(d.supervisorPin);
    if (!quien.ok) {
      return NextResponse.json({ error: quien.motivo ?? "No autorizado" }, { status: 403 });
    }

    const monto = pendientes.reduce((s, x) => s + x.monto, 0);

    const pago = await prisma.$transaction(async (tx) => {
      const creado = await tx.pagoStaff.create({
        data: {
          staffId: d.staffId,
          monto,
          metodo: d.metodo,
          desde: d.desde,
          hasta: d.hasta,
          notas: d.notas ?? null,
          registradoPor: quien.nombre ?? null,
        },
      });

      await tx.diaTrabajado.updateMany({
        where: { id: { in: pendientes.map((p) => p.id) } },
        data: { pagoId: creado.id },
      });

      return creado;
    });

    return NextResponse.json({
      ok: true,
      pago: {
        id: pago.id,
        staffNombre: staff.name,
        monto: monto / 100,
        metodo: pago.metodo,
        etiquetaMetodo: ETIQUETA_METODO[pago.metodo],
        dias: pendientes.length,
        desde: pago.desde,
        hasta: pago.hasta,
        registradoPor: quien.nombre,
      },
    });
  } catch (err) {
    console.error("[POST pago nomina]", err);
    return NextResponse.json({ error: "No se pudo registrar el pago" }, { status: 500 });
  }
}
