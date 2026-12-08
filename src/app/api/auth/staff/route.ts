import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/staff
 *
 * La lista de quién puede entrar: solo el nombre y el rol. Es lo que pinta
 * la pantalla de login antes de saber quién eres.
 *
 * ── Por qué existe ──────────────────────────────────────────────────
 * El login pedía `/api/admin/restaurant/staff`, que exige sesión. Sin
 * sesión no devolvía a nadie, así que la pantalla salía vacía y nadie
 * podía entrar: un círculo cerrado.
 *
 * Este endpoint es público a propósito, pero **no expone el PIN** ni nada
 * sensible. Solo lo necesario para que la pantalla tenga botones.
 */
export async function GET() {
  const staff = await prisma.staff.findMany({
    /* tieneAcceso:false = trabaja en el Hangar y cobra nómina, pero no
       entra al sistema (handyman, limpieza). No debe aparecer como botón
       en la pantalla de PIN de las tablets. */
    where: { isActive: true, tieneAcceso: true },
    select: { id: true, name: true, role: true },
    orderBy: { name: "asc" },
  });

  return NextResponse.json(staff);
}
