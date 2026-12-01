import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { autorizarSupervisor } from "@/lib/autorizacion";

export const dynamic = "force-dynamic";

/**
 * Tarifas por puesto.
 *
 * Pablo: "Puedes crear un endpoint donde el administrador pueda colocar los
 * montos?"
 *
 * La tarifa es POR PUESTO (no por persona) y tiene tres turnos: medio día,
 * normal y extendido. Así, si mañana entra otro mesero, hereda la tarifa de
 * mesero sin que nadie tenga que capturarla de nuevo.
 *
 * Solo un administrador puede cambiarlas: un aumento de sueldo no puede
 * quedar al alcance de cualquiera con PIN.
 */

const schema = z.object({
  rol: z.string().min(1),
  /* En PESOS: la pantalla captura pesos y aquí se guarda en centavos. */
  medioDia: z.number().min(0).max(100000),
  diaNormal: z.number().min(0).max(100000),
  diaExtendido: z.number().min(0).max(100000),
  notas: z.string().max(200).optional().nullable(),
  supervisorPin: z.string().min(1),
});

const ROLES = ["SUPER_ADMIN", "GERENTE", "MESERO", "COCINERO", "BAR", "CAJA"];

const ETIQUETA_ROL: Record<string, string> = {
  SUPER_ADMIN: "Administrador",
  GERENTE: "Gerente",
  MESERO: "Mesero",
  COCINERO: "Cocinero",
  BAR: "Barra",
  CAJA: "Caja",
};

function serializar(t: {
  rol: string;
  medioDia: number;
  diaNormal: number;
  diaExtendido: number;
  notas: string | null;
  updatedAt: Date;
}) {
  return {
    rol: t.rol,
    etiqueta: ETIQUETA_ROL[t.rol] ?? t.rol,
    medioDia: t.medioDia / 100,
    diaNormal: t.diaNormal / 100,
    diaExtendido: t.diaExtendido / 100,
    notas: t.notas,
    actualizado: t.updatedAt,
  };
}

/** GET — todas las tarifas (las que falten se muestran en cero). */
export async function GET() {
  const guardadas = await prisma.tarifaPuesto.findMany({ orderBy: { rol: "asc" } });
  const porRol = new Map(guardadas.map((t) => [t.rol, t] as const));

  const todas = ROLES.map((rol) => {
    const t = porRol.get(rol);
    return t
      ? serializar(t)
      : {
          rol,
          etiqueta: ETIQUETA_ROL[rol] ?? rol,
          medioDia: 0,
          diaNormal: 0,
          diaExtendido: 0,
          notas: null,
          actualizado: null,
        };
  });

  return NextResponse.json(todas);
}

/** POST — crear o actualizar la tarifa de un puesto. */
export async function POST(req: NextRequest) {
  try {
    const cuerpo = await req.json().catch(() => ({}));
    const parseo = schema.safeParse(cuerpo);
    if (!parseo.success) {
      return NextResponse.json(
        { error: "Faltan datos o los montos no son válidos", detalle: parseo.error.issues },
        { status: 400 }
      );
    }
    const d = parseo.data;

    if (!ROLES.includes(d.rol)) {
      return NextResponse.json({ error: "Ese puesto no existe" }, { status: 400 });
    }

    const quien = await autorizarSupervisor(d.supervisorPin);
    if (!quien.ok) {
      return NextResponse.json({ error: quien.motivo ?? "No autorizado" }, { status: 403 });
    }

    const datos = {
      medioDia: Math.round(d.medioDia * 100),
      diaNormal: Math.round(d.diaNormal * 100),
      diaExtendido: Math.round(d.diaExtendido * 100),
      notas: d.notas ?? null,
    };

    const t = await prisma.tarifaPuesto.upsert({
      where: { rol: d.rol },
      update: datos,
      create: { rol: d.rol, ...datos },
    });

    return NextResponse.json({ ok: true, tarifa: serializar(t) });
  } catch (err) {
    console.error("[POST tarifas]", err);
    return NextResponse.json({ error: "No se pudo guardar la tarifa" }, { status: 500 });
  }
}
