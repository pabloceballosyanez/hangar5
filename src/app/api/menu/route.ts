import { prisma } from "@/lib/prisma";
import { NextResponse, type NextRequest } from "next/server";
import { obtenerCategoriasUbicacion } from "@/lib/catalogo-pedir";

export const dynamic = "force-dynamic";

/**
 * GET /api/menu?lugar=restaurante|cafe
 *
 * El menú público por ubicación.
 *
 * ── Lo que se corrigió en v3 ─────────────────────────────────────────
 * 1. Antes filtraba solo `menuItemModifierGroups` e ignoraba `tipo.modifierGroups`
 *    (herencia por TipoProducto), dejando fuera "Cocción huevos", "Aderezo" y
 *    "Extras Pizza".
 * 2. Antes filtraba solo `priceDelta > 0`, haciendo invisibles los grupos
 *    obligatorios de $0 ("Cocción huevos", "Aderezo").
 *
 * Ahora devuelve cada platillo con:
 *   · `modifierGroups`: TODOS los grupos activos (heredados + propios), con
 *     los obligatorios primero y todas sus opciones activas (incluyendo $0).
 *   · `extras`: lista plana de extras con `priceDelta > 0` para no romper
 *     `/restaurante` ni `/despegue`.
 *   · `agotado` y `alternativas` por ubicación.
 */
export async function GET(req: NextRequest) {
  try {
    const lugar = (req.nextUrl.searchParams.get("lugar") || "restaurante").toLowerCase();

    const ubicacion = await prisma.ubicacion.findFirst({
      where: { clave: lugar },
      select: { id: true, nombre: true },
    });

    if (!ubicacion) {
      return NextResponse.json({ error: `No existe la ubicación "${lugar}"` }, { status: 404 });
    }

    const categories = await obtenerCategoriasUbicacion(ubicacion.id);
    return NextResponse.json(categories);
  } catch (error) {
    console.error("Error fetching menu:", error);
    return NextResponse.json({ error: "Failed to fetch menu" }, { status: 500 });
  }
}
