import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { descontarInventarioDeOrden } from "@/lib/descontar-inventario";
import { getCustomerSession } from "@/lib/auth";
import type { OrderStatus, OrderSource } from "@/lib/restaurant-types";
import { ORDER_STATUSES, ORDER_SOURCES } from "@/lib/restaurant-types";

export const dynamic = "force-dynamic";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TAX_RATE = 0.16;

function serializeOrder(order: Record<string, unknown>) {
  const fields = ["subtotal", "tax", "total"] as const;
  const result = { ...order } as Record<string, unknown>;
  for (const f of fields) {
    if (typeof result[f] === "number") result[f] = (result[f] as number) / 100;
  }
  return result;
}

/** Descuenta inventario para una orden dentro de una transacción */
async function deductInventory(
  tx: any,
  items: { menuItemId: string; quantity: number; modifierIds?: string[] }[]
) {
  for (const item of items) {
    // 1. Buscar receta del platillo
    const recipe = await tx.recipe.findUnique({
      where: { menuItemId: item.menuItemId },
      include: { recipeItems: { include: { ingredient: true } } },
    });

    if (recipe && recipe.recipeItems.length > 0) {
      for (const ri of recipe.recipeItems) {
        const decrement = ri.quantity * item.quantity;
        await tx.ingredient.update({
          where: { id: ri.ingredientId },
          data: { currentStock: { decrement } },
        });
        await tx.stockMovement.create({
          data: {
            ingredientId: ri.ingredientId,
            delta: -decrement,
            reason: `Venta: ${item.quantity}x`,
          },
        });
      }
    } else if (recipe && recipe.parentRecipeId) {
      const parent = await tx.recipe.findUnique({
        where: { id: recipe.parentRecipeId },
        include: { recipeItems: { include: { ingredient: true } } },
      });
      if (parent && parent.recipeItems.length > 0) {
        const yieldRatio = parent.yieldQuantity > 0
          ? recipe.yieldQuantity / parent.yieldQuantity
          : 1;
        for (const ri of parent.recipeItems) {
          const decrement = Math.round(ri.quantity * item.quantity * yieldRatio);
          if (decrement <= 0) continue;
          await tx.ingredient.update({
            where: { id: ri.ingredientId },
            data: { currentStock: { decrement } },
          });
          await tx.stockMovement.create({
            data: {
              ingredientId: ri.ingredientId,
              delta: -decrement,
              reason: `Venta (base): ${item.quantity}x`,
            },
          });
        }
      }
    } else {
      const menuItem = await tx.menuItem.findUnique({ where: { id: item.menuItemId } });
      if (menuItem) {
        const ingredient = await tx.ingredient.findFirst({
          where: { name: menuItem.name },
        });
        if (ingredient) {
          await tx.ingredient.update({
            where: { id: ingredient.id },
            data: { currentStock: { decrement: item.quantity } },
          });
          await tx.stockMovement.create({
            data: {
              ingredientId: ingredient.id,
              delta: -item.quantity,
              reason: `Venta directa: ${item.quantity}x ${menuItem.name}`,
            },
          });
        }
      }
    }

    // 2. Descontar inventario de modificadores (si tienen deductsInventory activado)
    if (item.modifierIds && item.modifierIds.length > 0) {
      const modifiers = await tx.modifier.findMany({
        where: { id: { in: item.modifierIds }, deductsInventory: true },
        select: { id: true, name: true, inventoryIngredientId: true, inventoryQuantity: true },
      });
      for (const mod of modifiers) {
        if (!mod.inventoryIngredientId || !mod.inventoryQuantity) continue;
        const decrement = mod.inventoryQuantity * item.quantity;
        await tx.ingredient.update({
          where: { id: mod.inventoryIngredientId },
          data: { currentStock: { decrement } },
        });
        await tx.stockMovement.create({
          data: {
            ingredientId: mod.inventoryIngredientId,
            delta: -decrement,
            reason: `Venta: ${item.quantity}x +"${mod.name}"`,
          },
        });
      }
    }
  }
}

