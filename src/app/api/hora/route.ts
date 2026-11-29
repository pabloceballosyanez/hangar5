import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/hora
 *
 * Devuelve la hora real del servidor, en UTC y en hora de México.
 *
 * Sirve para diagnosticar tablets con el reloj desfasado: si el reloj del
 * dispositivo no coincide con esta hora, las cookies y los tokens se
 * vencen solos y la persona rebota al login sin explicación.
 *
 * Se abre desde el navegador del dispositivo a revisar.
 */
export async function GET() {
  const ahora = new Date();
  return NextResponse.json({
    servidorUTC: ahora.toISOString(),
    servidorMexico: new Intl.DateTimeFormat("es-MX", {
      dateStyle: "full",
      timeStyle: "long",
      timeZone: "America/Mexico_City",
    }).format(ahora),
    epochMs: ahora.getTime(),
  });
}
