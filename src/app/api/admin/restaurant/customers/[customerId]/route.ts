import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { estadoCuentaCliente } from "@/lib/estado-cuenta-cliente";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ customerId: string }> };

// ─── GET: customer detail with ledger entries ────────────────────────────────
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { customerId } = await params;

    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        ledgerEntries: { orderBy: { createdAt: "desc" }, take: 50 },
        bookings: {
          orderBy: { createdAt: "desc" },
          take: 50,
          include: { item: { select: { name: true, type: true } } },
        },
        sessions: {
          orderBy: { openedAt: "desc" },
          take: 20,
          include: {
            /* ── El detalle de lo consumido ────────────────────────────
               Antes solo se mandaba { total, status }, así que la ficha
               del cliente mostraba el adeudo pero no qué se comió. Pablo:
               "hoy solo se ve el adeudo pero la gente pide el detalle".

               Ahora cada orden trae sus renglones con platillo, cantidad
               y precio, más los modificadores elegidos. Es lo que se le
               enseña al cliente cuando pregunta qué consumió. */
            orders: {
              select: {
                id: true,
                total: true,
                status: true,
                createdAt: true,
                orderItems: {
                  select: {
                    quantity: true,
                    unitPrice: true,
                    menuItem: { select: { name: true } },
                    variant: { select: { name: true } },
                    /* priceDelta va en el renglón, no en el modificador:
                       se congela con lo que se cobró ese día. Es lo que
                       faltaba para que el renglón sumara lo mismo que la
                       orden (un "Extra huevo" de $20 se cobraba pero el
                       renglón seguía diciendo solo el precio base). */
                    modifiers: {
                      select: {
                        priceDelta: true,
                        modifier: { select: { name: true } },
                      },
                    },
                  },
                },
              },
              orderBy: { createdAt: "asc" },
            },
            /* El id y las fechas se mandan para poder distinguir dos pagos
               del mismo monto: sin eso, el historial del cliente no deja
               ver cuándo se cobró cada uno ni permite limpiar un duplicado. */
            payments: {
              select: {
                id: true,
                amount: true,
                method: true,
                status: true,
                paidAt: true,
                createdAt: true,
                orderId: true,
              },
              orderBy: { createdAt: "asc" },
            },
          },
        },
      },
    });

    if (!customer) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });

    // Calculate balance
    const balanceAgg = await prisma.customerLedgerEntry.aggregate({
      _sum: { amount: true },
      where: { customerId },
    });

    const serialized = {
      ...customer,
      balance: (balanceAgg._sum.amount || 0) / 100,
      ledgerEntries: customer.ledgerEntries.map(e => ({ ...e, amount: e.amount / 100 })),
      bookings: customer.bookings.map(b => ({ ...b, totalPrice: b.totalPrice / 100 })),
      sessions: customer.sessions.map(s => ({
        ...s,
        orders: s.orders.map(o => ({
          ...o,
          total: o.total / 100,
          /* Los renglones también vienen en centavos: sin dividir, un
             platillo de $180 se vería como $18,000 en el detalle. */
          orderItems: o.orderItems.map(it => {
            /* El precio real del renglón es el base MÁS sus extras.
               OrderItem.unitPrice guarda solo el base; los modificadores
               viven aparte con su priceDelta congelado al vender. Sin
               sumarlos, el detalle quedaba $20 corto en una orden de
               $120: se cobraba el "Extra huevo" y el renglón no lo
               mostraba, así que el resumen no cuadraba con el saldo. */
            const extras = it.modifiers.reduce((s, m) => s + (m.priceDelta || 0), 0);
            const unitarioConExtras = it.unitPrice + extras;
            return {
              ...it,
              unitPrice: unitarioConExtras / 100,
              total: (it.quantity * unitarioConExtras) / 100,
              modificadores: it.modifiers.map(m => m.modifier.name),
            };
          }),
        })),
        payments: s.payments.map(p => ({ ...p, amount: p.amount / 100 })),
      })),
    };

    /* ── El estado de cuenta consolidado ──────────────────────────────
       Recorre restaurante + café + servicios + alojamiento. Antes solo se
       recorría sessions[].orders[], así que las compras de mostrador del
       café (serviceSessionId = null, ligadas solo por Payment.customerId)
       no aparecían en el detalle: se veía el cobro pero no el consumo.

       Lo calcula src/lib/estado-cuenta-cliente.ts, el mismo helper que usa
       el correo, para que pantalla y correo nunca digan cosas distintas. */
    let estadoCuenta = null;
    try {
      estadoCuenta = await estadoCuentaCliente(customerId);
    } catch (e) {
      console.error("[estado-cuenta]", e);
    }

    return NextResponse.json({ ...serialized, estadoCuenta });
  } catch (err) {
    console.error("[GET /api/admin/restaurant/customers/[customerId]]", err);
    return NextResponse.json({ error: "Error" }, { status: 500 });
  }
}

// ─── PUT: update customer ────────────────────────────────────────────────────
const updateCustomerSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal("")),
  notes: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  hasCredit: z.boolean().optional(),
  recordatoriosPausados: z.boolean().optional(),
  creditLimit: z.number().min(0).nullable().optional(), // en pesos; null = sin límite
});

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { customerId } = await params;
    const body = await req.json();
    const parsed = updateCustomerSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

    const existing = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!existing) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });

    const data: Record<string, unknown> = { ...parsed.data };
    if (data.email !== undefined) data.email = data.email || null;
    if (data.phone !== undefined) data.phone = data.phone || null;
    if (data.creditLimit !== undefined) {
      data.creditLimit = data.creditLimit === null ? null : Math.round((data.creditLimit as number) * 100);
    }

    const updated = await prisma.customer.update({ where: { id: customerId }, data });
    return NextResponse.json(updated);
  } catch (err) {
    console.error("[PUT /api/admin/restaurant/customers/[customerId]]", err);
    return NextResponse.json({ error: "Error" }, { status: 500 });
  }
}

// ─── DELETE: desactivar cliente (soft-delete) ────────────────────────────────
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { customerId } = await params;

    const customer = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });

    // Soft-delete: solo desactivar, todo el historial contable se preserva
    await prisma.customer.update({
      where: { id: customerId },
      data: { isActive: false },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[DELETE /api/admin/restaurant/customers/[customerId]]", err);
    return NextResponse.json({ error: "Error al desactivar" }, { status: 500 });
  }
}
