import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { autorizarSupervisor } from "@/lib/autorizacion";

export const dynamic = "force-dynamic";

/**
 * Grados de nómina.
 *
 * ── Por qué existe ──────────────────────────────────────────────────────
 * Pablo: «la paga la define el grado, no el rol». Un grado es un escalón
 * salarial con tres montos: medio día, día normal y día extendido.
 *
 * ── Regla que protege el dinero ─────────────────────────────────────────
 * Cambiar un grado NO reescribe el pasado. Los días ya marcados guardan su
 * monto congelado. Si mañana subes el Grado 2 de $500 a $550, los días que
 * ya se trabajaron siguen valiendo $500 y los nuevos valen $550. Eso es a
 * propósito: nadie debe cobrar retroactivo sin saberlo.
 *
 * Cambiar montos pide PIN de supervisor porque define cuánto se paga.
 */

const gradosSchema = z.object({
  nombre: z.string().trim().min(1, "El nombre es obligatorio").max(40),
  grupo: z.string().trim().max(30).optional().nullable(),
  orden: z.number().int().min(0).max(999).optional(),
  medioDia: z.number().int().min(0).max(100_000_00),
  diaNormal: z.number().int().min(0).max(100_000_00),
  diaExtendido: z.number().int().min(0).max(100_000_00),
  activo: z.boolean().optional(),
  notas: z.string().trim().max(200).optional().nullable(),
  pin: z.string().optional(),
});

export async function GET() {
  const grados = await prisma.gradoNomina.findMany({
    orderBy: [{ orden: "asc" }, { nombre: "asc" }],
    include: { _count: { select: { personas: true } } },
  });

  return NextResponse.json(
    grados.map((g: { id: string; nombre: string; grupo: string | null; orden: number; medioDia: number; diaNormal: number; diaExtendido: number; activo: boolean; notas: string | null; _count: { personas: number } }) => ({
      id: g.id,
      nombre: g.nombre,
      grupo: g.grupo,
      orden: g.orden,
      medioDia: g.medioDia,
      diaNormal: g.diaNormal,
      diaExtendido: g.diaExtendido,
      activo: g.activo,
      notas: g.notas,
      personas: g._count.personas,
    }))
  );
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const parsed = gradosSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos" },
      { status: 400 }
    );
  }

  const auth = await autorizarSupervisor(parsed.data.pin ?? "");
  if (!auth.ok) return NextResponse.json({ error: auth.motivo }, { status: 403 });

  const { pin: _pin, ...datos } = parsed.data;

  const existe = await prisma.gradoNomina.findUnique({ where: { nombre: datos.nombre } });
  if (existe) {
    return NextResponse.json({ error: "Ya hay un grado con ese nombre" }, { status: 409 });
  }

  const grado = await prisma.gradoNomina.create({
    data: {
      nombre: datos.nombre,
      grupo: datos.grupo ?? null,
      orden: datos.orden ?? 0,
      medioDia: datos.medioDia,
      diaNormal: datos.diaNormal,
      diaExtendido: datos.diaExtendido,
      activo: datos.activo ?? true,
      notas: datos.notas ?? null,
    },
  });

  return NextResponse.json(grado, { status: 201 });
}

export async function PUT(req: NextRequest) {
  const body = await req.json();
  const { id, ...resto } = body ?? {};
  if (!id) return NextResponse.json({ error: "Falta el grado" }, { status: 400 });

  const parsed = gradosSchema.partial().safeParse(resto);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos" },
      { status: 400 }
    );
  }

  const auth = await autorizarSupervisor(parsed.data.pin ?? "");
  if (!auth.ok) return NextResponse.json({ error: auth.motivo }, { status: 403 });

  const { pin: _pin, ...datos } = parsed.data;

  if (datos.nombre) {
    const choque = await prisma.gradoNomina.findFirst({
      where: { nombre: datos.nombre, id: { not: id } },
    });
    if (choque) {
      return NextResponse.json({ error: "Ya hay un grado con ese nombre" }, { status: 409 });
    }
  }

  const grado = await prisma.gradoNomina.update({ where: { id }, data: datos });
  return NextResponse.json(grado);
}

/**
 * DELETE: borrar un grado.
 *
 * ── Por qué con tanta guarda ────────────────────────────────────────────
 * Un grado tiene días trabajados colgando. Si se borra el grado, el
 * `onDelete: SetNull` deja esos días con gradoId vacío — y aunque el monto
 * congelado se conserva, el historial pierde con qué grado se pagó.
 *
 * Por eso se niega a borrar si:
 *   1. Alguien lo tiene asignado ahora mismo.
 *   2. Hay días trabajados registrados con él.
 *
 * El caso legítimo es borrar un grado creado por error y que nunca se usó,
 * (como el "Prueba" que creé al verificar la API). Para lo demás, se
 * desactiva en vez de borrarse.
 */
export async function DELETE(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const { id, pin } = body ?? {};
  if (!id) return NextResponse.json({ error: "Falta el grado" }, { status: 400 });

  const auth = await autorizarSupervisor(pin ?? "");
  if (!auth.ok) return NextResponse.json({ error: auth.motivo }, { status: 403 });

  const grado = await prisma.gradoNomina.findUnique({
    where: { id },
    include: { _count: { select: { personas: true, dias: true } } },
  });
  if (!grado) return NextResponse.json({ error: "Ese grado no existe" }, { status: 404 });

  if (grado._count.personas > 0) {
    return NextResponse.json(
      {
        error: `${grado.nombre} lo tienen ${grado._count.personas} ${
          grado._count.personas === 1 ? "persona" : "personas"
        }. Cámbiales el grado antes de borrarlo.`,
      },
      { status: 409 }
    );
  }

  if (grado._count.dias > 0) {
    return NextResponse.json(
      {
        error: `Hay ${grado._count.dias} días registrados con este grado. Desactívalo en vez de borrarlo, para no perder el historial.`,
      },
      { status: 409 }
    );
  }

  await prisma.gradoNomina.delete({ where: { id } });
  return NextResponse.json({ ok: true, nombre: grado.nombre });
}
