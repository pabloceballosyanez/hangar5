import { NextRequest, NextResponse } from "next/server";
import { ejecutarRecordatoriosSemanales } from "@/lib/recordatorio-pago";

export const dynamic = "force-dynamic";

/**
 * POST /api/cron/recordatorios-pago
 *
 * Endpoint del cron semanal (cada lunes ~9:00 America/Mexico_City = 15:00 UTC).
 *
 * Seguridad:
 *   · Exige `Authorization: Bearer <CRON_SECRET>` (mismo patrón que `/api/admin/ical/sync`).
 *   · Por defecto NO envía correos reales a clientes mientras no se haya
 *     activado `RECORDATORIOS_ACTIVOS=true` en el entorno (en cambio, si
 *     `RECORDATORIOS_CORREO_PRUEBA` está definido, redirige todo a ese correo).
 *     Así se puede conectar el cron en Render/Cloudflare con seguridad y
 *     probarlo antes de soltarlo a toda la cartera.
 */
function verificarCronAuth(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get("authorization");
  return header === `Bearer ${secret}`;
}

async function manejarCron(req: NextRequest) {
  if (!verificarCronAuth(req)) {
    return NextResponse.json(
      { error: "No autorizado — se requiere Bearer CRON_SECRET" },
      { status: 401 }
    );
  }

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const correoPruebaBody =
    typeof body?.correoPrueba === "string" && body.correoPrueba.trim()
      ? body.correoPrueba.trim()
      : null;

  const correoPruebaEnv = process.env.RECORDATORIOS_CORREO_PRUEBA?.trim() || null;
  const activos = process.env.RECORDATORIOS_ACTIVOS === "true";

  // Si no están activos en producción y no hay correo de prueba, solo hacer dryRun
  const correoPrueba = correoPruebaBody || correoPruebaEnv;
  const dryRun = Boolean(body?.dryRun) || (!activos && !correoPrueba);

  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_URL ||
    req.nextUrl.origin ||
    "https://hangar5.onrender.com";

  try {
    const resultado = await ejecutarRecordatoriosSemanales({
      baseUrl,
      correoPrueba,
      dryRun,
    });

    return NextResponse.json({
      ok: true,
      activado: activos,
      dryRun,
      ...resultado,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Error en cron de recordatorios";
    console.error("[cron/recordatorios-pago]", err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return manejarCron(req);
}
