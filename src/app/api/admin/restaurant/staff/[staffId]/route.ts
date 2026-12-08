import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashearPin, pinEsValido } from "@/lib/pines";
import { verifyPassword } from "@/lib/auth";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ staffId: string }> };

function serialize(s: Record<string, unknown>) {
  /* Nunca devolver el hash del PIN al cliente: si el formulario de edición
     lo recibe y lo mete al input, al guardar cualquier otro dato (grado,
     teléfono, correo) reenvía el hash como si fuera un PIN nuevo y falla. */
  const { pin: _pin, ...rest } = s;
  return {
    ...rest,
    tienePin: Boolean(s.pin),
    hourlyRate: typeof s.hourlyRate === "number" ? s.hourlyRate / 100 : s.hourlyRate,
  };
}

// ─── GET: one staff member ───────────────────────────────────────────────────
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { staffId } = await params;
    const staff = await prisma.staff.findUnique({
      where: { id: staffId },
      include: {
        shifts: { orderBy: { startTime: "desc" }, take: 30 },
        clocks: { orderBy: { timestamp: "desc" }, take: 30 },
      },
    });
    if (!staff) {
      return NextResponse.json({ error: "Staff no encontrado" }, { status: 404 });
    }
    return NextResponse.json(serialize(staff as unknown as Record<string, unknown>));
  } catch (err) {
    console.error("[GET /api/admin/restaurant/staff/[staffId]]", err);
    return NextResponse.json({ error: "Error al obtener staff" }, { status: 500 });
  }
}

// ─── PUT: update staff ───────────────────────────────────────────────────────
const updateStaffSchema = z.object({
  name: z.string().min(1).optional(),
  role: z.string().optional(),
  pin: z.string().optional(),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal("")),
  hourlyRate: z.number().nonnegative().optional(),
  isActive: z.boolean().optional(),
  /* Grado del que sale la paga, y si entra o no al sistema. */
  gradoId: z.string().optional().nullable(),
  tieneAcceso: z.boolean().optional(),
  puesto: z.string().trim().max(60).optional().nullable(),
  });

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { staffId } = await params;
    const body = await req.json();
    const parsed = updateStaffSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const existing = await prisma.staff.findUnique({ where: { id: staffId } });
    if (!existing) {
      return NextResponse.json({ error: "Staff no encontrado" }, { status: 404 });
    }

    const data: Record<string, unknown> = { ...parsed.data };
    if (data.email !== undefined) data.email = data.email || null;
    if (data.phone !== undefined) data.phone = data.phone || null;
    if (typeof data.hourlyRate === "number") data.hourlyRate = Math.round(data.hourlyRate * 100);

    /* ── El PIN se hashea SIEMPRE al guardarlo ───────────────────────────
       Antes el PUT guardaba `pin` tal cual, en texto plano. El login lo
       aceptaba y lo migraba a hash en el siguiente acierto, pero hasta
       entonces quedaba expuesto. Y combinado con el `|| '0000'` de la
       pantalla, cualquier edición de ficha (teléfono, correo) dejaba el
       PIN en "0000" legible.

       Ahora: si el campo viene vacío, se descarta y el PIN no se toca.
       Si viene con valor, se valida y se guarda hasheado. */
    if (data.pin !== undefined) {
      const pinTexto = typeof data.pin === "string" ? data.pin.trim() : "";
      if (!pinTexto) {
        delete data.pin;
      } else {
        const val = pinEsValido(pinTexto);
        if (!val.ok) {
          return NextResponse.json({ error: val.motivo ?? "PIN inválido" }, { status: 400 });
        }
        const enUso = await prisma.staff.findMany({
          where: { id: { not: staffId }, pin: { not: null } },
          select: { pin: true },
        });
        const hashes = enUso.map((s) => s.pin!).filter(Boolean);
        if (hashes.some((h) => h === pinTexto || verifyPassword(pinTexto, h))) {
          return NextResponse.json(
            { error: "Ese PIN ya lo usa otra persona. Elige otro." },
            { status: 409 }
          );
        }
        data.pin = hashearPin(pinTexto);
      }
    }

    const updated = await prisma.staff.update({
      where: { id: staffId },
      data,
    });

    return NextResponse.json(serialize(updated as unknown as Record<string, unknown>));
  } catch (err) {
    console.error("[PUT /api/admin/restaurant/staff/[staffId]]", err);
    return NextResponse.json({ error: "Error al actualizar staff" }, { status: 500 });
  }
}

// ─── DELETE: remove staff ────────────────────────────────────────────────────
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { staffId } = await params;

    const existing = await prisma.staff.findUnique({ where: { id: staffId } });
    if (!existing) {
      return NextResponse.json({ error: "Staff no encontrado" }, { status: 404 });
    }

    await prisma.staff.delete({ where: { id: staffId } });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[DELETE /api/admin/restaurant/staff/[staffId]]", err);
    return NextResponse.json({ error: "Error al eliminar staff" }, { status: 500 });
  }
}
