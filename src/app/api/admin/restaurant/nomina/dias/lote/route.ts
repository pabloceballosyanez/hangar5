import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { diaClaveMx } from "@/lib/fechas-mx";

export const dynamic = "force-dynamic";

/**
 * Registro diario en lote.
 *
 * ── Para qué ────────────────────────────────────────────────────────────
 * Pablo: «en una sola pantalla de registro al final del día yo solo
 * seleccione rápidamente quiénes trabajaron y cuánto… serían como 3 botones
 * por persona, los marco todos juntos y al final un botón de registrar».
 *
 * Un solo POST que guarda todos los marcados del día. Si algo falla, no se
 * guarda ninguno: la transacción lo revierte entero.
 *
 * ── Por qué guarda el monto aquí y no lo calcula después ────────────────
 * El monto se congela al momento de marcar, igual que el grado. Si dentro de
 * un mes sube la tarifa del Grado 2, este día sigue valiendo lo que valía
 * cuando se trabajó. Sin eso, cambiar una tarifa reescribiría el pasado.
 */

const loteSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  registros: z
    .array(
      z.object({
        staffId: z.string().min(1),
        turno: z.enum(["MEDIO_DIA", "NORMAL", "EXTENDIDO"]),
      })
    )
    .min(1, "No hay nada que registrar"),
});

const CAMPO_TURNO = {
  MEDIO_DIA: "medioDia",
  NORMAL: "diaNormal",
  EXTENDIDO: "diaExtendido",
} as const;

const NOMBRE_TURNO = {
  MEDIO_DIA: "Medio día",
  NORMAL: "Día normal",
  EXTENDIDO: "Día extendido",
} as const;

export async function POST(req: NextRequest) {
  const body = await req.json();
  const parsed = loteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos" },
      { status: 400 }
    );
  }

  const { fecha, registros } = parsed.data;

  /* La fecha viene del calendario del usuario; si por lo que sea no llegó,
     se usa hoy en hora de México para no guardar en UTC. */
  const fechaOk = fecha || diaClaveMx(new Date());

  /* No permitir fechas futuras: marcar a alguien que todavía no trabaja
     mañana es casi siempre un error de dedo en el selector. */
  const hoy = diaClaveMx(new Date());
  if (fechaOk > hoy) {
    return NextResponse.json(
      { error: "No puedes registrar días que todavía no pasan." },
      { status: 400 }
    );
  }

  /* Cargar de una vez todo lo necesario: personas con su grado y los días
     que ya tenían marcados en esa fecha. */
  const ids = [...new Set(registros.map((r) => r.staffId))];
  const personas = await prisma.staff.findMany({
    where: { id: { in: ids } },
    include: { grado: true },
  });

  const porId = new Map(personas.map((p) => [p.id, p]));

  /* Validar TODO antes de escribir nada. Es mejor rechazar el lote completo
     que guardar la mitad y dejar el día a medias. */
  const errores: string[] = [];
  for (const r of registros) {
    const p = porId.get(r.staffId);
    if (!p) {
      errores.push(`No existe la persona ${r.staffId}`);
      continue;
    }
    if (!p.grado) {
      errores.push(`${p.name} no tiene grado asignado`);
      continue;
    }
    const monto = p.grado[CAMPO_TURNO[r.turno]];
    if (monto <= 0) {
      errores.push(`${p.name} no tiene tarifa de ${NOMBRE_TURNO[r.turno]}`);
    }
  }

  if (errores.length > 0) {
    return NextResponse.json({ error: errores.join(". ") }, { status: 400 });
  }

  /* Ya existen días en esa fecha: el botón se pudo tocar dos veces. En vez
     de duplicar, se actualiza el turno (los botones son excluyentes). */
  const existentes = await prisma.diaTrabajado.findMany({
    where: { fecha: fechaOk, staffId: { in: ids } },
    select: { id: true, staffId: true, pagoId: true, turno: true },
  });

  const pagados = existentes.filter((e) => e.pagoId);
  if (pagados.length > 0) {
    const nombres = pagados
      .map((e) => porId.get(e.staffId)?.name ?? e.staffId)
      .join(", ");
    return NextResponse.json(
      { error: `Ese día ya está pagado para ${nombres}. Anula el pago primero.` },
      { status: 409 }
    );
  }

  const diasPorStaff = new Map(existentes.map((e) => [e.staffId, e]));

  try {
    const resultado = await prisma.$transaction(async (tx) => {
      let creados = 0;
      let actualizados = 0;
      let total = 0;

      for (const r of registros) {
        const p = porId.get(r.staffId)!;
        const grado = p.grado!;
        const monto = grado[CAMPO_TURNO[r.turno]];
        total += monto;

        const yaExiste = diasPorStaff.get(r.staffId);

        if (yaExiste) {
          /* Si el día ya estaba con otro turno (o el mismo), se reemplaza.
             Se borra y se vuelve a crear porque el índice único incluye el
             turno: actualizarlo daría choque con un duplicado previo. */
          await tx.diaTrabajado.deleteMany({ where: { staffId: r.staffId, fecha: fechaOk } });
          await tx.diaTrabajado.create({
            data: {
              staffId: r.staffId,
              fecha: fechaOk,
              turno: r.turno,
              rolAlMomento: p.role,
              gradoId: grado.id,
              gradoNombreAlMomento: grado.nombre,
              monto,
            },
          });
          actualizados++;
        } else {
          await tx.diaTrabajado.create({
            data: {
              staffId: r.staffId,
              fecha: fechaOk,
              turno: r.turno,
              rolAlMomento: p.role,
              gradoId: grado.id,
              gradoNombreAlMomento: grado.nombre,
              monto,
            },
          });
          creados++;
        }
      }

      return { creados, actualizados, total, personas: registros.length };
    });

    return NextResponse.json({
      ok: true,
      fecha: fechaOk,
      ...resultado,
    });
  } catch (err) {
    console.error("[POST /nomina/dias/lote]", err);
    return NextResponse.json(
      { error: "No se guardó nada. Intenta de nuevo." },
      { status: 500 }
    );
  }
}

