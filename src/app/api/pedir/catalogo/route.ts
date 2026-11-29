import { NextRequest, NextResponse } from "next/server";
import { obtenerCatalogoPedir } from "@/lib/catalogo-pedir";

export const dynamic = "force-dynamic";

/**
 * GET /api/pedir/catalogo?lugar=cafe|restaurante[&simularAhora=ISO]
 *
 * Devuelve en una sola llamada todo lo que necesita `/pedir`:
 *   · `ubicaciones`: las dos ubicaciones con su horario, días y estado real en CDMX
 *   · `ubicacionActual`: la seleccionada (o la abierta por defecto)
 *   · `categorias`: catálogo completo con `modifierGroups` obligatorios + extras + agotado
 *
 * Nota: `simularAhora` (ISO) solo se respeta cuando `IS_PREVIEW === "true"` o
 * `NODE_ENV !== "production"` para poder verificar escenarios de horario/día en preview.
 */
export async function GET(req: NextRequest) {
  try {
    const lugar = req.nextUrl.searchParams.get("lugar");
    const simularAhoraParam = req.nextUrl.searchParams.get("simularAhora");

    let ahora = new Date();
    const permiteSimular =
      process.env.IS_PREVIEW === "true" || process.env.NODE_ENV !== "production";

    if (simularAhoraParam && permiteSimular) {
      const parsed = new Date(simularAhoraParam);
      if (!Number.isNaN(parsed.getTime())) {
        ahora = parsed;
      }
    }

    const catalogo = await obtenerCatalogoPedir(lugar, ahora);
    if (!catalogo) {
      return NextResponse.json(
        { error: "No hay ubicaciones configuradas" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ...catalogo,
      modoPruebaPago: !process.env.MP_ACCESS_TOKEN,
      esPreview: permiteSimular,
    });
  } catch (err) {
    console.error("[GET /api/pedir/catalogo]", err);
    return NextResponse.json(
      { error: "No se pudo cargar el catálogo de pedidos" },
      { status: 500 }
    );
  }
}
