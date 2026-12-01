import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/restaurant/servicios
 *
 * Catálogo de TODO lo que se puede cargar a la cuenta de un cliente:
 * alojamiento, rentas y actividades.
 *
 * No sirve /api/admin/bookings/items porque ese solo devuelve lo que se
 * aparta por día (cabaña, glamping, moto, bici). Los vuelos de parapente y
 * ala delta quedan fuera a propósito: se agendan a una hora, no bloquean el
 * equipo. Pero SÍ se venden, y sí se cobran en la cuenta del cliente.
 */
export async function GET(_req: NextRequest) {
  const items = await prisma.item.findMany({
    where: { active: true },
    select: { id: true, name: true, price: true, type: true, capacity: true },
    orderBy: [{ type: "asc" }, { price: "asc" }],
  });

  /* ── Los precios se guardan en CENTAVOS ─────────────────────────────
     Este endpoint los devolvía tal cual, y el selector de servicios de la
     ficha del cliente los pintaba con formatPrice(), que espera pesos. De
     ahí los precios desproporcionados:

       Ala Delta           300000  →  se veía  $300,000  (son $3,000)
       Rocky Mountain       95000  →  se veía   $95,000  (son $950)
       Glamping Familiar   130000  →  se veía  $130,000  (son $1,300)

     Se convierten aquí, en el origen, para que cualquier pantalla que use
     este endpoint reciba pesos y no tenga que acordarse de dividir. */
  return NextResponse.json(
    items.map((i) => ({ ...i, price: i.price / 100 }))
  );
}
