import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { diaClaveMx } from "@/lib/fechas-mx";

export const dynamic = "force-dynamic";

/**
 * Días trabajados.
 *
 * Pablo: "la idea es registrar los días de trabajo de los empleados y
 * tendremos 2 tipos de días. Normal y Extra. Para que cada día al finalizar
 * se ponga que se trabajó".
 *
 * Después lo afinó a tres turnos por puesto: medio día, normal y extendido.
 * El monto se CONGELA al marcar el día: si mañana sube la tarifa, lo que ya
 * se trabajó conserva su valor.
 */

const turnoSchema = z.enum(["MEDIO_DIA", "NORMAL", "EXTENDIDO"]);

const marcarSchema = z.object({
  staffId: z.string().min(1),
  /* "YYYY-MM-DD" en hora de México. Si no viene, se usa hoy. */
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  turno: turnoSchema,
  notas: z.string().max(200).optional().nullable(),
});

const TURNOS = ["MEDIO_DIA", "NORMAL", "EXTENDIDO"] as const;

const ETIQUETA_TURNO: Record<string, string> = {
  MEDIO_DIA: "Medio día",
  NORMAL: "Día normal",
  EXTENDIDO: "Día extendido",
};

/** Toma el monto que corresponde al puesto y turno desde la tarifa. */
function montoDeTarifa(
  tarifa: { medioDia: number; diaNormal: number; diaExtendido: number } | null,
  turno: string
): number {
  if (!tarifa) return 0;
  if (turno === "MEDIO_DIA") return tarifa.medioDia;
  if (turno === "EXTENDIDO") return tarifa.diaExtendido;
  return tarifa.diaNormal;
}

/**
 * GET /api/admin/restaurant/nomina/dias?staffId=&desde=&hasta=
 *
 * Los días trabajados, con su monto y si ya se pagaron.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const staffId = url.searchParams.get("staffId");
  const desde = url.searchParams.get("desde");
  const hasta = url.searchParams.get("hasta");
  const soloPendientes = url.searchParams.get("pendientes") === "1";

  const dias = await prisma.diaTrabajado.findMany({
    where: {
      ...(staffId ? { staffId } : {}),
      ...(desde ? { fecha: { gte: desde } } : {}),
      ...(hasta ? { fecha: { lte: hasta } } : {}),
      ...(soloPendientes ? { pagoId: null } : {}),
    },
    include: {
      staff: { select: { id: true, name: true, role: true } },
      pago: { select: { id: true, metodo: true, fechaPago: true } },
    },
    orderBy: [{ fecha: "desc" }, { createdAt: "asc" }],
  });

  return NextResponse.json(
    dias.map((d) => ({
      id: d.id,
      fecha: d.fecha,
      turno: d.turno,
      etiquetaTurno: ETIQUETA_TURNO[d.turno] ?? d.turno,
      staffId: d.staffId,
      staffNombre: d.staff.name,
      rolAlMomento: d.rolAlMomento,
      /* Los montos en la base SIEMPRE son centavos y las pantallas de nómina
         formatean con pesos(centavos) que divide entre 100. No dividir aquí. */
      monto: d.monto,
      pagado: d.pagoId !== null,
      pagoMetodo: d.pago?.metodo ?? null,
      notas: d.notas,
    }))
  );
}

/**
 * POST — marca un día como trabajado.
 *
 * El monto sale de la tarifa del PUESTO de la persona. Si ese puesto no
 * tiene tarifa capturada, se rechaza: es mejor que no se pueda marcar a que
 * se acumule un día en $0 sin que nadie lo note.
 */
export async function POST(req: NextRequest) {
  try {
    const cuerpo = await req.json().catch(() => ({}));
    const parseo = marcarSchema.safeParse(cuerpo);
    if (!parseo.success) {
      return NextResponse.json(
        { error: "Faltan datos", detalle: parseo.error.issues },
        { status: 400 }
      );
    }
    const d = parseo.data;

    const staff = await prisma.staff.findUnique({ where: { id: d.staffId } });
    if (!staff) {
      return NextResponse.json({ error: "Esa persona no existe" }, { status: 404 });
    }

    const tarifa = await prisma.tarifaPuesto.findUnique({ where: { rol: staff.role } });
    if (!tarifa) {
      return NextResponse.json(
        {
          error: `El puesto "${staff.role}" no tiene tarifa capturada. Captúrala antes de marcar días.`,
        },
        { status: 400 }
      );
    }

    const monto = montoDeTarifa(tarifa, d.turno);
    if (monto <= 0) {
      return NextResponse.json(
        {
          error: `La tarifa de "${staff.role}" no tiene monto para ${
            ETIQUETA_TURNO[d.turno] ?? d.turno
          }.`,
        },
        { status: 400 }
      );
    }

    /* La fecha se calcula en hora de México: el servidor corre en UTC y a
       las 7 de la tarde ya sería "mañana" allá. */
    const fecha = d.fecha ?? diaClaveMx(new Date());

    const existente = await prisma.diaTrabajado.findUnique({
      where: { staffId_fecha_turno: { staffId: d.staffId, fecha, turno: d.turno } },
    });

    if (existente) {
      return NextResponse.json(
        {
          error: `${staff.name} ya tiene ${ETIQUETA_TURNO[d.turno]} marcado el ${fecha}.`,
          yaExiste: true,
        },
        { status: 409 }
      );
    }

    const creado = await prisma.diaTrabajado.create({
      data: {
        staffId: d.staffId,
        fecha,
        turno: d.turno,
        rolAlMomento: staff.role,
        monto,
        notas: d.notas ?? null,
      },
    });

    return NextResponse.json({
      ok: true,
      dia: {
        id: creado.id,
        fecha: creado.fecha,
        turno: creado.turno,
        etiquetaTurno: ETIQUETA_TURNO[creado.turno],
        staffNombre: staff.name,
        monto: creado.monto,
      },
    });
  } catch (err) {
    console.error("[POST dias trabajados]", err);
    return NextResponse.json({ error: "No se pudo marcar el día" }, { status: 500 });
  }
}

/**
 * DELETE — quita un día marcado por error.
 *
 * No se puede quitar un día que ya se pagó: primero habría que anular el
 * pago, para que la nómina nunca quede descuadrada.
 */
export async function DELETE(req: NextRequest) {
  try {
    const cuerpo = await req.json().catch(() => ({}));
    const id = typeof cuerpo?.id === "string" ? cuerpo.id : "";
    if (!id) return NextResponse.json({ error: "Falta el id del día" }, { status: 400 });

    const dia = await prisma.diaTrabajado.findUnique({ where: { id } });
    if (!dia) return NextResponse.json({ error: "Ese día no existe" }, { status: 404 });

    if (dia.pagoId) {
      return NextResponse.json(
        { error: "Ese día ya se pagó. Anula el pago primero." },
        { status: 409 }
      );
    }

    await prisma.diaTrabajado.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[DELETE dia trabajado]", err);
    return NextResponse.json({ error: "No se pudo borrar" }, { status: 500 });
  }
}