/**
 * GET: el tablero del día.
 *
 * Devuelve a TODAS las personas que cobran nómina (con o sin acceso al
 * sistema) con su grado y lo que ya tengan marcado ese día. La pantalla
 * pinta la lista de un jalón y solo compara contra `marcados`.
 *
 * Incluye a los inactivos si tienen un día marcado ese día: si alguien
 * trabajó su último día y lo desactivan esa misma noche, tiene que poder
 * registrarse.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const fecha = url.searchParams.get("fecha") || diaClaveMx(new Date());

  const [personas, dias] = await Promise.all([
    prisma.staff.findMany({
      where: {
        OR: [{ isActive: true }, { diasTrabajados: { some: { fecha } } }],
      },
      include: {
        grado: {
          select: {
            id: true,
            nombre: true,
            medioDia: true,
            diaNormal: true,
            diaExtendido: true,
          },
        },
      },
      orderBy: [{ tieneAcceso: "desc" }, { name: "asc" }],
    }),
    prisma.diaTrabajado.findMany({
      where: { fecha },
      select: { id: true, staffId: true, turno: true, monto: true, pagoId: true },
    }),
  ]);

  const marcados = new Map(dias.map((d) => [d.staffId, d]));

  return NextResponse.json({
    fecha,
    personas: personas.map((p) => {
      const d = marcados.get(p.id);
      return {
        id: p.id,
        nombre: p.name,
        rol: p.role,
        puesto: p.puesto,
        tieneAcceso: p.tieneAcceso,
        activo: p.isActive,
        grado: p.grado
          ? {
              id: p.grado.id,
              nombre: p.grado.nombre,
              medioDia: p.grado.medioDia,
              diaNormal: p.grado.diaNormal,
              diaExtendido: p.grado.diaExtendido,
            }
          : null,
        marcado: d ? { diaId: d.id, turno: d.turno, monto: d.monto, pagado: !!d.pagoId } : null,
      };
    }),
  });
}
