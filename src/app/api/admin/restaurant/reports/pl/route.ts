import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function centsDisplay(cents: number): number {
  return Math.round(cents / 100);
}

function monthRange(monthParam: string): { start: Date; end: Date } {
  const [y, m] = monthParam.split("-").map(Number);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const mm = String(m).padStart(2, "0");
  const nextMm = String(nextM).padStart(2, "0");
  // Rango exacto en America/Mexico_City (UTC-6 fijo)
  const start = new Date(`${y}-${mm}-01T00:00:00.000-06:00`);
  const end = new Date(`${nextY}-${nextMm}-01T00:00:00.000-06:00`);
  return { start, end };
}

// ─── GET: P&L monthly report ────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const monthParam = searchParams.get("month");
    if (!monthParam || !/^\d{4}-\d{2}$/.test(monthParam)) {
      return NextResponse.json(
        { error: "Parámetro 'month' requerido (YYYY-MM)" },
        { status: 400 }
      );
    }
    const { start, end } = monthRange(monthParam);

    // ── Revenue: completed payments in month ──────────────────────────
    // Nota: no usar `where: { status: { not: "CANCELLED" } }` dentro del
    // include de `orderItems`: en Prisma 7 + SQLite desactiva el chunking del
    // `IN (...)` y revienta el límite de 999 parámetros cuando el mes pasa de
    // ~997 órdenes. Filtramos `oi.status === "CANCELLED"` en memoria.
    const payments = await prisma.payment.findMany({
      where: {
        status: "COMPLETED",
        paidAt: { gte: start, lt: end },
      },
      include: {
        order: {
          include: {
            orderItems: {
              include: {
                menuItem: {
                  include: { category: { select: { kind: true } } },
                },
              },
            },
          },
        },
      },
    });

    let totalRevenue = 0;
    let foodRevenue = 0;
    let drinksRevenue = 0;
    let taxCollected = 0;

    for (const p of payments) {
      totalRevenue += p.amount;
      // Use the order's tax field as a reliable source
      if (!p.order) continue;
      taxCollected += p.order.tax;
      for (const oi of p.order.orderItems) {
        if (oi.status === "CANCELLED") continue;
        const lineRev = oi.quantity * oi.unitPrice;
        if (oi.menuItem.category?.kind === "DRINK") {
          drinksRevenue += lineRev;
        } else {
          foodRevenue += lineRev;
        }
      }
    }

    // ── Ingredient cost (estimated) ───────────────────────────────────
    // For each order item, look up recipe → recipeItems → ingredient costs
    let ingredientCost = 0;
    const processedMenuItems = new Map<string, number>(); // menuItemId → totalQuantitySold

    for (const p of payments) {
      if (!p.order) continue;
      for (const oi of p.order.orderItems) {
        if (oi.status === "CANCELLED") continue;
        const prev = processedMenuItems.get(oi.menuItemId) || 0;
        processedMenuItems.set(oi.menuItemId, prev + oi.quantity);
      }
    }

    // Batch-fetch recipes with their items (including parent recipes for inheritance)
    const menuItemIds = [...processedMenuItems.keys()];
    const recipes = await prisma.recipe.findMany({
      where: { menuItemId: { in: menuItemIds } },
      include: {
        recipeItems: {
          include: { ingredient: { select: { cost: true } } },
        },
        parentRecipe: {
          include: {
            recipeItems: {
              include: { ingredient: { select: { cost: true } } },
            },
          },
        },
      },
    });
    const recipeMap = new Map(recipes.map((r) => [r.menuItemId, r]));

    for (const [menuItemId, totalQty] of processedMenuItems) {
      const recipe = recipeMap.get(menuItemId);
      if (!recipe || recipe.yieldQuantity <= 0) continue;

      let costPerYield = 0;
      if (recipe.recipeItems.length > 0) {
        // Recipe has its own ingredients — use those (complete list)
        for (const ri of recipe.recipeItems) {
          costPerYield += ri.quantity * ri.ingredient.cost;
        }
      } else if (recipe.parentRecipe) {
        // Pure inheritance: use parent's ingredients scaled by yield ratio
        const parent = recipe.parentRecipe;
        if (parent.yieldQuantity > 0) {
          const yieldRatio = recipe.yieldQuantity / parent.yieldQuantity;
          for (const ri of parent.recipeItems) {
            costPerYield += ri.quantity * ri.ingredient.cost * yieldRatio;
          }
        }
      }
      const costPerPortion = costPerYield / recipe.yieldQuantity;
      ingredientCost += costPerPortion * totalQty;
    }
    ingredientCost = Math.round(ingredientCost);

    // ── Labor cost ───────────────────────────────────────────────────
    const shifts = await prisma.staffShift.findMany({
      where: {
        date: { gte: start, lt: end },
      },
      include: {
        staff: { select: { hourlyRate: true } },
      },
    });

    let laborCost = 0;
    let laborHours = 0;
    for (const s of shifts) {
      const hours =
        (new Date(s.endTime).getTime() - new Date(s.startTime).getTime()) /
        (1000 * 60 * 60);
      laborHours += hours;
      laborCost += hours * s.staff.hourlyRate;
    }
    laborCost = Math.round(laborCost);

    /* ── Nómina del mes ─────────────────────────────────────────────────
       Los turnos de arriba se calculan por hora, pero el restaurante paga
       por DÍA con tres turnos (medio día, normal, extendido). Ese control
       —marcar cada día trabajado— es el que de verdad se usa, así que la
       nómina entra al P&L por dos caminos:

         · días marcados y ya pagados en el mes (dinero que salió)
         · días marcados y aún sin pagar (deuda del mes, ya devengada)

       Se cuentan los dos porque los dos son gasto del mes: un día
       trabajado cuesta lo mismo aunque se pague la semana siguiente.

       Se toma por fecha del día trabajado, no por fecha de pago: si una
       semana de noviembre se paga el 2 de diciembre, el gasto es de
       noviembre, que es cuando se trabajó. */
    /* DiaTrabajado.fecha se guarda como texto "YYYY-MM-DD" en hora de
       México, así que se compara como texto: del primero al último día del
       mes, ambos incluidos. */
    const inicioMes = `${monthParam}-01`;
    const finMes = `${monthParam}-31`;

    /* ── Nómina del mes, separada por quién la genera ────────────────
       El total sigue sumando todo: no se esconde dinero. Pero se
       distingue el equipo del restaurante del apoyo (limpieza, handyman,
       mantenimiento de cabañas).

       Por qué importa: si el handyman arregla las cabañas y su sueldo
       aparece dentro de la mano de obra del restaurante, el restaurante
       se ve 13 puntos más caro de operar de lo que es. Con el desglose,
       ese dinero sabe a qué área pertenece.

       El criterio es `Staff.tieneAcceso`: quien entra al sistema es
       equipo operativo del restaurante; quien no, es apoyo. */
    const [diasPagados, diasPendientes] = await Promise.all([
      prisma.diaTrabajado.findMany({
        where: { fecha: { gte: inicioMes, lte: finMes }, pagoId: { not: null } },
        select: { monto: true, turno: true, staff: { select: { tieneAcceso: true } } },
      }),
      prisma.diaTrabajado.findMany({
        where: { fecha: { gte: inicioMes, lte: finMes }, pagoId: null },
        select: { monto: true, turno: true, staff: { select: { tieneAcceso: true } } },
      }),
    ]);

    const todos = [...diasPagados, ...diasPendientes];

    const nominaPagada = diasPagados.reduce((s, d) => s + d.monto, 0);
    const nominaPendiente = diasPendientes.reduce((s, d) => s + d.monto, 0);
    const nominaTotal = nominaPagada + nominaPendiente;

    /* Desglose por área. Los días viejos sin staff (no debería haber)
       cuentan como equipo para no perderlos. */
    const equipoDias = todos.filter((d) => d.staff?.tieneAcceso !== false);
    const apoyoDias = todos.filter((d) => d.staff?.tieneAcceso === false);

    const nominaEquipo = equipoDias.reduce((s, d) => s + d.monto, 0);
    const nominaApoyo = apoyoDias.reduce((s, d) => s + d.monto, 0);

    /* Si hay días marcados, esa es la cifra real de mano de obra: el
       cálculo por hora queda como referencia y no se suma dos veces. */
    if (diasPagados.length + diasPendientes.length > 0) {
      laborCost = nominaTotal;
    }

    // ── Fixed expenses ───────────────────────────────────────────────
    const fixedExpenses = await prisma.fixedExpense.findMany({
      where: { isActive: true },
    });
    const fixedTotal = fixedExpenses.reduce((sum, fe) => sum + fe.amount, 0);

    // ── Profit calculations ──────────────────────────────────────────
    const grossProfit = totalRevenue - ingredientCost;
    const netProfit = totalRevenue - ingredientCost - laborCost - fixedTotal;
    const margin =
      totalRevenue > 0
        ? Math.round((netProfit / totalRevenue) * 10000) / 100
        : 0;

    return NextResponse.json({
      month: monthParam,
      revenue: {
        total: centsDisplay(totalRevenue),
        food: centsDisplay(foodRevenue),
        drinks: centsDisplay(drinksRevenue),
        tax: centsDisplay(taxCollected),
      },
      costs: {
        ingredients: centsDisplay(ingredientCost),
        labor: centsDisplay(laborCost),
        laborHours: Math.round(laborHours * 10) / 10,
        /* Desglose de la nómina: cuántos días se marcaron, cuánto ya se
           pagó y cuánto queda pendiente. El operador necesita ver que el
           gasto del mes no siempre es dinero que ya salió. */
        laborDetalle: {
          diasPagados: diasPagados.length,
          diasPendientes: diasPendientes.length,
          pagado: centsDisplay(nominaPagada),
          pendiente: centsDisplay(nominaPendiente),
          /* Desglose por área: el restaurante paga a su equipo y también
             el apoyo (limpieza, mantenimiento de cabañas). El total de
             arriba sigue sumando todo. */
          equipo: centsDisplay(nominaEquipo),
          equipoDias: equipoDias.length,
          apoyo: centsDisplay(nominaApoyo),
          apoyoDias: apoyoDias.length,
        },
        fixed: centsDisplay(fixedTotal),
        fixedBreakdown: fixedExpenses.map((fe) => ({
          id: fe.id,
          description: fe.description,
          amount: centsDisplay(fe.amount),
          category: fe.category,
        })),
      },
      profit: {
        gross: centsDisplay(grossProfit),
        net: centsDisplay(netProfit),
        margin,
      },
    });
  } catch (err) {
    console.error("[GET /api/admin/restaurant/reports/pl]", err);
    return NextResponse.json(
      { error: "Error al generar reporte P&L" },
      { status: 500 }
    );
  }
}
