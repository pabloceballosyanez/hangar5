import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { obtenerAhoraMexico } from "@/lib/horario-ubicacion";

export const dynamic = "force-dynamic";

const estadoSchema = z.object({
  clave: z.string().min(1),
  pedidosOnlinePausados: z.boolean().optional(),
  pausaMotivo: z.string().max(120).nullable().optional(),
  pausarMinutos: z.number().int().min(5).max(480).nullable().optional(),
  diasApertura: z.string().optional(),
  horaAperturaMin: z.number().int().min(0).max(1439).optional(),
  horaCierreMin: z.number().int().min(0).max(1439).optional(),
  prepMinutos: z.number().int().min(1).max(120).optional(),
});

/**
 * PATCH /api/admin/ubicaciones/estado
 *
 * Permite pausar/reanudar pedidos en línea o ajustar horarios/días de una
 * ubicación (Café del Despegue o Cocina) desde Admin, `/cafe` o `/kds`.
 */
export async function PATCH(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });
  }

  const parsed = estadoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const d = parsed.data;
  const ubicacion = await prisma.ubicacion.findUnique({ where: { clave: d.clave } });
  if (!ubicacion) {
    return NextResponse.json({ error: "Ubicación no encontrada" }, { status: 404 });
  }

  const hoyYmd = obtenerAhoraMexico().ymd;
  const updateData: Record<string, unknown> = {};

  if (typeof d.pedidosOnlinePausados === "boolean") {
    updateData.pedidosOnlinePausados = d.pedidosOnlinePausados;
    if (d.pedidosOnlinePausados) {
      updateData.pausadoElDia = hoyYmd;
      updateData.pausaMotivo = d.pausaMotivo ?? null;
      updateData.pausadoHasta = d.pausarMinutos
        ? new Date(Date.now() + d.pausarMinutos * 60_000)
        : null;
    } else {
      updateData.pausadoElDia = null;
      updateData.pausaMotivo = null;
      updateData.pausadoHasta = null;
    }
  }

  if (d.diasApertura !== undefined) updateData.diasApertura = d.diasApertura;
  if (d.horaAperturaMin !== undefined) updateData.horaAperturaMin = d.horaAperturaMin;
  if (d.horaCierreMin !== undefined) updateData.horaCierreMin = d.horaCierreMin;
  if (d.prepMinutos !== undefined) updateData.prepMinutos = d.prepMinutos;

  const actualizada = await prisma.ubicacion.update({
    where: { id: ubicacion.id },
    data: updateData,
  });

  return NextResponse.json({ ok: true, ubicacion: actualizada });
}
