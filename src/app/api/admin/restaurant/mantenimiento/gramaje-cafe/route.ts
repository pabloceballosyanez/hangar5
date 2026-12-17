import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/mantenimiento/gramaje-cafe
 *
 * Pone 18 g de Café Molido en las 4 recetas de café.
 *
 * ── Por qué ─────────────────────────────────────────────────────────────
 * Pablo: "igual y la receta debería ser 20 gramos de todos los tipos de café
 * porque no hay diferencia en la extracción del expreso para el americano o
 * el latte o el espresso... pon 18 g en las 4 recetas".
 *
 * Hoy está inconsistente: Café Americano 20 g y Café / Espresso / Latte 15 g.
 * Los cuatro salen de la misma extracción (canasta doble de máquina de
 * espresso), así que deben llevar la misma dosis. 18 g es la dosis típica de
 * una canasta doble, y con ella el inventario cuadra contra lo que Pablo ve
 * físicamente (~4.5 kg).
 *
 * ── Seguridad ───────────────────────────────────────────────────────────
 * Exige { confirmar: "GRAMAJE-CAFE" }. Idempotente: solo toca los 4
 * RecipeItem del Café Molido y reporta el antes/después.
 */
const CAFE_MOLIDO_ID = "cmr85duhd00b46pk9fnac0of3";
const GRAMOS = 0.018; // kg

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.confirmar !== "GRAMAJE-CAFE") {
      return NextResponse.json(
        { error: 'Falta confirmar. Manda { confirmar: "GRAMAJE-CAFE" }' },
        { status: 400 }
      );
    }
    const dryRun = body?.dryRun === true;

    const antes = await prisma.recipeItem.findMany({
      where: { ingredientId: CAFE_MOLIDO_ID },
      select: {
        id: true,
        quantity: true,
        recipe: {
          select: { menuItem: { select: { name: true } } },
        },
      },
    });

    const cambios = antes.map((a) => ({
      recipeItemId: a.id,
      platillo: a.recipe.menuItem?.name ?? "(receta base)",
      antesKg: a.quantity,
      despuesKg: GRAMOS,
    }));

    if (dryRun) {
      return NextResponse.json({ ok: true, dryRun: true, cambios });
    }

    await prisma.$transaction(
      cambios.map((c) =>
        prisma.recipeItem.update({
          where: { id: c.recipeItemId },
          data: { quantity: c.despuesKg },
        })
      )
    );

    return NextResponse.json({ ok: true, dryRun: false, cambios });
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message ?? "Error al cambiar el gramaje" },
      { status: 500 }
    );
  }
}