// ─── GET: all orders with filters ────────────────────────────────────────────
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const status         = searchParams.get("status") as OrderStatus | null;
    const source         = searchParams.get("source") as OrderSource | null;
    const date           = searchParams.get("date"); // ISO date string YYYY-MM-DD
    const serviceSessionId = searchParams.get("serviceSessionId");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: Record<string, any> = {};

    /* Los tabs de la pantalla mandan grupos de FLUJO ("activas",
       "por-cobrar"…), no un estado exacto.

       Desde que hay dos carriles, el grupo NO se puede resolver con
       status: status es solo la cocina, y el dinero vive en paidAt.
       Entregar escribe entregadoAt; cobrar escribe paidAt. Una orden
       está terminada cuando tiene las dos fechas.

       Las órdenes viejas no tienen esas fechas: su verdad está en
       status (PAID = cobrada, SERVED = entregada por cobrar), así que
       los filtros aceptan las dos formas. */
    const ALIAS: Record<string, string> = {
      active: "activas",
      "pending-pay": "por-cobrar",
      completed: "cerradas",
      cancelled: "canceladas",
    };

    if (status) {
      const clave = ALIAS[status] ?? status;

      /* Helper: ¿esta orden ya se cobró? paidAt o el PAID heredado. */
      /* ── ¿Está pagada? Tres formas, según la época de la orden ────────
         1. paidAt con fecha   → órdenes nuevas (el carril del dinero)
         2. status PAID        → órdenes anteriores al cambio de flujos
         3. tiene un Payment COMPLETED
            Esta tercera es la que faltaba. Las 48 órdenes viejas se
            cobraron cuando paidAt no existía: el pago quedó en la tabla
            payments y ellas aparecían en "Por cobrar" aunque ya estaban
            pagadas. Pablo: "hay órdenes que dicen pagadas y aparecen como
            pendientes".

         Mismo criterio para entregada. */
      const pagadaOR = [
        { paidAt: { not: null } },
        { status: "PAID" },
        { payments: { some: { status: "COMPLETED" } } },
      ];
      /* ¿Ya salió de la cocina? entregadoAt, o SERVED/PAID heredados. */
      const entregadaOR = [
        { entregadoAt: { not: null } },
        { status: { in: ["SERVED", "PAID"] } },
      ];

      const noCancelada = { status: { notIn: ["CANCELLED", "PENDING_PAYMENT"] } };

      switch (clave) {
        case "activas":
          /* Aún en la cocina: no entregada, no cancelada y no PENDING_PAYMENT. */
          where.AND = [noCancelada, { NOT: { OR: entregadaOR } }];
          break;
        case "por-entregar":
          /* Ya se cobró pero sigue en la cocina: el caso que antes era
             imposible y que dejó trabada la orden de Pedro. */
          where.AND = [noCancelada, { OR: pagadaOR }, { NOT: { OR: entregadaOR } }];
          break;
        case "por-cobrar":
          /* Ya salió de la cocina y el dinero no ha llegado. */
          where.AND = [noCancelada, { OR: entregadaOR }, { NOT: { OR: pagadaOR } }];
          break;
        case "cerradas":
          /* Las dos cosas hechas, aceptando las órdenes de antes del
             cambio de flujos.
             · pagada: paidAt, status PAID, o un Payment COMPLETED
             · entregada: entregadoAt, o el status heredado SERVED/PAID
               (antes de existir entregadoAt, servir el pedido movía el
               status a SERVED: ese era el registro de la entrega).
             Sin el criterio heredado, las órdenes viejas ya entregadas
             nunca cerraban y desaparecían de todos los tabs. */
          where.AND = [noCancelada, { OR: pagadaOR }, { OR: entregadaOR }];
          break;
        case "canceladas":
          where.status = "CANCELLED";
          break;
        default:
          if ((ORDER_STATUSES as readonly string[]).includes(clave)) {
            where.status = clave;
          }
      }
    }
    if (source && (ORDER_SOURCES as readonly string[]).includes(source)) where.source = source;
    if (serviceSessionId) where.serviceSessionId = serviceSessionId;
    if (date) {
      const start = new Date(`${date}T00:00:00.000-06:00`);
      const end = new Date(`${date}T23:59:59.999-06:00`);
      where.createdAt = { gte: start, lte: end };
    }

    const orders = await prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        serviceSession: {
          include: { table: true, customer: true },
        },
        table: true,
        ubicacion: { select: { clave: true, nombre: true } },
        orderItems: {
          include: {
            menuItem: true,
            variant: true,
            modifiers: true,
          },
        },
        payments: true,
      },
    });

    return NextResponse.json(orders.map((o) => serializeOrder(o as unknown as Record<string, unknown>)));
  } catch (err) {
    console.error("[GET /api/admin/restaurant/orders]", err);
    return NextResponse.json({ error: "Error al obtener órdenes" }, { status: 500 });
  }
}

