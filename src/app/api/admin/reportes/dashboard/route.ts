import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getStaffSession } from "@/lib/auth";
import { puede } from "@/lib/permisos";
import { obtenerDashboardCorte1 } from "@/lib/dashboard-reportes";

export const dynamic = "force-dynamic";

function autorizado(req: NextRequest): boolean {
  if (getAdminSession(req)) return true;
  const staff = getStaffSession(req);
  return !!staff && puede(staff.role, "reportes");
}

/**
 * GET /api/admin/reportes/dashboard
 *   ?preset=hoy|semana|mes|personalizado
 *   &desde=YYYY-MM-DD
 *   &hasta=YYYY-MM-DD
 *   &refresh=1  (invalida la caché de 5 min y vuelve a descargar el respaldo)
 *
 * TODOS los montos regresan en CENTAVOS (enteros). Nunca en pesos.
 * Nunca se cachea en navegador/CDN (`Cache-Control: private, no-store`).
 */
export async function GET(req: NextRequest) {
  if (!autorizado(req)) {
    return NextResponse.json(
      { error: "No autorizado" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  const { searchParams } = new URL(req.url);
  const preset = searchParams.get("preset");
  const desde = searchParams.get("desde");
  const hasta = searchParams.get("hasta");
  const forzarActualizacion = searchParams.get("refresh") === "1";

  const resultado = await obtenerDashboardCorte1({
    preset,
    desde,
    hasta,
    forzarActualizacion,
  });

  if (!resultado.ok) {
    const status =
      resultado.codigo === "SIN_CONFIGURACION"
        ? 503
        : resultado.codigo === "AUTH_FALLIDA"
          ? 502
          : 502;
    return NextResponse.json(resultado, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  return NextResponse.json(resultado, {
    status: 200,
    headers: { "Cache-Control": "private, no-store" },
  });
}
