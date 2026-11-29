import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { obtenerAhoraMexico } from "@/lib/horario-ubicacion";

export const dynamic = "force-dynamic";

const agotadoSchema = z.object({
  menuItemId: z.string().min(1),
  ubicacionClave: z.string().min(1),
  agotado: z.boolean(),
});

/**
 * PATCH /api/admin/ubicaciones/agotado
 *
 * Marca o desmarca un platillo como agotado hoy en una ubicación concreta
 * (`MenuItemUbicacion.agotadoManual` + `agotadoFecha` en America/Mexico_City).
 * No toca `disponible` para no borrar la pertenencia del platillo a la ubicación.
 */
export async function PATCH(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });
  }

  const parsed = agotadoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Faltan datos" }, { status: 400 });
  }

  const { menuItemId, ubicacionClave, agotado } = parsed.data;
  const ubicacion = await prisma.ubicacion.findUnique({ where: { clave: ubicacionClave } });
  if (!ubicacion) {
    return NextResponse.json({ error: "Ubicación no encontrada" }, { status: 404 });
  }

  const hoyYmd = obtenerAhoraMexico().ymd;

  const marca = await prisma.menuItemUbicacion.upsert({
    where: { menuItemId_ubicacionId: { menuItemId, ubicacionId: ubicacion.id } },
    update: {
      agotadoManual: agotado,
      agotadoFecha: agotado ? hoyYmd : null,
    },
    create: {
      menuItemId,
      ubicacionId: ubicacion.id,
      disponible: true,
      agotadoManual: agotado,
      agotadoFecha: agotado ? hoyYmd : null,
    },
  });

  return NextResponse.json({ ok: true, marca });
}