// ─── POST: create order ───────────────────────────────────────────────────────
const orderItemSchema = z.object({
  menuItemId: z.string().min(1),
  variantId: z.string().optional().nullable(),
  quantity: z.number().int().positive().default(1),
  specialInstructions: z.string().optional().nullable(),
  modifierIds: z.array(z.string()).default([]),
});

const createOrderSchema = z.object({
  serviceSessionId: z.string().optional().nullable(),
  tableId: z.string().optional().nullable(),
  source: z.enum(ORDER_SOURCES),
  customerName: z.string().optional().nullable(),
  customerEmail: z.string().email().optional().nullable(),
  customerPhone: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  items: z.array(orderItemSchema).min(1),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = createOrderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const { serviceSessionId, tableId, source, customerName, customerEmail, customerPhone, notes, items } = parsed.data;

    // Must have either sessionId OR tableId (QR orders use tableId, waiter orders use sessionId)
    if (!serviceSessionId && !tableId) {
      return NextResponse.json({ error: "Se requiere serviceSessionId o tableId" }, { status: 400 });
    }

    // ── Resolve customer: logged-in session > email match > new customer ──
    const custSession = getCustomerSession(req);
    let customerId: string | null = null;

    if (custSession) {
      customerId = custSession.customerId;
    } else if (customerEmail) {
      const existing = await prisma.customer.findUnique({ where: { email: customerEmail } });
      if (existing) {
        customerId = existing.id;
      } else {
        const created = await prisma.customer.create({
          data: { name: customerName || customerEmail, email: customerEmail, phone: customerPhone ?? null },
        });
        customerId = created.id;
      }
    }

    // ── Resolve session or table ────────────────────────────────────────────
    let sessionId: string | null = null;
    let resolvedTableId: string | null = null;
    let deliveryNote: string | null = null;

    if (source === "QR" && tableId) {
      // QR order: link to table. If a customer is identified (email match / logged in),
      // create or reuse a session so the customer stays a customer (not walk-in)
      // and can pay on account.
      const tableInfo = await prisma.table.findUnique({ where: { id: tableId } });
      if (!tableInfo) {
        return NextResponse.json({ error: "Mesa no encontrada" }, { status: 404 });
      }
      resolvedTableId = tableId;
      deliveryNote = `📍 ${tableInfo.name || ("Mesa " + tableInfo.number)}${tableInfo.location ? " · " + tableInfo.location : ""}`;

      if (customerId) {
        let session = await prisma.serviceSession.findFirst({
          where: { tableId, status: "OPEN" },
        });
        if (!session) {
          session = await prisma.serviceSession.create({
            data: {
              type: "TABLE",
              label: tableInfo.name || ("Mesa " + tableInfo.number),
              tableId,
              customerId,
            },
          });
        } else if (!session.customerId) {
          session = await prisma.serviceSession.update({
            where: { id: session.id },
            data: { customerId },
          });
        }
        sessionId = session.id;
      }
    } else if (source === "QR" && serviceSessionId) {
      // Legacy: QR order with session (fallback for existing clients)
      const parentSession = await prisma.serviceSession.findUnique({
        where: { id: serviceSessionId },
        include: { table: true },
      });
      if (!parentSession) {
        return NextResponse.json({ error: "Sesión no encontrada" }, { status: 404 });
      }
      const tableInfo = parentSession.table;
      deliveryNote = tableInfo
        ? `📍 ${tableInfo.name || ("Mesa " + tableInfo.number)}${tableInfo.location ? " · " + tableInfo.location : ""}`
        : "📍 QR";
      sessionId = serviceSessionId;
      resolvedTableId = parentSession.tableId;
    } else if (serviceSessionId) {
      // Waiter/Admin: use existing session
      const svcSession = await prisma.serviceSession.findUnique({ where: { id: serviceSessionId } });
      if (!svcSession) {
        return NextResponse.json({ error: "Sesión no encontrada" }, { status: 404 });
      }
      if (svcSession.status !== "OPEN") {
        return NextResponse.json({ error: "La sesión no está abierta" }, { status: 409 });
      }

      customerId = customerId ?? svcSession.customerId ?? null;
      if (customerId && svcSession.customerId !== customerId) {
        await prisma.serviceSession.update({
          where: { id: serviceSessionId },
          data: { customerId },
        });
      }
      sessionId = serviceSessionId;
      resolvedTableId = svcSession.tableId;
    }

    // Prefetch all menuItems and modifiers needed
    const menuItemIds = [...new Set(items.map((i) => i.menuItemId))];
    const variantIds = [...new Set(items.map((i) => i.variantId).filter(Boolean))] as string[];
    const modifierIds = [...new Set(items.flatMap((i) => i.modifierIds))];

    const menuItems = await prisma.menuItem.findMany({ where: { id: { in: menuItemIds } } });
    const variants = variantIds.length
      ? await prisma.menuItemVariant.findMany({ where: { id: { in: variantIds } } })
      : [];
    const modifiers = modifierIds.length
      ? await prisma.modifier.findMany({ where: { id: { in: modifierIds } } })
      : [];

    const menuItemMap = new Map(menuItems.map((m) => [m.id, m]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const modifierMap = new Map(modifiers.map((m) => [m.id, m]));

    // Validate all items exist
    for (const item of items) {
      if (!menuItemMap.has(item.menuItemId)) {
        return NextResponse.json(
          { error: `MenuItem ${item.menuItemId} no encontrado` },
          { status: 404 }
        );
      }
    }

    // Calculate totals
    let subtotal = 0;
    const itemsWithPrices = items.map((item) => {
      const menuItem = menuItemMap.get(item.menuItemId)!;
      const variant = item.variantId ? variantMap.get(item.variantId) : null;
      const unitPrice = menuItem.basePrice + (variant?.priceDelta ?? 0);
      const itemModifiers = item.modifierIds.map((mid) => modifierMap.get(mid)!).filter(Boolean);
      const modifiersTotal = itemModifiers.reduce((sum, m) => sum + m.priceDelta, 0);
      const lineTotal = (unitPrice + modifiersTotal) * item.quantity;
      subtotal += lineTotal;
      return { ...item, unitPrice, itemModifiers };
    });

    // Prices already include IVA (Mexico standard). Tax is desglosado.
    const tax = Math.round(subtotal - subtotal / 1.16);
    const total = subtotal;

    const initialStatus = source === "QR" ? "DRAFT" : "DRAFT";

    const order = await prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          serviceSessionId: sessionId,
          tableId: resolvedTableId,
          source,
          customerName,
          customerEmail,
          customerPhone,
          notes: deliveryNote ? (notes ? `${notes} | ${deliveryNote}` : deliveryNote) : (notes || null),
          status: initialStatus,
          subtotal,
          tax,
          total,
        },
      });

      for (const item of itemsWithPrices) {
        const orderItem = await tx.orderItem.create({
          data: {
            orderId: created.id,
            menuItemId: item.menuItemId,
            variantId: item.variantId ?? null,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            specialInstructions: item.specialInstructions ?? null,
          },
        });

        if (item.itemModifiers.length > 0) {
          await tx.orderItemModifier.createMany({
            data: item.itemModifiers.map((m) => ({
              orderItemId: orderItem.id,
              modifierId: m.id,
              modifierName: m.name,
              priceDelta: m.priceDelta,
            })),
          });
        }
      }

      // Create initial status event
      await tx.orderStatusEvent.create({
        data: {
          orderId: created.id,
          fromStatus: "DRAFT",
          toStatus: initialStatus,
        },
      });

      // ── DO NOT create ledger entry here — the session-close API is the source of truth.
      // Creating a CHARGE here + another at session close would double the customer's debt.

      // Descontar inventario (solo para órdenes que van directo a cocina, no QR drafts)
      if (source !== "QR") {
        /* ── Descontar inventario (solo órdenes que van directo a cocina,
           no QR drafts).

           ANTES llamaba a deductInventory(), una función vieja que hacía
           `Ingredient.currentStock -= cantidad` pero NUNCA tocaba
           StockAlmacen. Las ventas del restaurante no bajaban el almacén
           de la cocina — y cada vez que vendía la barra del Despegue (que
           sí usa la función buena) se recalculaba currentStock como SUMA
           de almacenes, borrando los descuentos del mesero. 1.125 kg de
           café perdidos en 23 sobrescrituras; 90 de 143 insumos desfasados.

           AHORA: la misma función que usan el café y los pedidos en línea. */
        await descontarInventarioDeOrden(tx, created.id);
      }

      return tx.order.findUnique({
        where: { id: created.id },
        include: {
          orderItems: {
            include: { menuItem: true, variant: true, modifiers: true },
          },
          statusEvents: true,
          serviceSession: { include: { table: true } },
          table: true,
        },
      });
    });

    return NextResponse.json(
      serializeOrder(order as unknown as Record<string, unknown>),
      { status: 201 }
    );
  } catch (err) {
    console.error("[POST /api/admin/restaurant/orders]", err);
    return NextResponse.json({ error: "Error al crear orden" }, { status: 500 });
  }
}
